import { AccessService } from '../access/access.service';
import { alcancePv } from '../pvctrfolasvr/alcance-pv';
import {
  acquirePsFolioMutex,
  acquirePsFolioMutexSet,
} from '../pvctrfolasvr/ps-folio-mutex';
import { businessSqlDate } from '../../common/time/fecha-negocio';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { PromocionesService } from '../promociones/promociones.service';
import { PvTicketLogEntity } from './pvticketlog.entity';
import { CreatePvTicketLogDto } from './dto/create-pvticketlog.dto';
import { UpdatePvTicketLogDto } from './dto/update-pvticketlog.dto';
import { AuthorizePvTicketLogPriceDto } from './dto/authorize-pvticketlog-price.dto';
import { UpdatePvTicketLogPriceDto } from './dto/update-pvticketlog-price.dto';

@Injectable()
export class PvTicketLogService {
  constructor(
    @InjectRepository(PvTicketLogEntity)
    private readonly repo: Repository<PvTicketLogEntity>,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly promocionesService: PromocionesService,
    private readonly access: AccessService,
  ) {}

  private scope(
    user: JwtPayload,
    action: 'canRead' | 'canUpdate' | 'canDelete',
  ) {
    return alcancePv(this.access, user, 'pvticketlog', action, user?.username?.trim() ?? '');
  }

  private async checkFolio(
    scope: Awaited<ReturnType<typeof alcancePv>>,
    idfol: unknown,
    editing: boolean,
    executor: { query(sql: string, params?: unknown[]): Promise<any> } = this.dataSource,
  ) {
    const folio = this.normalizeText(idfol);
    if (!folio) throw new ForbiddenException('Se requiere folio del ticket');
    const rows = await executor.query(
      `SELECT TOP 2 SUC, AUT, ESTA FROM dbo.PV_CTR_FOL_ASVR
       WHERE IDFOL = @0`, [folio],
    );
    const suc = this.normalizeUpper(rows[0]?.SUC);
    if (rows.length !== 1 || !suc || (!scope.accesoTotal && !scope.sucursales.includes(suc))) {
      throw new ForbiddenException('Folio fuera del alcance autorizado');
    }
    if (editing && (!['CA','CP','VF'].includes(this.normalizeUpper(rows[0].AUT)) ||
        !['PENDIENTE','EDITANDO'].includes(this.normalizeUpper(rows[0].ESTA)))) {
      throw new ForbiddenException('El ticket no corresponde a una cotización editable');
    }
    return suc;
  }

  async findAll(user: JwtPayload, idfol?: string) {
    const scope = await this.scope(user, 'canRead');
    const folio = idfol?.trim();
    if (folio) {
      await this.checkFolio(scope, folio, false);
      return this.repo.find({ where: { IDFOL: folio }, order: { UPDATED_AT: 'ASC' } });
    }
    if (scope.accesoTotal) return this.repo.find({ order: { ID: 'ASC' } });
    return this.repo.createQueryBuilder('ticket')
      .where('EXISTS (SELECT 1 FROM dbo.PV_CTR_FOL_ASVR f WHERE f.IDFOL = ticket.IDFOL AND f.SUC IN (:...sucs))',
        { sucs: scope.sucursales })
      .orderBy('ticket.ID', 'ASC').getMany();
  }

  async findOne(id: string, user: JwtPayload) {
    const scope = await this.scope(user, 'canRead');
    const row = await this.loadLine(id);
    await this.checkFolio(scope, row.IDFOL, false);
    return row;
  }

  private async loadLine(id: string) {
    const row = await this.repo.findOne({ where: { ID: id } });
    if (!row) throw new NotFoundException(`PV_TICKET_LOG ${id} no existe`);
    return row;
  }

  async create(dto: CreatePvTicketLogDto, user: JwtPayload) {
    // El renglón modifica una cotización existente, no crea un folio.
    await this.scope(user, 'canUpdate');
    const rawIdfol = this.normalizeText(dto.IDFOL);
    if (!rawIdfol) throw new ForbiddenException('Se requiere folio del ticket');
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let saved: PvTicketLogEntity;
    try {
      const mutex = await acquirePsFolioMutex(runner, rawIdfol);
      if (!mutex.exists || !mutex.idfolCurrent) throw new NotFoundException(`PV_CTR_FOL_ASVR ${rawIdfol} no existe`);
      const scope = await this.scope(user, 'canUpdate');
      await this.checkFolio(scope, mutex.idfolCurrent, true, runner);
      const repo = runner.manager.getRepository(PvTicketLogEntity);
      const exists = await repo.exist({ where: { ID: dto.ID } });
      if (exists) throw new ConflictException(`ID ${dto.ID} ya existe`);
      const entity = repo.create({
        ID: dto.ID,
        IDFOL: mutex.idfolCurrent,
        UPC: dto.UPC ?? null,
        ART: dto.ART ?? null,
        DES: dto.DES ?? null,
        CTD: dto.CTD ?? null,
        PVTA: dto.PVTA ?? null,
        PVTAT: dto.PVTAT ?? null,
        ORD: dto.ORD ?? null,
        IDDEV: dto.IDDEV ?? null,
        CTDD: dto.CTDD ?? null,
        CTDDF: dto.CTDDF ?? null,
        TICKET_REL: dto.TICKET_REL ?? null,
        UPDATED_AT: dto.UPDATED_AT ? businessSqlDate(dto.UPDATED_AT) : null,
      });
      saved = await repo.save(entity);
      await runner.commitTransaction();
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
    await this.applyPromocionesForLine(saved!, user);
    return this.loadLine(saved!.ID);
  }

  async update(id: string, dto: UpdatePvTicketLogDto, user: JwtPayload) {
    await this.scope(user, 'canUpdate');
    const initialLine = await this.loadLine(id);
    const rawIdfol = this.normalizeText(initialLine.IDFOL);
    if (!rawIdfol) throw new ForbiddenException('Se requiere folio del ticket');
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let saved: PvTicketLogEntity;
    let shouldReapplyPromociones = false;
    try {
      const requestedDestination =
        dto.IDFOL === undefined ? rawIdfol : this.normalizeText(dto.IDFOL);
      if (!requestedDestination) {
        throw new BadRequestException('IDFOL destino es requerido');
      }
      const mutexInputs = [
        { requestId: 1, idfolInput: rawIdfol },
        ...(this.normalizeUpper(requestedDestination) === this.normalizeUpper(rawIdfol)
          ? []
          : [{ requestId: 2, idfolInput: requestedDestination }]),
      ];
      const mutexes = await acquirePsFolioMutexSet(runner, mutexInputs);
      const sourceMutex = mutexes.get(1);
      const destinationMutex = mutexInputs.length === 1 ? sourceMutex : mutexes.get(2);
      if (!sourceMutex?.exists || !sourceMutex.idfolCurrent) {
        throw new NotFoundException(`PV_CTR_FOL_ASVR ${rawIdfol} no existe`);
      }
      if (!destinationMutex?.exists || !destinationMutex.idfolCurrent) {
        throw new NotFoundException(`PV_CTR_FOL_ASVR ${requestedDestination} no existe`);
      }
      const lockedRows = await runner.query(
        `SELECT TOP 1 * FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK) WHERE ID = @0`,
        [id],
      );
      const row = (lockedRows?.[0] ?? null) as PvTicketLogEntity | null;
      if (!row) throw new NotFoundException(`PV_TICKET_LOG ${id} no existe`);
      if (this.normalizeText(row.IDFOL) !== rawIdfol) throw new ConflictException('El renglón cambió de folio');
      const scope = await this.scope(user, 'canUpdate');
      const sourceSuc = await this.checkFolio(scope, sourceMutex.idfolCurrent, true, runner);
      const destinationSuc = await this.checkFolio(scope, destinationMutex.idfolCurrent, true, runner);
      if (!scope.accesoTotal && (!scope.sucursales.includes(sourceSuc) || !scope.sucursales.includes(destinationSuc))) {
        throw new ForbiddenException('Traslado fuera de sucursales autorizadas');
      }
    const ordAssigned = this.normalizeOrd(row.ORD);
    const relatedCounterMovement = this.isRelatedCounterMovementRow(row);
    const transferring =
      this.normalizeUpper(sourceMutex.idfolCurrent) !==
      this.normalizeUpper(destinationMutex.idfolCurrent);
    const destinationOrd = dto.ORD === undefined ? '' : this.normalizeText(dto.ORD);
    const destinationTicketRel =
      dto.TICKET_REL === undefined ? '' : this.normalizeText(dto.TICKET_REL);
    if (
      transferring &&
      (ordAssigned ||
        this.normalizeText(row.TICKET_REL) ||
        relatedCounterMovement ||
        destinationOrd ||
        destinationTicketRel)
    ) {
      throw new ForbiddenException(
        'No se puede trasladar un renglón con ORD o referencia de ticket; conserva su vínculo con la cotización original.',
      );
    }

    if (relatedCounterMovement && dto.CTD !== undefined) {
      throw new ForbiddenException(
        'El contramovimiento relacionado solo se elimina al eliminar la ORD del artículo relacionado.',
      );
    }

    if (ordAssigned && dto.CTD !== undefined) {
      const currentQty = Number(row.CTD);
      const nextQty = Number(dto.CTD);
      const qtyChanged =
        !Number.isFinite(currentQty) ||
        !Number.isFinite(nextQty) ||
        Math.abs(currentQty - nextQty) > 0.0001;
      if (qtyChanged) {
        throw new ForbiddenException(
          'No se permite modificar CTD cuando el artículo ya tiene ORD asignada.',
        );
      }
    }

    if (dto.PVTA !== undefined) {
      if (relatedCounterMovement) {
        throw new ForbiddenException(
          'El contramovimiento relacionado solo se elimina al eliminar la ORD del artículo relacionado.',
        );
      }
      if (ordAssigned) {
        throw new ForbiddenException(
          'No se permite modificar PVTA cuando el artículo ya tiene ORD asignada.',
        );
      }
      throw new ForbiddenException(
        'Para actualizar PVTA usa el endpoint de autorizacion /pvticketlog/:id/precio',
      );
    }

    const partial: Partial<PvTicketLogEntity> = {};
    if (dto.IDFOL !== undefined) partial.IDFOL = destinationMutex.idfolCurrent;
    if (dto.UPC !== undefined) partial.UPC = dto.UPC ?? null;
    if (dto.ART !== undefined) partial.ART = dto.ART ?? null;
    if (dto.DES !== undefined) partial.DES = dto.DES ?? null;
    if (dto.CTD !== undefined) partial.CTD = dto.CTD ?? null;
    if (dto.PVTA !== undefined) partial.PVTA = dto.PVTA ?? null;
    if (dto.PVTAT !== undefined) partial.PVTAT = dto.PVTAT ?? null;
    if (dto.ORD !== undefined) partial.ORD = dto.ORD ?? null;
    if (dto.IDDEV !== undefined) partial.IDDEV = dto.IDDEV ?? null;
    if (dto.CTDD !== undefined) partial.CTDD = dto.CTDD ?? null;
    if (dto.CTDDF !== undefined) partial.CTDDF = dto.CTDDF ?? null;
    if (dto.TICKET_REL !== undefined)
      partial.TICKET_REL = dto.TICKET_REL ?? null;
    if (dto.UPDATED_AT !== undefined) {
      partial.UPDATED_AT = dto.UPDATED_AT
        ? businessSqlDate(dto.UPDATED_AT)
        : null;
    }

    const repo = runner.manager.getRepository(PvTicketLogEntity);
    // Repository.merge mutates its first argument. Keep the locked preimage so
    // promotion invalidation can compare the actual old folio/article/quantity.
    const previous = { ...row };
    const updated = repo.merge(row, partial);
    saved = await repo.save(updated);
    shouldReapplyPromociones = this.shouldReapplyPromocionesAfterUpdate(previous, saved);
    await runner.commitTransaction();
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
    if (shouldReapplyPromociones) await this.applyPromocionesForLine(saved!, user);
    return this.loadLine(saved!.ID);
  }

  async updatePrice(
    id: string,
    dto: UpdatePvTicketLogPriceDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    await this.scope(user, 'canUpdate');
    const initialLine = await this.loadLine(id);
    const rawIdfol = this.normalizeText(initialLine.IDFOL);
    if (!rawIdfol) throw new ForbiddenException('Se requiere folio del ticket');
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let updated: PvTicketLogEntity;
    let suc = '';
    let metadata: Record<string, unknown>;
    let auditUserId: number | null = null;
    try {
      const mutex = await acquirePsFolioMutex(runner, rawIdfol);
      if (!mutex.exists || !mutex.idfolCurrent) throw new NotFoundException(`PV_CTR_FOL_ASVR ${rawIdfol} no existe`);
      const lockedRows = await runner.query(
        `SELECT TOP 1 * FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK) WHERE ID = @0`,
        [id],
      );
      const row = (lockedRows?.[0] ?? null) as PvTicketLogEntity | null;
      if (!row) throw new NotFoundException(`PV_TICKET_LOG ${id} no existe`);
      if (this.normalizeText(row.IDFOL) !== rawIdfol) throw new ConflictException('El renglón cambió de folio');
      const scope = await this.scope(user, 'canUpdate');
      suc = await this.checkFolio(scope, mutex.idfolCurrent, true, runner);
    const ordAssigned = this.normalizeOrd(row.ORD);
    if (this.isRelatedCounterMovementRow(row)) {
      throw new ForbiddenException(
        'El contramovimiento relacionado solo se elimina al eliminar la ORD del artículo relacionado.',
      );
    }
    if (ordAssigned) {
      throw new ForbiddenException(
        'No se permite modificar PVTA cuando el artículo ya tiene ORD asignada.',
      );
    }

    const nextPvtaRaw = Number(dto.PVTA);
    if (!Number.isFinite(nextPvtaRaw) || nextPvtaRaw <= 0) {
      throw new BadRequestException('PVTA inválido');
    }
    const nextPvta = this.round2(nextPvtaRaw);

    const qty = Number(row.CTD ?? NaN);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new BadRequestException(
        'No se puede actualizar precio sin cantidad válida en el renglón',
      );
    }

    const oldPvta = this.round2(Number(row.PVTA ?? 0));
    const oldPvtat = this.round2(Number(row.PVTAT ?? qty * oldPvta));
    const nextPvtat = this.round2(qty * nextPvta);

    const requester = await this.loadUserWithRole(user.sub);
    const requesterRoleCode = this.normalizeUpper(requester?.roleCode ?? '');
    const isSupervisor = requesterRoleCode === 'SUPERPV';

    let authorizedBy = requester;
    let authMode = 'SELF_SUPERVISOR';

    if (!isSupervisor) {
      const authPassword = (dto.AUTH_PASSWORD ?? '').trim();
      if (!authPassword) {
        throw new ForbiddenException(
          'Se requiere autorización de usuario SUPERPV',
        );
      }
      const superPvAuthorizer =
        await this.findSuperPvAuthorizerByPassword(authPassword);
      if (!superPvAuthorizer) {
        throw new ForbiddenException('Autorización SUPERPV inválida');
      }
      authorizedBy = superPvAuthorizer;
      authMode = 'SUPERPV_PASSWORD';
    }

    row.PVTA = nextPvta;
    row.PVTAT = nextPvtat;
    row.UPDATED_AT = new Date();
    updated = await runner.manager.getRepository(PvTicketLogEntity).save(row);

    metadata = {
      idfol: row.IDFOL,
      art: row.ART,
      upc: row.UPC,
      ctd: qty,
      pvtaBefore: oldPvta,
      pvtaAfter: nextPvta,
      pvtatBefore: oldPvtat,
      pvtatAfter: nextPvtat,
      requestedBy: {
        idUsuario: Number(user.sub ?? 0) || null,
        username: requester?.username ?? user.username ?? null,
        roleId: Number(user.roleId ?? 0) || null,
        roleCode: requesterRoleCode || null,
      },
      authorization: {
        mode: authMode,
        authorizedBy: authorizedBy
          ? {
              idUsuario: authorizedBy.idUsuario,
              username: authorizedBy.username,
              roleCode: authorizedBy.roleCode,
            }
          : null,
      },
    };

    auditUserId =
      authorizedBy?.idUsuario ?? (Number(user.sub ?? 0) || null);

    await runner.commitTransaction();
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }

    await this.audit.log({
      IDUSUARIO: auditUserId,
      ACTION: 'PVTA_OVERRIDE',
      MODULO: 'punto-venta',
      ENTIDAD: 'PV_TICKET_LOG',
      ENTIDAD_ID: id,
      SUC: suc,
      METADATA_JSON: JSON.stringify(metadata!),
      IP: ip,
    });

    await this.promocionesService.clearPromoStateForLine(updated!.ID, user);
    return this.loadLine(updated.ID);
  }

  async authorizePrice(dto: AuthorizePvTicketLogPriceDto, user: JwtPayload) {
    await this.scope(user, 'canRead');
    const authPassword = (dto.AUTH_PASSWORD ?? '').trim();
    if (!authPassword) {
      throw new ForbiddenException(
        'Se requiere autorización de usuario SUPERPV',
      );
    }

    const superPvAuthorizer =
      await this.findSuperPvAuthorizerByPassword(authPassword);
    if (!superPvAuthorizer) {
      throw new ForbiddenException('Autorización SUPERPV inválida');
    }

    return {
      authorized: true,
      idUsuario: superPvAuthorizer.idUsuario,
      username: superPvAuthorizer.username,
      roleCode: superPvAuthorizer.roleCode,
    };
  }

  async remove(id: string, user: JwtPayload) {
    await this.scope(user, 'canDelete');
    const initialLine = await this.loadLine(id);
    const rawIdfol = this.normalizeText(initialLine.IDFOL);
    if (!rawIdfol) throw new ForbiddenException('Se requiere folio del ticket');
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const mutex = await acquirePsFolioMutex(queryRunner, rawIdfol);
      if (!mutex.exists || !mutex.idfolCurrent) throw new NotFoundException(`PV_CTR_FOL_ASVR ${rawIdfol} no existe`);
      const scope = await this.scope(user, 'canDelete');
      const rows = await queryRunner.query(
        `
        SELECT TOP 1
          ID, IDFOL,
          LTRIM(RTRIM(ISNULL(ORD, ''))) AS ORD,
          TRY_CONVERT(FLOAT, CTD) AS CTD,
          LTRIM(RTRIM(ISNULL(TICKET_REL, ''))) AS TICKET_REL
        FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)
        WHERE ID = @0
        `,
        [id],
      );
      const row = (rows?.[0] ?? null) as Record<string, unknown> | null;
      if (!row) {
        throw new NotFoundException(`PV_TICKET_LOG ${id} no existe`);
      }
      if (this.normalizeText(row.IDFOL) !== rawIdfol) throw new ConflictException('El renglón cambió de folio');

      await this.checkFolio(scope, mutex.idfolCurrent, true, queryRunner);
      const ordAssigned = this.normalizeOrd(row.ORD);
      if (ordAssigned) {
        throw new ForbiddenException(
          'No se puede eliminar artículo cuando tiene ORD asignada. Elimina primero la ORD del artículo relacionado.',
        );
      }

      if (this.isRelatedCounterMovementRow(row)) {
        throw new ForbiddenException(
          'El contramovimiento relacionado solo se elimina al eliminar la ORD del artículo relacionado.',
        );
      }

      await queryRunner.query(
        `
        IF OBJECT_ID('dbo.PROMO_TICKET_DESC_APLI', 'U') IS NOT NULL
        BEGIN
          DELETE FROM dbo.PROMO_TICKET_DESC_APLI
          WHERE ID = @0
        END
        `,
        [id],
      );

      await queryRunner.query(
        `
        DELETE FROM dbo.PV_TICKET_LOG
        WHERE ID = @0
        `,
        [id],
      );

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      if (err instanceof NotFoundException) {
        throw err;
      }
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar PV_TICKET_LOG ${id} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    } finally {
      await queryRunner.release();
    }

    return { deleted: true, ID: id };
  }

  private normalizeOrd(value: unknown) {
    return String(value ?? '').trim();
  }

  private isRelatedCounterMovementRow(
    row: PvTicketLogEntity | Record<string, unknown> | null | undefined,
  ) {
    const raw = (row ?? null) as Record<string, unknown> | null;
    const ctd = Number(raw?.CTD ?? raw?.ctd ?? null);
    const ticketRel = this.normalizeText(
      raw?.TICKET_REL ?? raw?.ticketRel ?? null,
    );
    return Number.isFinite(ctd) && ctd < 0 && ticketRel.length > 0;
  }

  private normalizeUpper(value: unknown) {
    return String(value ?? '')
      .trim()
      .toUpperCase();
  }

  private round2(value: number) {
    return Math.round(value * 100) / 100;
  }

  private shouldReapplyPromocionesAfterUpdate(
    previous: PvTicketLogEntity,
    current: PvTicketLogEntity,
  ) {
    const idfolChanged =
      this.normalizeText(previous.IDFOL) !== this.normalizeText(current.IDFOL);
    if (idfolChanged) return true;

    const artChanged =
      this.normalizeText(previous.ART) !== this.normalizeText(current.ART);
    if (artChanged) return true;

    const upcChanged =
      this.normalizeText(previous.UPC) !== this.normalizeText(current.UPC);
    if (upcChanged) return true;

    const prevQty = Number(previous.CTD ?? NaN);
    const nextQty = Number(current.CTD ?? NaN);
    return !this.isSameNumber(prevQty, nextQty);
  }

  private isSameNumber(a: number, b: number, epsilon = 0.0001) {
    if (!Number.isFinite(a) && !Number.isFinite(b)) return true;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    return Math.abs(a - b) <= epsilon;
  }

  private normalizeText(value: unknown) {
    return String(value ?? '').trim();
  }

  private async applyPromocionesForLine(
    line: PvTicketLogEntity,
    user: JwtPayload,
  ) {
    const idfol = String(line.IDFOL ?? '').trim();
    if (!idfol) return;
    await this.promocionesService.aplicarLinea(
      line.ID,
      { generarGratis: false },
      user,
    );
  }

  private async loadUserWithRole(idUsuario: number) {
    const rows = await this.dataSource.query(
      `
      SELECT TOP 1
        u.IDUSUARIO,
        u.USERNAME,
        u.SUC,
        r.CODIGO AS ROLE_CODE
      FROM dbo.USUARIO u
      LEFT JOIN dbo.ROL r ON r.IDROL = u.IDROL
      WHERE u.IDUSUARIO = @0
      `,
      [idUsuario],
    );

    const row = (rows?.[0] ?? null) as Record<string, unknown> | null;
    if (!row) return null;
    return {
      idUsuario: Number(row.IDUSUARIO ?? 0) || 0,
      username: String(row.USERNAME ?? '').trim(),
      suc: String(row.SUC ?? '').trim() || null,
      roleCode: String(row.ROLE_CODE ?? '').trim(),
    };
  }

  private async findSuperPvAuthorizerByPassword(password: string) {
    const rows = await this.dataSource.query(
      `
      SELECT
        u.IDUSUARIO,
        u.USERNAME,
        u.PASSWORD_HASH,
        u.SUC,
        r.CODIGO AS ROLE_CODE
      FROM dbo.USUARIO u
      INNER JOIN dbo.ROL r ON r.IDROL = u.IDROL
      WHERE u.ESTATUS = 'ACTIVO'
        AND r.ACTIVO = 1
        AND UPPER(r.CODIGO) = 'SUPERPV'
      `,
    );

    for (const raw of rows ?? []) {
      const row = raw as Record<string, unknown>;
      const hash = String(row.PASSWORD_HASH ?? '');
      if (!hash) continue;
      const valid = await bcrypt.compare(password, hash);
      if (!valid) continue;
      return {
        idUsuario: Number(row.IDUSUARIO ?? 0) || 0,
        username: String(row.USERNAME ?? '').trim(),
        suc: String(row.SUC ?? '').trim() || null,
        roleCode: String(row.ROLE_CODE ?? '').trim(),
      };
    }

    return null;
  }
}
