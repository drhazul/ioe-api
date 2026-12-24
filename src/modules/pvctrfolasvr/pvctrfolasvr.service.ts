import { PvDevolucionesService } from '../pv-devoluciones/pv-devoluciones.service';
import { randomUUID } from 'node:crypto';
import { PagosServiciosService } from '../pagos-servicios/pagos-servicios.service';
import { businessSqlDate } from '../../common/time/fecha-negocio';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { alcancePv } from './alcance-pv';
import { operadoresPv } from './operadores-pv';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, QueryRunner, Repository } from 'typeorm';
import { PvCtrFolAsvrEntity } from './pvctrfolasvr.entity';
import { CreatePvCtrFolAsvrDto } from './dto/create-pvctrfolasvr.dto';
import { UpdatePvCtrFolAsvrDto } from './dto/update-pvctrfolasvr.dto';
import { CreatePvCtrFolAsvrAutoDto } from './dto/create-pvctrfolasvr-auto.dto';
import { ListPvCtrFolAsvrQueryDto } from './dto/list-pvctrfolasvr-query.dto';
import { ListPvCtrFolAsvrReimpresionQueryDto } from './dto/list-pvctrfolasvr-reimpresion-query.dto';
import type { JwtPayload } from '../auth/jwt.strategy';
import {
  inferOrigenAut,
  normalizeAut,
  normalizeEstadoOperativo,
} from './pv-folio-homologation.util';
import { acquirePsFolioMutex } from './ps-folio-mutex';

type AutoCreateContext = {
  suc: string;
  opv: string;
  ter: string | null;
  cliente: number | null;
  requestId: string | null;
  idUsuario: number;
};

@Injectable()
export class PvCtrFolAsvrService {
  constructor(
    @InjectRepository(PvCtrFolAsvrEntity)
    private readonly repo: Repository<PvCtrFolAsvrEntity>,
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
    private readonly ps: PagosServiciosService,
    private readonly devoluciones: PvDevolucionesService,
  ) {}

  alcance(user: JwtPayload, action: 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete' = 'canRead') {
    return alcancePv(this.access, user, 'pvctrfolasvr', action, this.normalizeText(user?.username ?? ''));
  }

  async operadores(user: JwtPayload) {
    if (!(await this.alcance(user)).accesoTotal) throw new ForbiddenException('Se requiere acceso total');
    return operadoresPv(this.dataSource);
  }

  private assertBranch(scope: { accesoTotal: boolean; sucursales: string[] }, suc: string | null | undefined) {
    if (!scope.accesoTotal && !scope.sucursales.includes(this.normalizeUpper(suc ?? ''))) {
      throw new ForbiddenException('Sucursal no autorizada para cotizaciones');
    }
  }

  async findAll(query: ListPvCtrFolAsvrQueryDto, user: JwtPayload) {
    const scope = await this.alcance(user, 'canRead');
    const isAdmin = scope.accesoTotal;
    const actorSuc = scope.suc;
    const actorOpv = this.normalizeText(user?.username ?? '');

    const requestedSuc = this.normalizeText(query?.suc ?? '');
    const requestedOpv = this.normalizeText(query?.opv ?? '');
    const search = this.normalizeText(query?.search ?? '');
    const targetOpv = requestedOpv.length > 0 ? requestedOpv : actorOpv;

    const suc = requestedSuc || (isAdmin ? '' : actorSuc);
    const actorOpvUpper = this.normalizeUpper(actorOpv);
    const requestedOpvUpper = this.normalizeUpper(requestedOpv);
    const requestedOpvIsActor =
      requestedOpvUpper.length > 0 && requestedOpvUpper === actorOpvUpper;
    const runOwnScope = isAdmin || !requestedOpv || requestedOpvIsActor;
    const isCrossOpvQuery =
      !isAdmin && requestedOpv.length > 0 && !requestedOpvIsActor;

    if (
      !isAdmin &&
      requestedSuc &&
      !scope.sucursales.includes(this.normalizeUpper(requestedSuc))
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar otra sucursal',
      );
    }
    if (!isAdmin && suc.length == 0) {
      throw new BadRequestException(
        'No se pudo resolver sucursal para consultar cotizaciones',
      );
    }
    if (!isAdmin && actorOpv.length == 0) {
      throw new BadRequestException(
        'No se pudo resolver OPV para consultar cotizaciones',
      );
    }
    if (
      isCrossOpvQuery &&
      search.length === 0 &&
      !this.looksLikeOpvSearch(requestedOpv)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar cotizaciones de otro OPV',
      );
    }

    const queryRows = async (
      where: string[],
      params: unknown[],
    ): Promise<Record<string, unknown>[]> => {
      const rows = await this.dataSource.query(
        `
        SELECT
          a.*,
          c.RazonSocialReceptor AS RazonSocialReceptor
        FROM dbo.PV_CTR_FOL_ASVR a
        LEFT JOIN dbo.FACT_CLIENT_SHP c ON a.CLIEN = c.IDC
        WHERE ${where.join(' AND ')}
        ORDER BY a.FCN DESC, a.TRA DESC;
        `,
        params,
      );
      return (rows ?? []) as Record<string, unknown>[];
    };

    let ownRows: Record<string, unknown>[] = [];
    if (runOwnScope) {
      const ownParams: unknown[] = [];
      const ownWhere: string[] = [
        "a.AUT IN ('CA','VF','CP')",
        "a.ESTA IN ('PENDIENTE','EDITANDO','PAGADO')",
      ];

      if (suc.length > 0) {
        ownWhere.push(`a.SUC = @${ownParams.length}`);
        ownParams.push(suc);
      }

      if (targetOpv.length > 0) {
        ownWhere.push(
          `(a.OPV = @${ownParams.length} OR a.OPVM = @${ownParams.length})`,
        );
        ownParams.push(targetOpv);
      }

      if (search.length > 0) {
        const like = `%${search}%`;
        ownWhere.push(
          `(a.IDFOL LIKE @${ownParams.length} OR ISNULL(a.IDFOLINICIAL, '') LIKE @${ownParams.length} OR ISNULL(c.RazonSocialReceptor, '') LIKE @${ownParams.length} OR CAST(ISNULL(a.CLIEN, 0) AS NVARCHAR(50)) LIKE @${ownParams.length})`,
        );
        ownParams.push(like);
      }

      ownRows = await queryRows(ownWhere, ownParams);
    }

    const shouldQueryCrossScope =
      !isAdmin &&
      (search.length > 0 || (requestedOpv.length > 0 && !requestedOpvIsActor));
    let crossRows: Record<string, unknown>[] = [];

    if (shouldQueryCrossScope) {
      const crossParams: unknown[] = [];
      const crossWhere: string[] = ["a.AUT = 'CP'", "a.ESTA = 'PENDIENTE'"];

      if (suc.length > 0) {
        crossWhere.push(`a.SUC = @${crossParams.length}`);
        crossParams.push(suc);
      }

      crossWhere.push(
        `(ISNULL(LTRIM(RTRIM(a.OPV)), '') <> @${crossParams.length} AND ISNULL(LTRIM(RTRIM(a.OPVM)), '') <> @${crossParams.length})`,
      );
      crossParams.push(actorOpv);

      const crossSearchWhere = this.buildCrossScopeSearchWhere({
        requestedOpv,
        requestedOpvIsActor,
        search,
        params: crossParams,
      });
      if (crossSearchWhere.length > 0) {
        crossWhere.push(...crossSearchWhere);
      }

      crossRows = await queryRows(crossWhere, crossParams);
    }

    const dedup = new Map<string, Record<string, unknown>>();
    for (const row of [...ownRows, ...crossRows]) {
      const idfol = this.normalizeText(String(row.IDFOL ?? ''));
      if (!idfol) continue;
      if (!dedup.has(idfol)) dedup.set(idfol, row);
    }

    const items = Array.from(dedup.values());
    await Promise.all(
      items.map((row) => this.regularizeHistoricalFolioRow(row)),
    );
    return items;
  }

  async operadoresReimpresion(user: JwtPayload) {
    if ((await this.ps.readableBranches(user)) !== null) {
      throw new ForbiddenException('Selector de operadores reservado a acceso total');
    }
    const items = await this.dataSource.query(
      `SELECT u.USERNAME AS username, u.SUC AS suc, u.ESTATUS AS estatus,
              LTRIM(RTRIM(CONCAT(u.NOMBRE, ' ', u.APELLIDOS))) AS displayName,
              r.CODIGO AS rolCodigo, r.NOMBRE AS rolNombre
       FROM dbo.USUARIO u JOIN dbo.ROL r ON r.IDROL = u.IDROL
       CROSS APPLY (SELECT UPPER(CONCAT(r.CODIGO, ' ', r.NOMBRE)) AS etiqueta) rol
       WHERE NULLIF(LTRIM(RTRIM(u.SUC)), '') IS NOT NULL
         AND UPPER(LTRIM(RTRIM(ISNULL(u.ESTATUS,'')))) IN ('','ACTIVO','A','1','TRUE')
         AND (rol.etiqueta LIKE '%OPV%' OR rol.etiqueta LIKE '%SUPERVISOR%'
              OR rol.etiqueta LIKE '%SUPERPV%')`,
    );
    return { items };
  }

  async findForReimpresion(query: ListPvCtrFolAsvrReimpresionQueryDto, user: JwtPayload) {
    const branches = await this.ps.readableBranches(user);
    if (branches && query.suc?.trim() && !branches.has(query.suc.trim().toUpperCase())) {
      throw new ForbiddenException('Sucursal no autorizada para reimpresión');
    }
    const suc = this.normalizeText(query?.suc ?? '');
    const opv = this.normalizeText(query?.opv ?? '');
    const search = this.normalizeText(query?.search ?? '');
    const fcnm = this.normalizeText(query?.fcnm ?? '');
    const pageSize = Math.min(
      20,
      Math.max(1, Number(query?.pageSize ?? 20) || 20),
    );
    const pageRequested = Math.max(1, Number(query?.page ?? 1) || 1);

    const hasCriteria = fcnm.length > 0 || search.length > 0 || opv.length > 0;
    if (!hasCriteria) {
      return {
        data: [],
        total: 0,
        page: pageRequested,
        pageSize,
        totalPages: 0,
      };
    }

    const params: unknown[] = [];
    const where: string[] = ["a.ESTA = 'MB51PROCES'"];

    if (suc.length > 0) {
      where.push(`a.SUC = @${params.length}`);
      params.push(suc);
    }

    if (!suc && branches) {
      const slots = [...branches].map(branch => '@' + (params.push(branch) - 1));
      where.push(`a.SUC IN (${slots.join(',')})`);
    }

    if (opv.length > 0) {
      where.push(`(a.OPV = @${params.length} OR a.OPVM = @${params.length})`);
      params.push(opv);
    }

    if (fcnm.length > 0) {
      const normalizedDate = this.parseSqlDate(fcnm, 'fcnm');
      where.push(`CAST(a.FCNM AS DATE) = @${params.length}`);
      params.push(normalizedDate);
    }

    if (search.length > 0) {
      where.push(
        `(a.IDFOL LIKE @${params.length} OR ISNULL(a.IDFOLINICIAL, '') LIKE @${params.length} OR ISNULL(c.RazonSocialReceptor, '') LIKE @${params.length} OR CAST(ISNULL(a.CLIEN, 0) AS NVARCHAR(50)) LIKE @${params.length} OR ISNULL(a.OPV, '') LIKE @${params.length} OR ISNULL(a.OPVM, '') LIKE @${params.length})`,
      );
      params.push(`%${search}%`);
    }

    const totalRows = await this.dataSource.query(
      `
      SELECT COUNT(1) AS total
      FROM dbo.PV_CTR_FOL_ASVR a
      LEFT JOIN dbo.FACT_CLIENT_SHP c ON a.CLIEN = c.IDC
      WHERE ${where.join(' AND ')};
      `,
      params,
    );
    const total = this.toInt(totalRows?.[0]?.total ?? totalRows?.[0]?.TOTAL);
    const totalPages = total <= 0 ? 0 : Math.ceil(total / pageSize);
    const page =
      totalPages > 0 ? Math.min(pageRequested, totalPages) : pageRequested;
    if (total <= 0) {
      return {
        data: [],
        total: 0,
        page,
        pageSize,
        totalPages,
      };
    }

    const offset = (page - 1) * pageSize;
    const rows = await this.dataSource.query(
      `
      SELECT
        a.*,
        c.RazonSocialReceptor AS RazonSocialReceptor
      FROM dbo.PV_CTR_FOL_ASVR a
      LEFT JOIN dbo.FACT_CLIENT_SHP c ON a.CLIEN = c.IDC
      WHERE ${where.join(' AND ')}
      ORDER BY a.FCNM DESC
      OFFSET @${params.length} ROWS
      FETCH NEXT @${params.length + 1} ROWS ONLY;
      `,
      [...params, offset, pageSize],
    );

    return {
      data: (rows ?? []) as Record<string, unknown>[],
      total,
      page,
      pageSize,
      totalPages,
    };
  }

  private isPs(aut: unknown) {
    // Mismos tipos que sp_ps_folios_list, incluidos los históricos.
    return ['PS','PAD','PAP','PCR','PDC','PDG','AD','AP','CR','DC','DG'].includes(String(aut ?? '').trim().toUpperCase());
  }

  private isDevolucion(aut: unknown) {
    return ['DCA', 'DVF'].includes(normalizeAut(aut));
  }

  async findOneForRead(idfol: string, user: JwtPayload) {
    const rows = await this.dataSource.query(
      `
      SELECT TOP 1
        a.*,
        c.RazonSocialReceptor AS RazonSocialReceptor
      FROM dbo.PV_CTR_FOL_ASVR a
      LEFT JOIN dbo.FACT_CLIENT_SHP c ON a.CLIEN = c.IDC
      WHERE a.IDFOL = @0
         OR a.IDFOLINICIAL = @0
      ORDER BY CASE WHEN a.IDFOL = @0 THEN 0 ELSE 1 END, a.FCN DESC, a.FCNM DESC;
      `,
      [idfol],
    );
    const row = rows?.[0];
    if (!row) throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
    if (this.isPs(row.AUT)) await this.ps.checkSharedFolio(row, user, 'canRead');
    else if (this.isDevolucion(row.AUT)) await this.devoluciones.checkSharedFolio(user, row.SUC, 'canRead');
    else this.assertBranch(await this.alcance(user, 'canRead'), row.SUC);
    await this.regularizeHistoricalFolioRow(row as Record<string, unknown>);
    return row;
  }

  async findOne(idfol: string) {
    const resolvedIdfol = await this.resolveCurrentIdfol(idfol);
    const row = await this.repo.findOne({ where: { IDFOL: resolvedIdfol } });
    if (!row) throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
    return row;
  }

  async create(dto: CreatePvCtrFolAsvrDto, user: JwtPayload) {
    if (this.isDevolucion(dto.AUT)) throw new ForbiddenException('Use el flujo de devoluciones');
    if (this.isPs(dto.AUT)) {
      throw new ForbiddenException(
        'Los folios de Pago de Servicios deben crearse desde /ps/folios',
      );
    }
    await this.alcance(user, 'canCreate');
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const idfolInicial =
        String(dto.IDFOLINICIAL ?? dto.IDFOL ?? '').trim() || dto.IDFOL;
      const mutex = await acquirePsFolioMutex(runner, dto.IDFOL, true, idfolInicial);
      if (mutex.exists || mutex.idfolCurrent) {
        throw new ConflictException(`IDFOL ${dto.IDFOL} ya existe`);
      }

      const scope = await this.alcance(user, 'canCreate');
      const suc = this.normalizeUpper(dto.SUC ?? '') || scope.suc;
      this.assertBranch(scope, suc);
      const opv = await this.normalizeOpvToUsername(dto.OPV || scope.opv);
      const opvm = await this.normalizeOpvToUsername(dto.OPVM ?? null);
      if (!scope.accesoTotal && [opv, opvm].some(v => v && this.normalizeUpper(v) !== this.normalizeUpper(scope.opv))) {
        throw new ForbiddenException('No autorizado para crear con otro OPV');
      }
      const aut = normalizeAut(dto.AUT ?? 'CP');
      const esta = normalizeEstadoOperativo(dto.ESTA ?? 'PENDIENTE');
      const origenAut = inferOrigenAut({
        aut,
        origenAut: dto.ORIGEN_AUT,
        fallback: 'CA',
      });

      const repo = runner.manager.getRepository(PvCtrFolAsvrEntity);
      const entity = repo.create({
        IDFOL: dto.IDFOL,
        CLIEN: dto.CLIEN ?? null,
        DOC: dto.DOC ?? null,
        FCN: dto.FCN ? businessSqlDate(dto.FCN) : null,
        SUC: suc,
        TER: dto.TER ?? null,
        TRA: dto.TRA ?? null,
        OPV: opv,
        ESTA: esta,
        IMPT: dto.IMPT ?? null,
        FPGO: dto.FPGO ?? null,
        IMPP: dto.IMPP ?? null,
        AUT: aut,
        REQF: this.normalizeReqf(dto.REQF),
        FCNM: dto.FCNM ? businessSqlDate(dto.FCNM) : null,
        OPVM: opvm,
        MOD: dto.MOD ?? null,
        IDFOLORIG: dto.IDFOLORIG ?? null,
        IDFOLINICIAL: idfolInicial,
        ORIGEN_AUT: origenAut,
      });
      const saved = await repo.save(entity);
      await runner.commitTransaction();
      return saved;
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  async createAuto(dto: CreatePvCtrFolAsvrAutoDto, user: JwtPayload) {
    const context = await this.resolveAutoCreateContext(dto, user);
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      await runner.startTransaction();
      const row = await this.createOrReplayAutoQuote(runner, context);
      await runner.commitTransaction();
      return row;
    } catch (err: any) {
      await this.rollbackAutoCreate(runner);
      if (err instanceof ConflictException) throw err;
      const reference = randomUUID();
      const sqlNumber = Number(err?.number ?? err?.originalError?.info?.number);
      Logger.error(`Creación de cotización falló; referencia=${reference}; código SQL=${Number.isFinite(sqlNumber) ? sqlNumber : 'desconocido'}`, 'PvCtrFolAsvrService');
      throw new InternalServerErrorException(`No se pudo crear la cotización. Referencia: ${reference}`);
    } finally {
      await runner.release();
    }
  }

  private async resolveAutoCreateContext(
    dto: CreatePvCtrFolAsvrAutoDto,
    user: JwtPayload,
  ): Promise<AutoCreateContext> {
    const identity = await this.resolveAutoCreateIdentity(dto, user);
    const requestId = this.normalizeText(dto.REQUEST_ID ?? '').toLowerCase() || null;
    if (requestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
      throw new BadRequestException('Identificador de solicitud inválido');
    }
    return {
      ...identity,
      ter: this.normalizeText(dto.TER ?? '') || null,
      cliente: dto.CLIEN ?? null,
      requestId,
      idUsuario: user.sub,
    };
  }

  private async resolveAutoCreateIdentity(
    dto: CreatePvCtrFolAsvrAutoDto,
    user: JwtPayload,
  ): Promise<Pick<AutoCreateContext, 'suc' | 'opv'>> {
    const scope = await this.alcance(user, 'canCreate');
    const isAdmin = scope.accesoTotal;
    const actorOpv = await this.resolveActorOpv(user);
    const requestedSuc = this.normalizeText(dto?.SUC ?? '');
    const requestedOpv = await this.resolveRequestedOpv(dto);
    this.assertAutoCreateAccess(scope, isAdmin, actorOpv, requestedSuc, requestedOpv);
    const suc = requestedSuc || scope.suc;
    const opv = requestedOpv || actorOpv;
    if (!suc) throw new ForbiddenException('Usuario sin sucursal');
    if (!opv) throw new BadRequestException('OPV requerida');
    return { suc, opv };
  }

  private async resolveActorOpv(user: JwtPayload): Promise<string> {
    const username = this.normalizeText(user?.username ?? '');
    const actor = username || this.normalizeText(String(user?.sub ?? ''));
    return (await this.normalizeOpvToUsername(actor)) ?? '';
  }

  private async resolveRequestedOpv(dto: CreatePvCtrFolAsvrAutoDto): Promise<string> {
    return (await this.normalizeOpvToUsername(dto?.OPV ?? '')) ?? '';
  }

  private assertAutoCreateAccess(
    scope: Awaited<ReturnType<PvCtrFolAsvrService['alcance']>>,
    isAdmin: boolean,
    actorOpv: string,
    requestedSuc: string,
    requestedOpv: string,
  ): void {
    this.assertActorCanCreate(scope, isAdmin, actorOpv);
    this.assertRequestedAutoCreateAccess(scope, isAdmin, actorOpv, requestedSuc, requestedOpv);
  }

  private assertActorCanCreate(
    scope: Awaited<ReturnType<PvCtrFolAsvrService['alcance']>>,
    isAdmin: boolean,
    actorOpv: string,
  ): void {
    if (!isAdmin && !scope.suc) throw new ForbiddenException('Usuario sin sucursal');
    if (!isAdmin && !actorOpv) throw new BadRequestException('OPV requerida');
  }

  private assertRequestedAutoCreateAccess(
    scope: Awaited<ReturnType<PvCtrFolAsvrService['alcance']>>,
    isAdmin: boolean,
    actorOpv: string,
    requestedSuc: string,
    requestedOpv: string,
  ): void {
    if (!isAdmin && requestedSuc && !scope.sucursales.includes(this.normalizeUpper(requestedSuc))) {
      throw new ForbiddenException('No autorizado para crear cotizaciones en otra sucursal');
    }
    if (!isAdmin && requestedOpv && this.normalizeUpper(requestedOpv) !== this.normalizeUpper(actorOpv)) {
      throw new ForbiddenException('No autorizado para crear cotizaciones con otro OPV');
    }
  }

  private async createOrReplayAutoQuote(
    runner: QueryRunner,
    context: AutoCreateContext,
  ): Promise<Record<string, unknown>> {
    const previous = await this.findIdempotentAutoQuote(runner, context);
    return previous ?? this.createAutoQuote(runner, context);
  }

  private async findIdempotentAutoQuote(
    runner: QueryRunner,
    context: AutoCreateContext,
  ): Promise<Record<string, unknown> | null> {
    const requestId = context.requestId;
    if (!requestId) return null;
    await this.acquireAutoCreateLock(runner, requestId);
    const saved = await this.readAutoCreateRequest(runner, requestId);
    if (!saved) return null;
    this.assertAutoCreateRequestMatches(saved, context);
    return this.readIdempotentAutoQuote(runner, saved.IDFOL);
  }

  private async acquireAutoCreateLock(runner: QueryRunner, requestId: string): Promise<void> {
    const lock = await runner.query(
      `DECLARE @result int;
       EXEC @result = sys.sp_getapplock @Resource = @0, @LockMode = 'Exclusive',
         @LockOwner = 'Transaction', @LockTimeout = 10000;
       SELECT @result AS LOCK_RESULT;`,
      [`PV:COT:CREATE:${requestId}`],
    );
    if (Number(lock?.[0]?.LOCK_RESULT) < 0 || lock?.[0]?.LOCK_RESULT == null) {
      throw new ConflictException('No se pudo asegurar la solicitud; intente nuevamente');
    }
  }

  private async readAutoCreateRequest(
    runner: QueryRunner,
    requestId: string,
  ): Promise<Record<string, unknown> | null> {
    const rows = await runner.query(
      `SELECT IDUSUARIO, SUC, OPV, CLIEN, IDFOL
       FROM dbo.PV_COT_CREACION_IDEMPOTENTE WITH (UPDLOCK, HOLDLOCK)
       WHERE REQUEST_ID = @0`,
      [requestId],
    );
    return rows[0] ?? null;
  }

  private assertAutoCreateRequestMatches(
    saved: Record<string, unknown>,
    context: AutoCreateContext,
  ): void {
    const sameRequest = Number(saved.IDUSUARIO) === context.idUsuario &&
      this.normalizeUpper(String(saved.SUC ?? '')) === this.normalizeUpper(context.suc) &&
      this.normalizeUpper(String(saved.OPV ?? '')) === this.normalizeUpper(context.opv) &&
      (saved.CLIEN == null ? null : Number(saved.CLIEN)) === context.cliente;
    if (!sameRequest) {
      throw new ConflictException('La solicitud ya corresponde a otra cotización');
    }
  }

  private async readIdempotentAutoQuote(
    runner: QueryRunner,
    idfol: unknown,
  ): Promise<Record<string, unknown>> {
    const rows = await runner.query(
      `SELECT TOP 1 * FROM ${this.repo.metadata.tablePath} WHERE IDFOL = @0`,
      [idfol],
    );
    if (!rows?.length) {
      throw new ConflictException('El folio de la solicitud ya no existe; consulte soporte');
    }
    await this.regularizeHistoricalFolioRow(rows[0] as Record<string, unknown>);
    return rows[0] as Record<string, unknown>;
  }

  private async createAutoQuote(
    runner: QueryRunner,
    context: AutoCreateContext,
  ): Promise<Record<string, unknown>> {
    const idfol = await this.createAutoFolio(runner, context);
    const row = await this.readCreatedAutoQuote(runner, idfol);
    this.assertAutoQuoteClient(row, context.cliente);
    await this.saveAutoCreateRequest(runner, context, idfol);
    await this.regularizeHistoricalFolioRow(row);
    return row;
  }

  private async createAutoFolio(
    runner: QueryRunner,
    context: AutoCreateContext,
  ): Promise<string> {
    const result = await runner.query(
      `
      DECLARE @IDFOL_OUT NVARCHAR(255);
      DECLARE @TRA_OUT INT;
      EXEC dbo.sp_pvctrfolasvr_create
        @SUC=@0,
        @OPV=@1,
        @TER=@2,
        @IDFOL_OUT=@IDFOL_OUT OUTPUT,
        @TRA_OUT=@TRA_OUT OUTPUT;
      IF @3 IS NOT NULL
        UPDATE dbo.PV_CTR_FOL_ASVR SET CLIEN = @3 WHERE IDFOL = @IDFOL_OUT;
      SELECT @IDFOL_OUT AS IDFOL, @TRA_OUT AS TRA;
      `,
      [context.suc, context.opv, context.ter, context.cliente],
    );
    return this.extractCreatedAutoFolioId(result);
  }

  private extractCreatedAutoFolioId(result: any[]): string {
    const idfol = this.readAutoFolioId(result?.[0]);
    if (!idfol || !String(idfol).trim()) throw new Error('Procedimiento no devolvió folio');
    return String(idfol);
  }

  private readAutoFolioId(row: any): unknown {
    return row?.IDFOL ?? row?.Idfol ?? row?.idfol ?? this.readAutoFolioIdCaseInsensitive(row);
  }

  private readAutoFolioIdCaseInsensitive(row: any): unknown {
    if (!row || typeof row !== 'object') return null;
    const key = Object.keys(row).find((name) => name.toLowerCase() === 'idfol');
    return key ? row[key] : null;
  }

  private async readCreatedAutoQuote(
    runner: QueryRunner,
    idfol: string,
  ): Promise<Record<string, unknown>> {
    const rows = await runner.query(
      `SELECT TOP 1 * FROM ${this.repo.metadata.tablePath} WHERE IDFOL = @0`, [idfol],
    );
    if (!rows?.length) throw new Error('Procedimiento no devolvió fila');
    return rows[0] as Record<string, unknown>;
  }

  private assertAutoQuoteClient(row: Record<string, unknown>, cliente: number | null): void {
    if (cliente != null && Number(row.CLIEN) !== cliente) {
      throw new Error('El cliente del folio no coincide con la solicitud');
    }
  }

  private async saveAutoCreateRequest(
    runner: QueryRunner,
    context: AutoCreateContext,
    idfol: string,
  ): Promise<void> {
    if (!context.requestId) return;
    await runner.query(
      `INSERT INTO dbo.PV_COT_CREACION_IDEMPOTENTE
       (REQUEST_ID, IDUSUARIO, SUC, OPV, CLIEN, IDFOL)
       VALUES (@0, @1, @2, @3, @4, @5)`,
      [context.requestId, context.idUsuario, context.suc, context.opv, context.cliente, idfol],
    );
  }

  private async rollbackAutoCreate(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive) return;
    try {
      await runner.rollbackTransaction();
    } catch (rollbackError: any) {
      const message = String(rollbackError?.message ?? '').toLowerCase();
      if (rollbackError?.code !== 'EABORT' && !message.includes('transaction has been aborted')) {
        throw rollbackError;
      }
    }
  }

  async update(idfol: string, dto: UpdatePvCtrFolAsvrDto, user: JwtPayload) {
    const initial = await this.findOne(idfol);
    if (this.isDevolucion(initial.AUT)) {
      await this.devoluciones.checkSharedFolio(user, initial.SUC, 'canUpdate');
    } else if (this.isPs(initial.AUT)) {
      await this.ps.checkSharedFolio(initial, user, 'canUpdate');
    } else {
      this.assertBranch(await this.alcance(user, 'canUpdate'), initial.SUC);
    }
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const nextIdfolInicial = dto.IDFOLINICIAL === undefined
        ? null
        : String(dto.IDFOLINICIAL ?? '').trim() || initial.IDFOL;
      const mutex = await acquirePsFolioMutex(runner, idfol, false, nextIdfolInicial);
      if (!mutex.exists || !mutex.idfolCurrent) throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
      if (this.normalizeText(mutex.idfolCurrent) !== this.normalizeText(initial.IDFOL)) {
        throw new ConflictException('El folio cambió; vuelva a cargarlo e intente de nuevo');
      }
      const rows = await runner.query(
        `SELECT TOP 1 * FROM dbo.PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK) WHERE IDFOL = @0`,
        [mutex.idfolCurrent],
      );
      const row = (rows?.[0] ?? null) as PvCtrFolAsvrEntity | null;
      if (!row) throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
      if (this.normalizeText(row.IDFOL) !== this.normalizeText(mutex.idfolCurrent)) {
        throw new ConflictException('El folio cambió; vuelva a cargarlo e intente de nuevo');
      }
    if (this.isDevolucion(row.AUT)) {
      await this.devoluciones.checkSharedFolio(user, row.SUC, 'canUpdate');
      const next = this.normalizeUpper(dto.ESTA ?? '');
      const current = this.normalizeUpper(row.ESTA ?? '');
      const allowed = (next === 'ANULADO' && current === 'PENDIENTE') ||
        (next === 'MB51PROCES' && ['PAGADO', 'TRANSMITIR', 'MB51PROCES'].includes(current));
      if (!row.AUT || !row.SUC || !row.ESTA || !allowed ||
          Object.entries(dto).some(([key, value]) => key !== 'ESTA' && value !== undefined)) {
        throw new ForbiddenException('Cambio no permitido en devolución');
      }
      const result = await runner.manager.getRepository(PvCtrFolAsvrEntity).update(
        { IDFOL: row.IDFOL, ESTA: row.ESTA, AUT: row.AUT, SUC: row.SUC },
        { ESTA: next },
      );
      if (result.affected !== 1) throw new ConflictException('La devolución cambió');
      await runner.commitTransaction();
      return { ...row, ESTA: next };
    }
    if (this.isDevolucion(dto.AUT)) throw new ForbiddenException('Use el flujo de devoluciones');
    if (this.isPs(row.AUT)) {
      await this.ps.checkSharedFolio(row, user, 'canUpdate');
      const next = String(dto.ESTA ?? '').trim().toUpperCase();
      const current = String(row.ESTA ?? '').trim().toUpperCase();
      const allowed = (next === 'ANULADO' && current === 'PENDIENTE') ||
        (next === 'CERRADO_PS' && ['PAGADO','CERRADO_PS','TRANSMITIR'].includes(current));
      if (!row.AUT || !row.SUC || !allowed || Object.entries(dto).some(([key,value]) => key !== 'ESTA' && value !== undefined)) {
        throw new ForbiddenException('Cambio no permitido en folio PS');
      }
      const result = await runner.manager.getRepository(PvCtrFolAsvrEntity).update(
        { IDFOL: row.IDFOL, ESTA: current, AUT: row.AUT, SUC: row.SUC },
        { ESTA: next },
      );
      if (result.affected !== 1) throw new ConflictException('El folio PS cambió');
      await runner.commitTransaction();
      return { ...row, ESTA: next };
    }
    if (this.isPs(dto.AUT) || String(dto.ESTA ?? '').trim().toUpperCase() === 'CERRADO_PS') {
      throw new ForbiddenException('No se puede convertir un folio en PS');
    }

    const scope = await this.alcance(user, 'canUpdate');
    this.assertBranch(scope, row.SUC);
    if (dto.SUC !== undefined) this.assertBranch(scope, dto.SUC);
    const partial: Partial<PvCtrFolAsvrEntity> = {};
    if (dto.CLIEN !== undefined) partial.CLIEN = dto.CLIEN ?? null;
    if (dto.DOC !== undefined) partial.DOC = dto.DOC ?? null;
    if (dto.FCN !== undefined)
      partial.FCN = dto.FCN ? businessSqlDate(dto.FCN) : null;
    if (dto.SUC !== undefined) partial.SUC = dto.SUC ?? null;
    if (dto.TER !== undefined) partial.TER = dto.TER ?? null;
    if (dto.TRA !== undefined) partial.TRA = dto.TRA ?? null;
    if (dto.OPV !== undefined)
      partial.OPV = await this.normalizeOpvToUsername(dto.OPV ?? null);
    if (dto.ESTA !== undefined)
      partial.ESTA = normalizeEstadoOperativo(dto.ESTA ?? 'PENDIENTE');
    if (dto.IMPT !== undefined) partial.IMPT = dto.IMPT ?? null;
    if (dto.FPGO !== undefined) partial.FPGO = dto.FPGO ?? null;
    if (dto.IMPP !== undefined) partial.IMPP = dto.IMPP ?? null;
    if (dto.AUT !== undefined) partial.AUT = normalizeAut(dto.AUT);
    if (dto.REQF !== undefined) partial.REQF = this.normalizeReqf(dto.REQF);
    if (dto.FCNM !== undefined)
      partial.FCNM = dto.FCNM ? businessSqlDate(dto.FCNM) : null;
    if (dto.OPVM !== undefined)
      partial.OPVM = await this.normalizeOpvToUsername(dto.OPVM ?? null);
    if (dto.MOD !== undefined) partial.MOD = dto.MOD ?? null;
    if (dto.IDFOLORIG !== undefined) partial.IDFOLORIG = dto.IDFOLORIG ?? null;
    if (dto.IDFOLINICIAL !== undefined)
      partial.IDFOLINICIAL = String(dto.IDFOLINICIAL ?? '').trim() || row.IDFOL;
    if (dto.ORIGEN_AUT !== undefined)
      partial.ORIGEN_AUT = inferOrigenAut({
        aut: dto.AUT ?? row.AUT,
        origenAut: dto.ORIGEN_AUT,
        fallback: inferOrigenAut({ aut: row.AUT, origenAut: row.ORIGEN_AUT }),
      });

    const repo = runner.manager.getRepository(PvCtrFolAsvrEntity);
    const merged = repo.merge(row, partial);
    merged.IDFOLINICIAL =
      String(merged.IDFOLINICIAL ?? '').trim() || merged.IDFOL;
    merged.ORIGEN_AUT = inferOrigenAut({
      aut: merged.AUT,
      origenAut: merged.ORIGEN_AUT,
      fallback: 'CA',
    });

    const saved = await repo.save(merged);
    await runner.commitTransaction();
    return saved;
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  async remove(idfol: string, user: JwtPayload) {
    const initial = await this.findOne(idfol);
    if (this.isPs(initial.AUT)) await this.ps.checkSharedFolio(initial, user, 'canDelete');
    else if (this.isDevolucion(initial.AUT)) await this.devoluciones.checkSharedFolio(user, initial.SUC, 'canDelete');
    else this.assertBranch(await this.alcance(user, 'canDelete'), initial.SUC);
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const mutex = await acquirePsFolioMutex(runner, idfol);
      if (!mutex.exists || !mutex.idfolCurrent) throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
      const rows = await runner.query(
        `SELECT TOP 1 * FROM dbo.PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK) WHERE IDFOL = @0`,
        [mutex.idfolCurrent],
      );
      const row = (rows?.[0] ?? null) as PvCtrFolAsvrEntity | null;
      if (!row) throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
      if (this.isPs(row.AUT)) await this.ps.checkSharedFolio(row, user, 'canDelete');
      else if (this.isDevolucion(row.AUT)) await this.devoluciones.checkSharedFolio(user, row.SUC, 'canDelete');
      else this.assertBranch(await this.alcance(user, 'canDelete'), row.SUC);
      await runner.manager.getRepository(PvCtrFolAsvrEntity).remove(row);
      await runner.commitTransaction();
    } catch (err) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          `No se puede eliminar PV_CTR_FOL_ASVR ${idfol} porque está referenciado por otros registros.`,
        );
      }
      throw err;
    } finally {
      await runner.release();
    }
    return { deleted: true, IDFOL: idfol };
  }

  private normalizeText(value: string) {
    return String(value ?? '').trim();
  }

  private normalizeReqf(value: number | null | undefined): number | null {
    if (value == null) return null;
    return Number(value) === 1 ? 1 : 0;
  }

  private normalizeUpper(value: string) {
    return this.normalizeText(value).toUpperCase();
  }

  private async normalizeOpvToUsername(
    value: string | null | undefined,
  ): Promise<string | null> {
    const input = this.normalizeText(value ?? '');
    if (!input) return null;
    const inputUpper = this.normalizeUpper(input);

    const rows = await this.dataSource.query(
      `
      SELECT TOP 1
        LTRIM(RTRIM(ISNULL(u.USERNAME, ''))) AS USERNAME
      FROM dbo.USUARIO u
      WHERE
        UPPER(LTRIM(RTRIM(ISNULL(u.USERNAME, '')))) = @1
        OR LTRIM(RTRIM(CONVERT(NVARCHAR(255), u.IDUSUARIO))) = @0
      ORDER BY
        CASE
          WHEN UPPER(LTRIM(RTRIM(ISNULL(u.USERNAME, '')))) = @1 THEN 0
          ELSE 1
        END,
        u.IDUSUARIO ASC
      `,
      [input, inputUpper],
    );

    const username = this.normalizeText(String(rows?.[0]?.USERNAME ?? ''));
    return username || input;
  }

  private parseSqlDate(value: string, fieldName: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(`${fieldName} invalido`);
    }
    const [yy, mm, dd] = value.split('-').map((part) => Number(part));
    const parsed = new Date(yy, mm - 1, dd);
    if (
      parsed.getFullYear() !== yy ||
      parsed.getMonth() !== mm - 1 ||
      parsed.getDate() !== dd
    ) {
      throw new BadRequestException(`${fieldName} invalido`);
    }
    return `${yy.toString().padStart(4, '0')}-${mm.toString().padStart(2, '0')}-${dd.toString().padStart(2, '0')}`;
  }

  private toInt(value: unknown) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return Math.trunc(value);
    }
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private buildCrossScopeSearchWhere(input: {
    requestedOpv: string;
    requestedOpvIsActor: boolean;
    search: string;
    params: unknown[];
  }): string[] {
    const where: string[] = [];
    const crossByRequestedOpv =
      input.requestedOpv && !input.requestedOpvIsActor
        ? this.normalizeText(input.requestedOpv)
        : '';
    if (crossByRequestedOpv) {
      where.push(
        `(a.OPV = @${input.params.length} OR a.OPVM = @${input.params.length})`,
      );
      input.params.push(crossByRequestedOpv);
    }

    const search = this.normalizeText(input.search);
    if (!search) return where;

    if (this.looksLikeOpvSearch(search) && !crossByRequestedOpv) {
      where.push(
        `(a.OPV = @${input.params.length} OR a.OPVM = @${input.params.length})`,
      );
      input.params.push(search);
      return where;
    }

    if (this.looksLikeIdFolSearch(search)) {
      where.push(
        `(a.IDFOL = @${input.params.length} OR ISNULL(a.IDFOLINICIAL, '') = @${input.params.length})`,
      );
      input.params.push(search);
      return where;
    }

    if (this.looksLikeClientSearch(search)) {
      where.push(
        `(CAST(TRY_CONVERT(BIGINT, a.CLIEN) AS NVARCHAR(50)) = @${input.params.length} OR CAST(ISNULL(a.CLIEN, 0) AS NVARCHAR(50)) = @${input.params.length})`,
      );
      input.params.push(search);
      return where;
    }

    const like = `%${search}%`;
    where.push(
      `(a.IDFOL LIKE @${input.params.length} OR ISNULL(a.IDFOLINICIAL, '') LIKE @${input.params.length} OR ISNULL(c.RazonSocialReceptor, '') LIKE @${input.params.length} OR CAST(ISNULL(a.CLIEN, 0) AS NVARCHAR(50)) LIKE @${input.params.length})`,
    );
    input.params.push(like);
    return where;
  }

  private looksLikeIdFolSearch(value: string) {
    const text = this.normalizeText(value);
    if (text.length < 6 || text.includes(' ')) return false;
    const hasValidChars = /^[A-Za-z0-9_-]+$/.test(text);
    const hasDigit = /\d/.test(text);
    return hasValidChars && hasDigit;
  }

  private looksLikeClientSearch(value: string) {
    const text = this.normalizeText(value);
    return /^\d+$/.test(text) && text.length !== 4;
  }

  private looksLikeOpvSearch(value: string) {
    const text = this.normalizeText(value);
    return /^\d{4}$/.test(text);
  }

  private async resolveCurrentIdfol(idfol: string) {
    const rows = await this.dataSource.query(
      `
      SELECT TOP 1 IDFOL
      FROM dbo.PV_CTR_FOL_ASVR
      WHERE IDFOL = @0
         OR IDFOLINICIAL = @0
      ORDER BY CASE WHEN IDFOL = @0 THEN 0 ELSE 1 END, FCN DESC, FCNM DESC;
      `,
      [idfol],
    );
    const resolved = this.normalizeText(String(rows?.[0]?.IDFOL ?? ''));
    if (!resolved) {
      throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
    }
    return resolved;
  }

  private async regularizeHistoricalFolioRow(
    row: Record<string, unknown>,
    persist = false,
    user?: JwtPayload,
  ) {
    const idfol = this.normalizeText(String(row?.IDFOL ?? ''));
    if (!idfol) return;

    if (persist) {
      const runner = this.dataSource.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      try {
        const mutex = await acquirePsFolioMutex(runner, idfol);
        if (!mutex.exists || !mutex.idfolCurrent) {
          throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
        }
        const rows = await runner.query(
          `SELECT TOP 1 * FROM dbo.PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK) WHERE IDFOL = @0`,
          [mutex.idfolCurrent],
        );
        const current = rows?.[0] as Record<string, unknown> | undefined;
        if (!current) throw new NotFoundException(`PV_CTR_FOL_ASVR ${idfol} no existe`);
        if (!user) throw new ForbiddenException('Se requiere usuario para regularizar folio');
        this.assertBranch(await this.alcance(user, 'canCreate'), String(current.SUC ?? ''));

        const currentInicial = this.normalizeText(String(current.IDFOLINICIAL ?? ''));
        const currentAut = normalizeAut(current.AUT ?? '');
        const currentEsta = this.normalizeUpper(String(current.ESTA ?? ''));
        const currentOrigen = this.normalizeUpper(String(current.ORIGEN_AUT ?? ''));
        const nextInicial = currentInicial || mutex.idfolInitial || mutex.idfolCurrent;
        const nextEsta = normalizeEstadoOperativo(currentEsta || 'PENDIENTE');
        const nextOrigen = inferOrigenAut({ aut: currentAut, origenAut: currentOrigen, fallback: 'CA' });
        if (currentInicial !== nextInicial || currentEsta !== nextEsta || currentOrigen !== nextOrigen) {
          await runner.query(
            `UPDATE dbo.PV_CTR_FOL_ASVR
             SET IDFOLINICIAL = @1, ORIGEN_AUT = @2, ESTA = @3
             WHERE IDFOL = @0`,
            [mutex.idfolCurrent, nextInicial, nextOrigen, nextEsta],
          );
        }
        Object.assign(row, current, {
          IDFOLINICIAL: nextInicial,
          ORIGEN_AUT: nextOrigen,
          ESTA: nextEsta,
        });
        await runner.commitTransaction();
      } catch (error) {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        throw error;
      } finally {
        await runner.release();
      }
      return;
    }

    const currentInicial = this.normalizeText(String(row?.IDFOLINICIAL ?? ''));
    const currentAut = normalizeAut(row?.AUT ?? '');
    const currentEsta = this.normalizeUpper(String(row?.ESTA ?? ''));
    const currentOrigen = this.normalizeUpper(String(row?.ORIGEN_AUT ?? ''));

    const nextInicial = currentInicial || idfol;
    const nextEsta = normalizeEstadoOperativo(currentEsta || 'PENDIENTE');
    const nextOrigen = inferOrigenAut({
      aut: currentAut,
      origenAut: currentOrigen,
      fallback: 'CA',
    });

    row.IDFOLINICIAL = nextInicial;
    row.ORIGEN_AUT = nextOrigen;
    row.ESTA = nextEsta;
  }
}
