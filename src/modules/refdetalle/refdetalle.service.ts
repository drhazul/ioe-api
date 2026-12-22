import { AccessService } from '../access/access.service';
import { alcancePv } from '../pvctrfolasvr/alcance-pv';
import { businessDateTime, businessSqlDate } from '../../common/time/fecha-negocio';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError, Repository } from 'typeorm';
import type { JwtPayload } from '../auth/jwt.strategy';
import { PvRefDetalleAsignarDto } from './dto/pv-refdetalle-asignar.dto';
import { PvRefDetalleCrearDto } from './dto/pv-refdetalle-crear.dto';
import { PvRefDetalleQueryDto } from './dto/pv-refdetalle-query.dto';
import { RefDetalleEntity } from './refdetalle.entity';
import { CreateRefDetalleDto } from './dto/create-refdetalle.dto';
import { UpdateRefDetalleDto } from './dto/update-refdetalle.dto';

@Injectable()
export class RefDetalleService {
  private static readonly TIPOS_REFERENCIA = new Set([
    'TARJETA',
    'TARJETA CREDITO',
    'CHEQUE',
    'TRANSFERENCIA',
    'DEPOSITO 3RO',
  ]);

  constructor(
    @InjectRepository(RefDetalleEntity)
    private readonly repo: Repository<RefDetalleEntity>,
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
  ) {}

  async findAll(user: JwtPayload) {
    const scope = await this.scope(user, 'canRead');
    const query = this.repo.createQueryBuilder('r').orderBy('r.IDREF', 'ASC');
    if (!scope.accesoTotal) {
      query.leftJoin('(SELECT IDFOL, SUC FROM dbo.PV_CTR_FOL_ASVR)', 'f', 'f.IDFOL = r.IDFOL')
        .where(this.branchFilter(':...sucs'), { sucs: scope.sucursales });
    }
    return query.getMany();
  }

  private branchFilter(slots: string) {
    const ref = "NULLIF(UPPER(LTRIM(RTRIM(r.SUC))), '')";
    const folio = "NULLIF(UPPER(LTRIM(RTRIM(f.SUC))), '')";
    return `COALESCE(${ref}, ${folio}) IN (${slots}) AND COALESCE(${folio}, ${ref}) IN (${slots})`;
  }

  private async checkReference(manager: EntityManager, scope: Awaited<ReturnType<typeof alcancePv>>,
    row: Pick<RefDetalleEntity, 'IDFOL' | 'SUC'>) {
    if (scope.accesoTotal) return;
    const folio = row.IDFOL ? await manager.query(
      'SELECT SUC FROM dbo.PV_CTR_FOL_ASVR WITH (HOLDLOCK) WHERE IDFOL = @0', [row.IDFOL]) : [];
    this.assertBranches(scope, row.SUC, ...folio.map((f: { SUC: unknown }) => f.SUC));
  }

  private async checkedRow(manager: EntityManager, scope: Awaited<ReturnType<typeof alcancePv>>, idref: string) {
    const row = await manager.findOne(RefDetalleEntity, { where: { IDREF: idref } });
    if (!row) throw new NotFoundException(`REF_DETALLE ${idref} no existe`);
    await this.checkReference(manager, scope, row);
    return row;
  }

  async findOne(idref: string, user: JwtPayload) {
    const scope = await this.scope(user, 'canRead');
    return this.dataSource.transaction('SERIALIZABLE', manager => this.checkedRow(manager, scope, idref));
  }

  async create(dto: CreateRefDetalleDto, user: JwtPayload) {
    const scope = await this.scope(user, 'canCreate');
    const entity = this.repo.create({
      IDREF: dto.IDREF,
      SUC: dto.SUC ?? null,
      FCNR: dto.FCNR ? new Date(dto.FCNR) : null,
      FCND: dto.FCND ? businessSqlDate(dto.FCND) : null,
      OPV: dto.OPV ?? null,
      IDFOL: dto.IDFOL ?? null,
      IDC: dto.IDC ?? null,
      RFCEMISOR: dto.RFCEMISOR ?? null,
      TIPO: dto.TIPO ?? null,
      IMPT: dto.IMPT ?? null,
      ESTATUS: dto.ESTATUS ?? null,
    });

    return this.dataSource.transaction('SERIALIZABLE', async manager => {
      await this.checkReference(manager, scope, entity);
      if (await manager.existsBy(RefDetalleEntity, { IDREF: entity.IDREF })) {
        throw new ConflictException(`IDREF ${dto.IDREF} ya existe`);
      }
      await manager.insert(RefDetalleEntity, entity);
      return entity;
    });
  }

  async update(idref: string, dto: UpdateRefDetalleDto, user: JwtPayload) {
    const scope = await this.scope(user, 'canUpdate');

    const partial: Partial<RefDetalleEntity> = {};
    if (dto.SUC !== undefined) partial.SUC = dto.SUC ?? null;
    if (dto.FCNR !== undefined)
      partial.FCNR = dto.FCNR ? new Date(dto.FCNR) : null;
    if (dto.FCND !== undefined)
      partial.FCND = dto.FCND ? businessSqlDate(dto.FCND) : null;
    if (dto.OPV !== undefined) partial.OPV = dto.OPV ?? null;
    if (dto.IDFOL !== undefined) partial.IDFOL = dto.IDFOL ?? null;
    if (dto.IDC !== undefined) partial.IDC = dto.IDC ?? null;
    if (dto.RFCEMISOR !== undefined) partial.RFCEMISOR = dto.RFCEMISOR ?? null;
    if (dto.TIPO !== undefined) partial.TIPO = dto.TIPO ?? null;
    if (dto.IMPT !== undefined) partial.IMPT = dto.IMPT ?? null;
    if (dto.ESTATUS !== undefined) partial.ESTATUS = dto.ESTATUS ?? null;

    return this.dataSource.transaction('SERIALIZABLE', async manager => {
      const row = await this.checkedRow(manager, scope, idref);
      const updated = this.repo.merge(row, partial);
      await this.checkReference(manager, scope, updated);
      return manager.save(updated);
    });
  }

  async findByFolioForPv(query: PvRefDetalleQueryDto, user: JwtPayload) {
    const idfol = this.normalizeText(query.idfol);
    if (!idfol) {
      throw new BadRequestException('idfol es requerido');
    }
    const tipo = this.normalizeUpper(query.tipo ?? '');
    const scope = await this.scope(user, 'canRead');
    const params: unknown[] = [idfol];
    const where = ['r.IDFOL = @0'];
    if (tipo) {
      where.push("UPPER(LTRIM(RTRIM(ISNULL(r.TIPO, '')))) = @1");
      params.push(tipo);
    }
    if (!scope.accesoTotal) {
      const slots = scope.sucursales.map(suc => '@' + (params.push(suc) - 1)).join(',');
      where.push(this.branchFilter(slots));
    }
    return this.repo.query(
      `SELECT r.* FROM dbo.REF_DETALLE r
       LEFT JOIN dbo.PV_CTR_FOL_ASVR f ON f.IDFOL = r.IDFOL
       WHERE ${where.join(' AND ')}
       ORDER BY r.FCNR DESC, r.IDREF DESC`, params);
  }

  async createForPv(dto: PvRefDetalleCrearDto, user: JwtPayload) {
    const suc = this.normalizeText(dto.suc);
    const idfol = this.normalizeText(dto.idfol);
    const rfcEmisor = this.normalizeText(dto.rfcEmisor);
    const tipo = this.normalizeTipo(dto.tipo);
    const idc = this.toNumber(dto.idc);
    const impt = this.toNumber(dto.impt);
    const opv =
      this.normalizeText(dto.opv) ||
      this.normalizeText(user?.username) ||
      String(user?.sub ?? '').trim();
    const fcnd = dto.fcnd ? businessSqlDate(dto.fcnd) : new Date();
    const customIdref = this.normalizeText(dto.idref);

    if (!suc) throw new BadRequestException('suc es requerido');
    if (!idfol) throw new BadRequestException('idfol es requerido');
    if (!Number.isFinite(idc))
      throw new BadRequestException('idc es requerido');
    if (Number(idc) <= 0) throw new BadRequestException('idc invalido');
    if (!rfcEmisor) throw new BadRequestException('rfcEmisor es requerido');
    if (!Number.isFinite(impt) || Number(impt) <= 0) {
      throw new BadRequestException('impt debe ser mayor a 0');
    }
    if (!opv) throw new BadRequestException('opv es requerido');
    if (this.isFormaNoEfectivo(tipo) && Number(idc) === 1) {
      throw new BadRequestException(
        'Para formas no efectivo el cliente no puede ser 1',
      );
    }

    const scope = await this.scope(user, 'canCreate');
    this.assertBranches(scope, suc);

    if (Number.isNaN(fcnd.getTime())) {
      throw new BadRequestException('fcnd invalida');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const folio = await this.loadFolioContext(queryRunner, idfol);
      if (
        this.normalizeUpper(folio.suc) &&
        this.normalizeUpper(folio.suc) !== this.normalizeUpper(suc)
      ) {
        throw new BadRequestException(
          `La sucursal ${suc} no corresponde al folio ${idfol}`,
        );
      }
      if (
        Number.isFinite(folio.clien) &&
        Number(folio.clien) > 0 &&
        Math.trunc(Number(folio.clien)) !== Math.trunc(Number(idc))
      ) {
        throw new BadRequestException(
          `El cliente ${idc} no corresponde al folio ${idfol}`,
        );
      }

      let idref = customIdref;
      if (idref) {
        const exists = await queryRunner.query(
          'SELECT TOP 1 IDREF FROM dbo.REF_DETALLE WHERE IDREF = @0',
          [idref],
        );
        if (exists?.length) {
          throw new ConflictException(`IDREF ${idref} ya existe`);
        }
      } else {
        idref = await this.generateUniqueIdref(queryRunner, Number(idc), fcnd);
      }

      await queryRunner.query(
        `
        INSERT INTO dbo.REF_DETALLE (
          SUC,
          IDREF,
          FCNR,
          FCND,
          OPV,
          IDFOL,
          IDC,
          RfcEmisor,
          TIPO,
          IMPT,
          ESTATUS
        )
        VALUES (
          @0,
          @1,
          GETDATE(),
          @2,
          @3,
          @4,
          @5,
          @6,
          @7,
          @8,
          'CAPTURADO'
        )
        `,
        [
          suc,
          idref,
          fcnd,
          opv,
          idfol,
          Number(idc),
          rfcEmisor,
          tipo,
          Number(impt),
        ],
      );

      await queryRunner.commitTransaction();
      return {
        ok: true,
        idref,
        fcnd: businessDateTime(fcnd),
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  private async loadFolioContext(
    executor: { query: (sql: string, params?: unknown[]) => Promise<any[]> },
    idfol: string,
  ) {
    const rows = await executor.query(
      `
      SELECT TOP 1
        SUC,
        CLIEN
      FROM dbo.PV_CTR_FOL_ASVR WITH (HOLDLOCK)
      WHERE IDFOL = @0
      `,
      [idfol],
    );
    if (!rows?.length) {
      throw new NotFoundException(`La cotizacion ${idfol} no existe`);
    }
    const row = (rows[0] ?? {}) as Record<string, unknown>;
    return {
      suc: this.normalizeText(row.SUC),
      clien: this.toNumber(row.CLIEN),
    };
  }

  async assignForPv(dto: PvRefDetalleAsignarDto, user: JwtPayload) {
    const idref = this.normalizeText(dto.idref);
    if (!idref) throw new BadRequestException('idref es requerido');
    const expectedIdfol = this.normalizeText(dto.idfol ?? '');

    return this.mutateForPv(user, idref, expectedIdfol, 'canUpdate');
  }

  async removeForPv(idrefRaw: string, idfolRaw: string | undefined, user: JwtPayload) {
    const idref = this.normalizeText(idrefRaw);
    if (!idref) throw new BadRequestException('idref es requerido');
    return this.mutateForPv(user, idref, this.normalizeText(idfolRaw ?? ''), 'canDelete');
  }

  private async mutateForPv(
    user: JwtPayload, idref: string, expectedIdfol: string, action: 'canUpdate' | 'canDelete',
  ) {
    const scope = await this.scope(user, action);
    return this.dataSource.transaction(async manager => {
      const rows = await manager.query(
        `SELECT r.*, f.SUC AS FOLIO_SUC FROM dbo.REF_DETALLE r WITH (UPDLOCK, HOLDLOCK)
         LEFT JOIN dbo.PV_CTR_FOL_ASVR f WITH (HOLDLOCK) ON f.IDFOL = r.IDFOL
         WHERE r.IDREF = @0`, [idref]);
      const row = rows[0];
      if (!row) throw new NotFoundException(`REF_DETALLE ${idref} no existe`);
      this.assertBranches(scope, row.SUC, row.FOLIO_SUC);
      if (expectedIdfol && expectedIdfol !== this.normalizeText(row.IDFOL)) {
        throw new BadRequestException(`La referencia ${idref} no pertenece al folio ${expectedIdfol}`);
      }
      if (action === 'canDelete') {
        await manager.query('DELETE FROM dbo.REF_DETALLE WHERE IDREF = @0', [idref]);
        return { deleted: true, idref };
      }
      if (!this.normalizeText(row.RfcEmisor ?? row.RFCEMISOR)) {
        throw new BadRequestException(`La referencia ${idref} no tiene RfcEmisor`);
      }
      if (!Number.isFinite(this.toNumber(row.IMPT))) {
        throw new BadRequestException(`La referencia ${idref} no tiene IMPT`);
      }
      await manager.query("UPDATE dbo.REF_DETALLE SET ESTATUS = 'PROCESADO' WHERE IDREF = @0", [idref]);
      return { ok: true, idref };
    });
  }

  async remove(idref: string, user: JwtPayload) {
    const scope = await this.scope(user, 'canDelete');
    try {
      await this.dataSource.transaction('SERIALIZABLE', async manager => {
        const row = await this.checkedRow(manager, scope, idref);
        await manager.remove(row);
      });
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar REF_DETALLE ${idref} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    }
    return { deleted: true, IDREF: idref };
  }

  private async generateUniqueIdref(
    queryRunner: { query: (sql: string, params?: unknown[]) => Promise<any[]> },
    idc: number,
    fcnd: Date,
  ) {
    for (let i = 0; i < 8; i++) {
      const candidate = this.generateIdrefCandidate(idc, fcnd);
      const rows = await queryRunner.query(
        'SELECT TOP 1 IDREF FROM dbo.REF_DETALLE WHERE IDREF = @0',
        [candidate],
      );
      if (!rows?.length) return candidate;
    }
    throw new ConflictException('No se pudo generar IDREF único');
  }

  private generateIdrefCandidate(idc: number, fcnd: Date) {
    const dd = String(fcnd.getDate()).padStart(2, '0');
    const mm = String(fcnd.getMonth() + 1).padStart(2, '0');
    const yyyy = String(fcnd.getFullYear()).padStart(4, '0');
    const idcPart = Math.trunc(idc).toString();
    const uuidPart = randomUUID().replace(/-/g, '').slice(-8).toUpperCase();
    return `${dd}${mm}${yyyy}-${idcPart}-${uuidPart}`;
  }

  private normalizeText(value: unknown) {
    return String(value ?? '').trim();
  }

  private normalizeUpper(value: unknown) {
    return this.normalizeText(value).toUpperCase();
  }

  private toNumber(value: unknown) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue : NaN;
  }

  private scope(user: JwtPayload, action: Parameters<typeof alcancePv>[3]) {
    return alcancePv(this.access, user, 'refdetalle', action, user?.username?.trim() ?? '');
  }

  private assertBranches(scope: Awaited<ReturnType<typeof alcancePv>>, ...values: unknown[]) {
    if (scope.accesoTotal) return;
    const branches = values.map(value => this.normalizeUpper(value)).filter(Boolean);
    if (!branches.length || branches.some(suc => !scope.sucursales.includes(suc))) {
      throw new ForbiddenException('Sucursal de referencia fuera del alcance autorizado');
    }
  }

  private normalizeTipo(value: unknown) {
    const raw = this.normalizeUpper(value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, '');
    const aliases: Record<string, string> = {
      TARJETA: 'TARJETA',
      CARD: 'TARJETA',
      TARJETACREDITO: 'TARJETA CREDITO',
      TARJETADECREDITO: 'TARJETA CREDITO',
      CHEQUE: 'CHEQUE',
      TRANSFERENCIA: 'TRANSFERENCIA',
      TRANSFER: 'TRANSFERENCIA',
      SPEI: 'TRANSFERENCIA',
      DEPOSITO3RO: 'DEPOSITO 3RO',
      DEPOSITO3ROS: 'DEPOSITO 3RO',
      DEPOSITOTERCERO: 'DEPOSITO 3RO',
    };
    const tipo = aliases[raw] ?? this.normalizeUpper(value);
    if (!RefDetalleService.TIPOS_REFERENCIA.has(tipo)) {
      throw new BadRequestException(
        'tipo invalido. Valores permitidos: TARJETA, TARJETA CREDITO, CHEQUE, TRANSFERENCIA, DEPOSITO 3RO',
      );
    }
    return tipo;
  }

  private isFormaNoEfectivo(tipo: string) {
    const normalized = this.normalizeUpper(tipo);
    return normalized !== 'EFECTIVO';
  }
}
