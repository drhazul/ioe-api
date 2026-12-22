import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource, In, QueryFailedError, QueryRunner, Repository } from 'typeorm';
import { DatContCapEntity } from './datcontcap.entity';
import { CreateDatContCapDto } from './dto/create-datcontcap.dto';
import type { JwtPayload } from '../auth/jwt.strategy';
import { DatContCtrlEntity } from '../datcontctrl/datcontctrl.entity';
import { DatArtEntity } from '../datart/datart.entity';
import { DatDetSvrEntity } from '../datdetsvr/datdetsvr.entity';
import type { ListDatContCapDto } from './dto/list-datcontcap.dto';
import { UsrModSucEntity } from '../usr-mod-suc/usr-mod-suc.entity';
import { AccessService } from '../access/access.service';
import { parseIdentityNumber } from '../../common/security/admin-identity';

type NormalizedConteo = { cont: string; suc: string; ctrl: DatContCtrlEntity };

@Injectable()
export class DatContCapService {
  private readonly logger = new Logger(DatContCapService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(DatContCapEntity)
    private readonly repo: Repository<DatContCapEntity>,
    @InjectRepository(DatContCtrlEntity)
    private readonly ctrlRepo: Repository<DatContCtrlEntity>,
    @InjectRepository(DatArtEntity)
    private readonly artRepo: Repository<DatArtEntity>,
    @InjectRepository(DatDetSvrEntity)
    private readonly detRepo: Repository<DatDetSvrEntity>,
    @InjectRepository(UsrModSucEntity)
    private readonly usrModSucRepo: Repository<UsrModSucEntity>,
    private readonly accessService: AccessService,
  ) {}

  async conteosDisponibles(user: JwtPayload) {
    const { total, sucursales } = await this.resolveScope(user);

    const params: any[] = [];
    const where: string[] = [`ESTA IN ('CAPTURA','LISTO')`];
    if (!total) {
      if (!sucursales.length) return [];
      where.push(`SUC IN (${sucursales.map((_, index) => `@${index}`).join(',')})`);
      params.push(...sucursales);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const rows = await this.dataSource.query(
      `
      SELECT
        TOKENREG,
        CONT,
        SUC,
        ESTA,
        TIPOCONT,
        FCNC,
        TOTAL_ITEMS,
        FILE_NAME
      FROM dbo.DAT_CONT_CTRL
      ${whereSql}
      ORDER BY FCNC DESC, CONT ASC
      `,
      params,
    );

    return rows;
  }

  async capturar(dto: CreateDatContCapDto, user: JwtPayload) {
    const { cont, suc, ctrl } = await this.resolveConteo(
      dto.cont,
      user,
      dto.suc,
      true,
    );
    const almacen = this.normalizeAlmacen(dto.almacen);
    const cantidad = this.normalizeCantidad(dto.cantidad, dto.tipoMov);
    const captureUuid = dto.capturaUuid ?? randomUUID();
    const { art, upc } = await this.resolveArticulo({
      suc,
      art: dto.art,
      upc: dto.upc,
    });
    await this.validateArticuloEnConteo({ suc, cont, upc });
    const tipoMov = dto.tipoMov ? dto.tipoMov.toUpperCase() : cantidad >= 0 ? 'ADD' : 'SUB';
    const expected = { suc, cont, art, upc, almacen, cantidad, tipoMov, userId: Number(user.sub) };

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const scopedRepo = queryRunner.manager.getRepository(DatContCapEntity);
      const existing = await scopedRepo.findOne({
        where: { CAPTURA_UUID: captureUuid },
      });
      if (existing) {
        const response = this.idempotentResponse(existing, expected, ctrl);
        await queryRunner.rollbackTransaction();
        return response;
      }

      const entity = scopedRepo.create({
        SUC: suc,
        CONT: cont,
        ART: art,
        UPC: upc ?? null,
        ALMACEN: almacen,
        CANT: cantidad,
        TIPO_MOV: tipoMov,
        IDUSUARIO: Number(user.sub),
        CAPTURA_UUID: captureUuid,
      });

      const saved = await scopedRepo.save(entity);

      await this.runSyncProcedure(queryRunner, suc, cont, art);
      await this.assertSyncedDetalle(queryRunner, { suc, cont, art });

      await queryRunner.commitTransaction();

      return this.buildCaptureResponse(saved, false, ctrl);
    } catch (err) {
      await queryRunner.rollbackTransaction();

      // Unique UUID => idempotente
      if (err instanceof QueryFailedError) {
        const message = (err as any)?.message ?? '';
        if (
          message.includes('UQ_DAT_CONT_CAPTURA_UUID') ||
          message.includes('CAPTURA_UUID')
        ) {
          const existing = await this.repo.findOne({
            where: { CAPTURA_UUID: captureUuid },
          });
          if (existing) {
            return this.idempotentResponse(existing, expected, ctrl);
          }
        }
      }

      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async listarCapturas(query: ListDatContCapDto, user: JwtPayload) {
    const contCode = (query.cont ?? '').trim().toUpperCase();
    if (!contCode) throw new BadRequestException('cont es requerido');

    const { suc: sucToUse } = await this.resolveConteo(
      contCode,
      user,
      query.suc,
      false,
    );

    const rawPage = Number(query.page ?? 1);
    const safePage =
      Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
    const rawLimit = Number(query.limit ?? 50);
    const limit = Math.min(
      Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 50, 1),
      500,
    );
    const skip = (safePage - 1) * limit;

    const almacenFilter = (query.almacen ?? '').trim().toUpperCase();
    const upcFilter = (query.upc ?? '').trim();

    const qb = this.repo
      .createQueryBuilder('c')
      .where('c.SUC = :suc', { suc: sucToUse })
      .andWhere('c.CONT = :cont', { cont: contCode });

    const sumQb = this.repo
      .createQueryBuilder('c')
      .where('c.SUC = :suc', { suc: sucToUse })
      .andWhere('c.CONT = :cont', { cont: contCode });

    if (almacenFilter && almacenFilter !== 'TODOS') {
      qb.andWhere('c.ALMACEN = :alm', { alm: almacenFilter });
      sumQb.andWhere('c.ALMACEN = :alm', { alm: almacenFilter });
    }

    if (upcFilter) {
      qb.andWhere('c.UPC LIKE :upc', { upc: `${upcFilter}%` });
      sumQb.andWhere('c.UPC LIKE :upc', { upc: `${upcFilter}%` });
    }

    const sumRow = await sumQb.select('SUM(c.CANT)', 'sumCant').getRawOne();
    const sumCant = this.toNumber(sumRow?.sumCant) ?? 0;

    const [rows, total] = await qb
      .orderBy('c.FCNR', 'DESC')
      .addOrderBy('c.ID', 'DESC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return {
      data: rows,
      page: safePage,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      suc: sucToUse,
      cont: contCode,
      sumCant,
    };
  }

  async resumen(cont: string, user: JwtPayload, suc?: string) {
    const { cont: contCode, suc: sucToUse } = await this.resolveConteo(
      cont,
      user,
      suc,
      false,
    );

    const row = await this.repo
      .createQueryBuilder('c')
      .select(
        "SUM(CASE WHEN c.ALMACEN = '001' THEN c.CANT ELSE 0 END)",
        'cap001',
      )
      .addSelect(
        "SUM(CASE WHEN c.ALMACEN = '002' THEN c.CANT ELSE 0 END)",
        'cap002',
      )
      .addSelect(
        "SUM(CASE WHEN c.ALMACEN = 'M001' THEN c.CANT ELSE 0 END)",
        'capM1',
      )
      .addSelect(
        "SUM(CASE WHEN c.ALMACEN = 'T001' THEN c.CANT ELSE 0 END)",
        'capT1',
      )
      .where('c.SUC = :suc AND c.CONT = :cont', {
        suc: sucToUse,
        cont: contCode,
      })
      .getRawOne();

    const cap001 = this.toNumber(row?.cap001) ?? 0;
    const cap002 = this.toNumber(row?.cap002) ?? 0;
    const capM1 = this.toNumber(row?.capM1) ?? 0;
    const capT1 = this.toNumber(row?.capT1) ?? 0;
    const capTotal = cap001 + cap002 + capM1 + capT1;

    return {
      cont: contCode,
      suc: sucToUse,
      cap001,
      cap002,
      capM1,
      capT1,
      capTotal,
    };
  }

  private async resolveConteo(
    cont: string,
    user: JwtPayload,
    suc?: string,
    requireCaptureState = false,
  ): Promise<NormalizedConteo> {
    const contCode = (cont ?? '').trim().toUpperCase();
    if (!contCode) throw new BadRequestException('cont es requerido');

    const { total, sucursales } = await this.resolveScope(user);
    const explicitSuc = (suc ?? '').trim().toUpperCase();
    if (explicitSuc && !total && !sucursales.includes(explicitSuc)) {
      throw new ForbiddenException('Sucursal no autorizada');
    }
    if (!total && !sucursales.length) {
      throw new NotFoundException(`Conteo ${contCode} no existe para la sucursal solicitada`);
    }
    const matches = await this.ctrlRepo.find({
      where: {
        CONT: contCode,
        ...(explicitSuc ? { SUC: explicitSuc } : !total ? { SUC: In(sucursales) } : {}),
      },
    });
    const allowed = matches.filter((item) => {
      const branch = (item.SUC ?? '').trim().toUpperCase();
      return branch && (!explicitSuc || branch === explicitSuc) && (total || sucursales.includes(branch));
    });
    if (allowed.length > 1) throw new ConflictException('Conteo ambiguo; especifica sucursal');
    const ctrl = allowed[0];

    if (!ctrl) {
      throw new NotFoundException(
        `Conteo ${contCode} no existe para la sucursal solicitada`,
      );
    }

    const normalizedSuc = (ctrl.SUC ?? '').trim().toUpperCase();
    if (!normalizedSuc)
      throw new BadRequestException('SUC no disponible para este conteo');


    if (requireCaptureState) {
      const estado = (ctrl.ESTA ?? '').trim().toUpperCase();
      if (estado !== 'CAPTURA' && estado !== 'LISTO') {
        throw new ConflictException(
          `Conteo ${contCode} no está en estado CAPTURA/LISTO`,
        );
      }
    }

    return { cont: contCode, suc: normalizedSuc, ctrl };
  }

  private async resolveArticulo(input: {
    suc: string;
    art?: string;
    upc?: string;
  }) {
    const upc = (input.upc ?? '').trim();
    const art = (input.art ?? '').trim().toUpperCase();

    if (!upc && !art) {
      throw new BadRequestException('Envía UPC o ART para capturar.');
    }

    if (upc && art) {
      const match = await this.artRepo.findOne({
        where: { SUC: input.suc, UPC: upc },
      });
      if (!match) {
        throw new NotFoundException(
          `UPC ${upc} no existe en la sucursal ${input.suc}`,
        );
      }
      if (match && (match.ART ?? '').trim().toUpperCase() !== art) {
        throw new BadRequestException(
          `UPC ${upc} no corresponde al ART ${art} en la sucursal ${input.suc}`,
        );
      }
      return { art, upc };
    }

    if (art && !upc) {
      const row = await this.artRepo.findOne({
        where: { SUC: input.suc, ART: art },
      });
      if (!row)
        throw new NotFoundException(
          `ART ${art} no existe en la sucursal ${input.suc}`,
        );
      return { art, upc: row.UPC ?? null };
    }

    const row = await this.artRepo.findOne({
      where: { SUC: input.suc, UPC: upc },
    });
    if (!row) {
      throw new NotFoundException(
        `UPC ${upc} no existe en la sucursal ${input.suc}`,
      );
    }
    return { art: (row.ART ?? '').trim().toUpperCase(), upc: row.UPC };
  }

  private async validateArticuloEnConteo(input: {
    suc: string;
    cont: string;
    upc?: string | null;
  }) {
    const upc = (input.upc ?? '').trim();
    if (!upc) {
      throw new BadRequestException(
        'Envía UPC para validar el conteo seleccionado.',
      );
    }

    const row = await this.detRepo.findOne({
      where: { SUC: input.suc, CONT: input.cont, UPC: upc },
    });
    if (!row) {
      throw new BadRequestException(
        `El UPC ${upc} no está dentro del conteo ${input.cont} seleccionado.`,
      );
    }
  }

  private normalizeCantidad(value: number, tipoMov?: string) {
    const num = Number(value);
    if (!Number.isFinite(num))
      throw new BadRequestException('cantidad inválida');

    const tipo = (tipoMov ?? '').trim().toUpperCase();
    if (tipo === 'SUB') return -Math.abs(num);
    if (tipo === 'ADD') return Math.abs(num);
    return num;
  }

  private normalizeAlmacen(value: string) {
    const alm = (value ?? '').trim().toUpperCase();
    if (!['001', '002', 'M001', 'T001'].includes(alm)) {
      throw new BadRequestException('almacen inválido');
    }
    return alm;
  }

  private async resolveScope(user: JwtPayload) {
    const userId = parseIdentityNumber(user?.sub);
    const roleId = parseIdentityNumber(user?.roleId);
    const username = typeof user?.username === 'string' ? user.username.trim() : '';
    if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(roleId) || roleId < 0 || !username) {
      throw new UnauthorizedException('Identidad de usuario incompleta');
    }
    const total = await this.accessService.hasExplicitFrontTotal(userId, roleId);
    if (total) return { total, sucursales: [] as string[] };
    const rows = await this.usrModSucRepo.find({ where: { MODULO: 'DAT_CONT_CAPTURA', USUARIO: username, ACTIVO: true } });
    return { total, sucursales: [...new Set(rows.map((row) => (row.SUC ?? '').trim().toUpperCase()).filter(Boolean))] };
  }

  private async runSyncProcedure(
    queryRunner: QueryRunner,
    suc: string,
    cont: string,
    art: string,
  ) {
    await queryRunner.query(
      'EXEC dbo.sp_cont_sync_captura_art @SUC = @0, @CONT = @1, @ART = @2',
      [suc, cont, art],
    );
  }

  private async assertSyncedDetalle(
    queryRunner: QueryRunner,
    input: { suc: string; cont: string; art: string },
  ) {
    const expectedRows = await queryRunner.query(
      `
      SELECT
        SUM(CASE WHEN ALMACEN = '001' THEN CANT ELSE 0 END) AS cap001,
        SUM(CASE WHEN ALMACEN = '002' THEN CANT ELSE 0 END) AS cap002,
        SUM(CASE WHEN ALMACEN = 'M001' THEN CANT ELSE 0 END) AS capM1,
        SUM(CASE WHEN ALMACEN = 'T001' THEN CANT ELSE 0 END) AS capT1
      FROM dbo.DAT_CONT_CAPTURA
      WHERE SUC = @0
        AND CONT = @1
        AND UPPER(LTRIM(RTRIM(ART))) = UPPER(LTRIM(RTRIM(@2)))
      `,
      [input.suc, input.cont, input.art],
    );

    const expectedRow = (expectedRows?.[0] ?? {}) as Record<string, unknown>;
    const cap001 = this.toNumber(expectedRow['cap001']) ?? 0;
    const cap002 = this.toNumber(expectedRow['cap002']) ?? 0;
    const capM1 = this.toNumber(expectedRow['capM1']) ?? 0;
    const capT1 = this.toNumber(expectedRow['capT1']) ?? 0;
    const capTotal = cap001 + cap002 + capM1 + capT1;

    const detRows = await queryRunner.query(
      `
      SELECT
        [001] AS det001,
        [002] AS det002,
        M001  AS detM1,
        T001  AS detT1,
        TOTAL AS detTotal
      FROM dbo.DAT_DET_SVR
      WHERE SUC = @0
        AND CONT = @1
        AND UPPER(LTRIM(RTRIM(ART))) = UPPER(LTRIM(RTRIM(@2)))
      `,
      [input.suc, input.cont, input.art],
    );

    if (detRows.length !== 1) {
      throw new ConflictException(
        `Sincronización inválida para ART ${input.art}: se esperaban 1 fila en DAT_DET_SVR y hay ${detRows.length}.`,
      );
    }

    const det = detRows[0] as Record<string, unknown>;
    const det001 = this.toNumber(det['det001']) ?? 0;
    const det002 = this.toNumber(det['det002']) ?? 0;
    const detM1 = this.toNumber(det['detM1']) ?? 0;
    const detT1 = this.toNumber(det['detT1']) ?? 0;
    const detTotal = this.toNumber(det['detTotal']) ?? 0;

    const inSync =
      this.nearlyEqual(det001, cap001) &&
      this.nearlyEqual(det002, cap002) &&
      this.nearlyEqual(detM1, capM1) &&
      this.nearlyEqual(detT1, capT1) &&
      this.nearlyEqual(detTotal, capTotal);

    if (!inSync) {
      this.logger.warn(
        `[captura-sync-mismatch] suc=${input.suc} cont=${input.cont} art=${input.art} expected=[${cap001},${cap002},${capM1},${capT1},${capTotal}] got=[${det001},${det002},${detM1},${detT1},${detTotal}]`,
      );
      throw new ConflictException(
        `No se pudo sincronizar DAT_DET_SVR para ART ${input.art}. Se canceló la captura.`,
      );
    }
  }

  private nearlyEqual(left: number, right: number, epsilon = 0.0001) {
    return Math.abs(left - right) <= epsilon;
  }

  private buildCaptureResponse(
    entity: DatContCapEntity,
    idempotent: boolean,
    ctrl?: DatContCtrlEntity,
  ) {
    return {
      id: entity.ID,
      cont: entity.CONT,
      suc: entity.SUC,
      art: entity.ART,
      upc: entity.UPC,
      almacen: entity.ALMACEN,
      cantidad: entity.CANT,
      tipoMov: entity.TIPO_MOV,
      capturaUuid: entity.CAPTURA_UUID,
      fcnr: entity.FCNR,
      idUsuario: entity.IDUSUARIO,
      idempotent,
      estadoConteo: ctrl?.ESTA ?? null,
    };
  }

  private idempotentResponse(
    entity: DatContCapEntity,
    expected: { suc: string; cont: string; art: string; upc: string | null; almacen: string; cantidad: number; tipoMov: string; userId: number },
    ctrl: DatContCtrlEntity,
  ) {
    const normalize = (value: unknown) => String(value ?? '').trim().toUpperCase();
    if (
      normalize(entity.SUC) !== normalize(expected.suc) ||
      normalize(entity.CONT) !== normalize(expected.cont) ||
      normalize(entity.ART) !== normalize(expected.art) ||
      normalize(entity.UPC) !== normalize(expected.upc) ||
      normalize(entity.ALMACEN) !== normalize(expected.almacen) ||
      Number(entity.CANT) !== expected.cantidad ||
      normalize(entity.TIPO_MOV) !== expected.tipoMov ||
      Number(entity.IDUSUARIO) !== expected.userId
    ) {
      throw new ConflictException('El UUID de captura corresponde a otra operación.');
    }
    return this.buildCaptureResponse(entity, true, ctrl);
  }

  private toNullableNumber(value: unknown) {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }

  private toNumber(value: unknown) {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
}
