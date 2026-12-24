import { operadoresPv } from '../pvctrfolasvr/operadores-pv';
import { AccessService } from '../access/access.service';
import { parseIdentityNumber } from '../../common/security/admin-identity';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { creditosControlSqlHabilitado } from '../../common/guards/creditos-business.guard';
import { mapSqlServerError } from '../../common/sql-server-error';
import { DataSource, QueryFailedError } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { prepararRifaLiquidaciones } from '../promociones/rifa-creditos';
import { isRifaAllowedTarget } from '../../config/rifa-development-target';
import { obtenerCuponesEmitidos, type CuponEmitido } from '../promociones/rifa-cupones';
import { AddPsFormaPagoDto } from './dto/add-ps-forma-pago.dto';
import { AddPsTicketServiceDto } from './dto/add-ps-ticket-service.dto';
import { CreatePsFolioDto } from './dto/create-ps-folio.dto';
import { DeletePsTicketLineDto } from './dto/delete-ps-ticket-line.dto';
import { ListPsFoliosQueryDto } from './dto/list-ps-folios-query.dto';
import { SetPsTicketReferenceFolioDto } from './dto/set-ps-ticket-reference-folio.dto';
import { SetPsTicketReferenceGastoDto } from './dto/set-ps-ticket-reference-gasto.dto';
import { UpdatePsFolioClienteDto } from './dto/update-ps-folio-cliente.dto';
import { UpdatePsTicketPvtaDto } from './dto/update-ps-ticket-pvta.dto';
import { FinalizePsPagoDto } from './dto/finalize-ps-pago.dto';
import {
  inferOrigenAut,
  normalizeAut,
  normalizeEstadoOperativo,
} from '../pvctrfolasvr/pv-folio-homologation.util';
import { acquirePsFolioMutex } from '../pvctrfolasvr/ps-folio-mutex';

type FolioRow = {
  IDFOL: string;
  SUC: string | null;
  ESTA: string | null;
  OPV: string | null;
  CLIEN: number | null;
  AUT: string | null;
  ORIGEN_AUT: string | null;
  IDFOLINICIAL: string | null;
};

@Injectable()
export class PagosServiciosService {
  private readonly logger = new Logger(PagosServiciosService.name);
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly access: AccessService,
  ) {}

  async operadoresAlta(user: JwtPayload) {
    if ((await this.branches(user)) !== null) {
      throw new ForbiddenException('Solo acceso total puede crear para otro OPV');
    }
    return operadoresPv(this.dataSource);
  }

  async branchOptions(user: JwtPayload) {
    const branches = await this.branches(user);
    const own = this.normalizeUpper(user.suc);
    return {
      accesoTotal: branches === null,
      sucursales: branches ? [...branches] : [],
      suc: !branches || branches.has(own) ? own : [...branches][0],
      opv: this.normalize(user.username),
    };
  }

  async listFolios(query: ListPsFoliosQueryDto, user: JwtPayload) {
    try {
      const branches = await this.branches(user);
      const actorOpv = this.normalize(user?.username ?? '');
      const requestedSuc = this.normalize(query.suc ?? '');
      const requestedOpv = this.normalize(query.opv ?? '');
      const esta = this.normalize(query.esta ?? 'ALL').toUpperCase() || 'ALL';
      const estadosPanelPermitidos = new Set([
        'PENDIENTE',
        'EDITANDO',
        'PAGADO',
      ]);
      if (esta === 'CERRADO_PS') {
        estadosPanelPermitidos.add('CERRADO_PS');
      }
      const search = this.normalize(query.search ?? '');

      if (requestedSuc) this.checkBranch(branches, requestedSuc);

      if (actorOpv.length === 0) {
        throw new BadRequestException(
          'Usuario sin OPV para consultar panel PS',
        );
      }
      if (
        requestedOpv &&
        this.normalizeUpper(requestedOpv) !== this.normalizeUpper(actorOpv)
      ) {
        throw new ForbiddenException(
          'No autorizado para consultar folios PS de otro OPV',
        );
      }

      const suc = requestedSuc || (branches
        ? branches.has(this.normalizeUpper(user.suc)) ? this.normalizeUpper(user.suc) : [...branches][0]
        : null);
      const opvNorm = this.normalizeUpper(actorOpv);

      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_folios_list @SUC=@0, @ESTA=@1, @SEARCH=@2',
        [suc, esta, search || null],
      );

      const items = Array.isArray(rows)
        ? rows.filter((row) => {
            const rowObj = row as Record<string, unknown>;
            const rowOpv = this.normalizeUpper(rowObj?.OPV ?? '');
            const rowOpvm = this.normalizeUpper(rowObj?.OPVM ?? '');
            const rowEsta = this.normalizeUpper(rowObj?.ESTA ?? '');
            if (!estadosPanelPermitidos.has(rowEsta)) {
              return false;
            }
            if (
              esta !== 'ALL' &&
              esta !== 'TODOS' &&
              esta !== '*' &&
              rowEsta !== esta
            ) {
              return false;
            }
            return rowOpv === opvNorm || rowOpvm === opvNorm;
          })
        : [];

      return {
        ok: true,
        items,
      };
    } catch (error) {
      throw this.mapError(
        error,
        'No se pudo consultar panel de Pago de Servicios',
      );
    }
  }

  async createFolio(
    dto: CreatePsFolioDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const branches = await this.branches(user);
      const actorOpv = this.normalize(user?.username ?? '');

      const suc = this.normalize(dto.suc);
      const ter = this.normalize(dto.ter ?? '') || null;
      const opv = this.normalize(dto.opv || actorOpv);

      if (!suc) {
        throw new BadRequestException('suc es requerido');
      }
      if (!opv) {
        throw new BadRequestException('opv es requerido');
      }

      if (branches) {
        this.checkBranch(branches, suc);
        if (
          actorOpv &&
          this.normalizeUpper(opv) !== this.normalizeUpper(actorOpv)
        ) {
          throw new ForbiddenException(
            'No autorizado para crear folio PS con otro OPV',
          );
        }
      }

      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_folio_create @SUC=@0, @TER=@1, @OPV=@2, @USER=@3',
        [suc, ter, opv, this.auditActor(user)],
      );
      const created = this.firstRow(rows);
      const idfol = this.normalize(created?.IDFOL ?? '');
      if (idfol) {
        await this.regularizePsFolioById(idfol, {
          autHint: 'PS',
          origenHint: 'CA',
        }, user, 'canCreate');
      }

      await this.auditMutation({
        action: 'PS_FOLIO_CREATE',
        entity: 'PV_CTR_FOL_ASVR',
        entityId: this.normalize(created?.IDFOL ?? ''),
        suc,
        metadata: {
          suc,
          ter,
          opv,
          result: created,
        },
        user,
        ip,
      });

      return created;
    } catch (error) {
      throw this.mapError(error, 'No se pudo crear folio de Pago de Servicios');
    }
  }

  async getPanel(idFolRaw: string, user: JwtPayload) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_panel_get @IDFOL=@0',
        [folio.IDFOL],
      );
      const row = this.firstRow(rows);

      const header = {
        IDFOL: folio.IDFOL,
        SUC: folio.SUC,
        ESTA: folio.ESTA,
        AUT: folio.AUT,
        ORIGEN_AUT: folio.ORIGEN_AUT,
        IDFOLINICIAL: folio.IDFOLINICIAL,
        ...(this.parseJsonObject(row?.HEADER_JSON) ?? {}),
      };

      return {
        ok: true,
        header,
        ticket: this.parseJsonArray(row?.TICKET_JSON),
        servicios: this.parseJsonArray(row?.SERVICIOS_JSON),
        referenciasGasto: this.parseJsonArray(row?.GASTOS_JSON),
      };
    } catch (error) {
      throw this.mapError(
        error,
        'No se pudo consultar detalle de Pago de Servicios',
      );
    }
  }

  async updateFolioCliente(
    idFolRaw: string,
    dto: UpdatePsFolioClienteDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const clien = this.toNumber(dto.clien);
      if (clien == null || clien <= 0) {
        throw new BadRequestException('clien debe ser un número positivo');
      }

      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_folio_set_cliente @IDFOL=@0, @CLIEN=@1, @USER=@2',
        [folio.IDFOL, clien, this.auditActor(user)],
      );
      const result = this.firstRow(rows);

      await this.auditMutation({
        action: 'PS_FOLIO_SET_CLIENTE',
        entity: 'PV_CTR_FOL_ASVR',
        entityId: folio.IDFOL,
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          clien,
          result,
        },
        user,
        ip,
      });

      return result ?? { ok: true, idfol: folio.IDFOL, clien };
    } catch (error) {
      throw this.mapError(error, 'No se pudo actualizar cliente del folio PS');
    }
  }

  async addTicketService(
    idFolRaw: string,
    dto: AddPsTicketServiceDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const ids = this.normalizeUpper(dto.ids);
      if (['AD', 'AP', 'CR'].includes(ids) && (folio.CLIEN ?? 0) <= 1) {
        throw new BadRequestException('Seleccione Cliente');
      }
      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_ticket_add_service @IDFOL=@0, @IDS=@1, @USER=@2',
        [folio.IDFOL, ids, this.auditActor(user)],
      );
      const result = this.firstRow(rows);
      if (ids === 'DC' || ids === 'DG') {
        await this.regularizePsFolioById(folio.IDFOL, {
          autHint: ids,
          origenHint: 'CA',
        }, user, 'canUpdate');
      }

      await this.auditMutation({
        action: 'PS_TICKET_ADD_SERVICE',
        entity: 'PV_TICKET_LOG',
        entityId: this.normalize(result?.ART ?? ''),
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          ids,
          result,
        },
        user,
        ip,
      });

      return result;
    } catch (error) {
      throw this.mapError(error, 'No se pudo agregar servicio al ticket PS');
    }
  }

  async getAdeudosCliente(
    clientRaw: string,
    user: JwtPayload,
    folioRaw?: string,
  ) {
    try {
      const clientText = this.normalize(clientRaw);
      if (!/^\d+$/.test(clientText)) {
        throw new BadRequestException('client debe ser entero positivo');
      }
      const clientBigInt = BigInt(clientText);
      if (clientBigInt <= 0n) {
        throw new BadRequestException('client debe ser entero positivo');
      }

      const branches = await this.branches(user);
      const folio = this.normalize(folioRaw ?? '');
      let rows: unknown[] = [];
      if (folio) {
        try {
          rows = await this.dataSource.query(
            'EXEC dbo.sp_ps_adeudos_cliente @CLIENT=@0, @FOLIO=@1',
            [clientText, folio],
          );
        } catch (error) {
          if (!this.isStoredProcedureParamError(error)) {
            throw error;
          }
          rows = await this.dataSource.query(
            'EXEC dbo.sp_ps_adeudos_cliente @CLIENT=@0',
            [clientText],
          );
        }
      } else {
        rows = await this.dataSource.query(
          'EXEC dbo.sp_ps_adeudos_cliente @CLIENT=@0',
          [clientText],
        );
      }

      const row = this.firstRow(rows);
      const adeudosRJson = this.pickRowValue(row, [
        'ADEUDOS_R_JSON',
        'adeudos_r_json',
        'Adeudos_R_Json',
      ]);
      const adeudosResJson = this.pickRowValue(row, [
        'ADEUDOS_RES_JSON',
        'adeudos_res_json',
        'Adeudos_Res_Json',
      ]);
      let adeudosR = this.parseJsonArray(adeudosRJson);
      let adeudosRes = this.parseJsonArray(adeudosResJson);

      // Fallback de filtrado local cuando la BD aún no tiene @FOLIO en el SP.
      if (folio) {
        const folioNorm = this.normalizeUpper(folio);
        const byFolio = (item: Record<string, unknown>) => {
          const folioValue = this.normalizeUpper(
            item.IDFOL ??
              item.idfol ??
              item.IdFol ??
              item.NDOC ??
              item.ndoc ??
              item.ORD ??
              item.ord ??
              '',
          );
          return folioValue.includes(folioNorm);
        };
        adeudosR = adeudosR.filter(byFolio);
        adeudosRes = adeudosRes.filter(byFolio);
      }

      if (branches) {
        const key = (r: Record<string, unknown>) => this.normalizeUpper(r.IDFOL ?? r.idfol ?? r.IdFol);
        const refs = [...new Set([...adeudosR, ...adeudosRes].map(key).filter(Boolean))];
        const allowed = await this.allowedOrigins(branches, refs, clientText, 'folio');
        adeudosR = adeudosR.filter(r => allowed.has(key(r)));
        adeudosRes = adeudosRes.filter(r => allowed.has(key(r)));
      }
      return {
        ok: true,
        client: clientText,
        adeudosR,
        adeudosRes,
      };
    } catch (error) {
      throw this.mapError(error, 'No se pudieron consultar adeudos de cliente');
    }
  }

  async getAdeudosFolioDetalle(
    clientRaw: string,
    idFolRaw: string,
    user: JwtPayload,
  ) {
    try {
      const clientText = this.normalize(clientRaw);
      if (!/^\d+$/.test(clientText)) {
        throw new BadRequestException('client debe ser entero positivo');
      }
      const clientBigInt = BigInt(clientText);
      if (clientBigInt <= 0n) {
        throw new BadRequestException('client debe ser entero positivo');
      }

      const idFol = this.normalize(idFolRaw);
      if (!idFol) {
        throw new BadRequestException('idFol es requerido');
      }

      await this.checkOrigins(await this.branches(user), [idFol], clientText, 'folio');
      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_adeudos_folio_detalle @CLIENT=@0, @IDFOL=@1',
        [clientText, idFol],
      );
      const row = this.firstRow(rows);
      const detalleJson = this.pickRowValue(row, [
        'DETALLE_JSON',
        'detalle_json',
        'Detalle_Json',
      ]);

      return {
        ok: true,
        client: clientText,
        idFol,
        items: this.parseJsonArray(detalleJson),
      };
    } catch (error) {
      throw this.mapError(
        error,
        'No se pudo consultar detalle de adeudos por folio',
      );
    }
  }

  async setTicketReferenceFolio(
    idFolRaw: string,
    dto: SetPsTicketReferenceFolioDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const refIdfol = this.normalize(dto.idFolRef);
      await this.checkOrigins(await this.branches(user), [refIdfol], folio.CLIEN);
      const refOrigen = await this.resolveReferenceOriginByFolio(refIdfol);
      await this.assertNoMixedOrigen(folio, refOrigen, user);

      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_ticket_set_reference_folio @IDFOL_ACTUAL=@0, @TICKET_LINE_ID=@1, @IDFOL_REF=@2, @USER=@3',
        [folio.IDFOL, this.normalize(dto.art), refIdfol, this.auditActor(user)],
      );
      const result = this.firstRow(rows);

      await this.auditMutation({
        action: 'PS_TICKET_SET_REF_FOLIO',
        entity: 'PV_TICKET_LOG',
        entityId: this.normalize(dto.art),
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          art: this.normalize(dto.art),
          idFolRef: this.normalize(dto.idFolRef),
          result,
        },
        user,
        ip,
      });

      return result;
    } catch (error) {
      throw this.mapError(
        error,
        'No se pudo asignar referencia de folio al ticket PS',
      );
    }
  }

  async setTicketReferenceGasto(
    idFolRaw: string,
    dto: SetPsTicketReferenceGastoDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      await this.assertNoMixedOrigen(folio, 'CA', user);

      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_ticket_set_reference_gasto @IDFOL_ACTUAL=@0, @TICKET_LINE_ID=@1, @REFGASTO=@2, @USER=@3',
        [
          folio.IDFOL,
          this.normalize(dto.art),
          this.normalize(dto.refGasto),
          this.auditActor(user),
        ],
      );
      const result = this.firstRow(rows);

      await this.auditMutation({
        action: 'PS_TICKET_SET_REF_GASTO',
        entity: 'PV_TICKET_LOG',
        entityId: this.normalize(dto.art),
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          art: this.normalize(dto.art),
          refGasto: this.normalize(dto.refGasto),
          result,
        },
        user,
        ip,
      });

      return result;
    } catch (error) {
      throw this.mapError(
        error,
        'No se pudo asignar referencia de gasto al ticket PS',
      );
    }
  }

  async updateTicketPvta(
    idFolRaw: string,
    dto: UpdatePsTicketPvtaDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_ticket_update_pvta @IDFOL=@0, @ART=@1, @PVTA=@2, @USER=@3',
        [folio.IDFOL, this.normalize(dto.art), dto.pvta, this.auditActor(user)],
      );
      const result = this.firstRow(rows);

      await this.auditMutation({
        action: 'PS_TICKET_UPDATE_PVTA',
        entity: 'PV_TICKET_LOG',
        entityId: this.normalize(dto.art),
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          art: this.normalize(dto.art),
          pvta: dto.pvta,
          result,
        },
        user,
        ip,
      });

      return result;
    } catch (error) {
      throw this.mapError(error, 'No se pudo actualizar PVTA del ticket PS');
    }
  }

  async deleteTicketLine(
    idFolRaw: string,
    dto: DeletePsTicketLineDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      if (!['PENDIENTE', 'EDITANDO'].includes(this.normalizeUpper(folio.ESTA))) {
        throw new ForbiddenException('Solo se pueden quitar líneas de un ticket abierto');
      }
      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_ticket_delete_line @IDFOL=@0, @ART=@1, @USER=@2',
        [folio.IDFOL, this.normalize(dto.art), this.auditActor(user)],
      );
      const result = this.firstRow(rows);

      await this.auditMutation({
        action: 'PS_TICKET_DELETE_LINE',
        entity: 'PV_TICKET_LOG',
        entityId: this.normalize(dto.art),
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          art: this.normalize(dto.art),
          result,
        },
        user,
        ip,
      });

      return result;
    } catch (error) {
      throw this.mapError(error, 'No se pudo eliminar linea del ticket PS');
    }
  }

  async getCreditosContexto(idFolRaw: string, user: JwtPayload) {
    if (!await creditosControlSqlHabilitado(this.config, this.dataSource))
      throw new ServiceUnavailableException({ code: 'CREDITOS_CONTROL_DESHABILITADO', message: 'Control de créditos no habilitado en este entorno' });
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const items = await this.dataSource.query(
        `
        SELECT t.ART art,t.ORD referencia,p.IDFOL idfol,p.SUC suc,
          cfg.PERMITIR_PARCIAL permitir,
          CONVERT(varchar(40),-a.saldo) saldo,
          CONVERT(varchar(40),CONVERT(decimal(19,4),t.CTD)) cantidad
        FROM dbo.PV_TICKET_LOG t
        OUTER APPLY(SELECT x.IDFOL,x.SUC FROM dbo.PV_CTR_FOL_ASVR x
          WHERE x.IDFOL=t.ORD OR (x.IDFOLINICIAL=t.ORD
            AND NOT EXISTS(SELECT 1 FROM dbo.PV_CTR_FOL_ASVR z WHERE z.IDFOL=t.ORD)
            AND (SELECT COUNT(*) FROM dbo.PV_CTR_FOL_ASVR z WHERE z.IDFOLINICIAL=t.ORD)=1)) p
        OUTER APPLY dbo.fn_creditos_config_efectiva(p.SUC) cfg
        OUTER APPLY(SELECT SUM(CONVERT(decimal(19,4),d.IMPT)) saldo FROM dbo.DAT_CTRL_CTAS d
          WHERE d.IDFOL=p.IDFOL AND d.CLIENT=@1 AND d.CTA='101001002') a
        WHERE t.IDFOL=@0 AND UPPER(LTRIM(RTRIM(t.UPC)))='CR'
        ORDER BY t.ART`,
        [folio.IDFOL, folio.CLIEN],
      );
      return { items };
    } catch (error) {
      throw this.mapError(
        error,
        'No se pudo consultar configuración de créditos',
      );
    }
  }

  private async validarCreditosAntesDeProcesar(folio: FolioRow) {
    if (!await creditosControlSqlHabilitado(this.config, this.dataSource)) return;
    // Reuse the authoritative SQL validation, rolling back alias normalization.
    // Finalize repeats this under its own lock; this precheck is only early feedback.
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    let validationFailed = false;
    try {
      await runner.startTransaction();
      await runner.query(
        `DECLARE @ctx nvarchar(max);
        EXEC dbo.sp_ps_creditos_preparar @IDFOL_PS=@0,@CLIENT=@1,@SUC_COBRO=@2,@CONTEXTO=@ctx OUTPUT;`,
        [folio.IDFOL, folio.CLIEN, folio.SUC],
      );
    } catch (error) {
      validationFailed = true;
      throw error;
    } finally {
      try {
        if (runner.isTransactionActive) {
          try {
            await runner.rollbackTransaction();
          } catch (error) {
            // SQL XACT_ABORT can already have rolled back the driver transaction.
            const code = (error as { code?: string })?.code;
            if (
              !validationFailed ||
              !['EABORT', 'ENOTBEGUN'].includes(code ?? '')
            )
              throw error;
          }
        }
      } finally {
        await runner.release();
      }
    }
  }

  async procesar(idFolRaw: string, user: JwtPayload, ip: string | null) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      await this.validarCreditosAntesDeProcesar(folio);
      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_procesar @IDFOL=@0, @USER=@1',
        [folio.IDFOL, this.auditActor(user)],
      );
      const result = this.firstRow(rows);
      const summary = await this.fetchSummary(folio.IDFOL);

      await this.auditMutation({
        action: 'PS_PROCESAR',
        entity: 'PV_CTR_FOL_ASVR',
        entityId: folio.IDFOL,
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          result,
        },
        user,
        ip,
      });

      return {
        ok: true,
        result,
        summary,
      };
    } catch (error) {
      throw this.mapError(error, 'No se pudo procesar el ticket PS');
    }
  }

  async addFormaPago(
    idFolRaw: string,
    dto: AddPsFormaPagoDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_form_add @IDFOL=@0, @FORM=@1, @IMPP=@2, @AUT=@3, @USER=@4',
        [
          folio.IDFOL,
          this.normalizeUpper(dto.form),
          dto.impp,
          this.normalize(dto.aut ?? '') || null,
          this.auditActor(user),
        ],
      );
      const summary = this.mapSummaryRow(this.firstRow(rows));

      await this.auditMutation({
        action: 'PS_FORM_ADD',
        entity: 'PV_CTR_FOL_FORMTMP',
        entityId: folio.IDFOL,
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          form: this.normalizeUpper(dto.form),
          impp: dto.impp,
          aut: this.normalize(dto.aut ?? '') || null,
          summary,
        },
        user,
        ip,
      });

      return summary;
    } catch (error) {
      throw this.mapError(error, 'No se pudo agregar forma de pago PS');
    }
  }

  async deleteFormaPago(
    idFolRaw: string,
    idFRaw: string,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const idf = this.normalize(idFRaw);
      if (!idf) {
        throw new BadRequestException('idF es requerido');
      }

      const rows = await this.dataSource.query(
        'EXEC dbo.sp_ps_form_delete @IDFOL=@0, @IDF=@1, @USER=@2',
        [folio.IDFOL, idf, this.auditActor(user)],
      );
      const summary = this.mapSummaryRow(this.firstRow(rows));

      await this.auditMutation({
        action: 'PS_FORM_DELETE',
        entity: 'PV_CTR_FOL_FORMTMP',
        entityId: idf,
        suc: folio.SUC,
        metadata: {
          idfol: folio.IDFOL,
          idf,
          summary,
        },
        user,
        ip,
      });

      return summary;
    } catch (error) {
      throw this.mapError(error, 'No se pudo eliminar forma de pago PS');
    }
  }

  async summaryFormaPago(idFolRaw: string, user: JwtPayload) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      return this.fetchSummary(folio.IDFOL);
    } catch (error) {
      throw this.mapError(error, 'No se pudo consultar resumen de pago PS');
    }
  }

  async finalizarPago(
    idFolRaw: string,
    dto: FinalizePsPagoDto,
    user: JwtPayload,
    ip: string | null,
  ) {
    try {
      const folio = await this.loadFolio(idFolRaw, user);
      const formas = Array.isArray(dto?.formas)
        ? dto.formas
            .map((item) => ({
              form: this.normalizeUpper(item?.form),
              impp: this.toNumber(item?.impp),
              aut: this.normalize(item?.aut ?? '') || null,
            }))
            .filter(
              (item) =>
                item.form.length > 0 && item.impp != null && item.impp > 0,
            )
        : [];
      if (formas.length === 0) {
        throw new BadRequestException(
          'Debe enviar al menos una forma de pago válida',
        );
      }

      const args = [folio.IDFOL, JSON.stringify(formas), this.auditActor(user)];
      const sqlFinalizar = 'EXEC dbo.sp_ps_pago_finalize @IDFOL=@0, @FORMAS_JSON=@1, @USER=@2';
      const habilitada = String(this.config.get('IOE_RIFA_CREDITO_HABILITADA') ?? '').trim().toLowerCase() === 'true';
      let rows: any[];
      let cuponesRifa: CuponEmitido[] | undefined;
      let revisionesRifa: { idfolOrigen: string; idProm: number }[] = [];
      let controlRifaInactivo = false;
      if (!habilitada) {
        rows = await this.dataSource.query(sqlFinalizar, args);
      } else {
        const target = { DB_HOST: this.config.get('DB_HOST'), DB_PORT: this.config.get('DB_PORT'), DB_NAME: this.config.get('DB_NAME'), NODE_ENV: this.config.get('NODE_ENV') };
        if (!isRifaAllowedTarget(target)) throw new ConflictException('RIFA_CREDITO_BASE_NO_PERMITIDA');
        const runner = this.dataSource.createQueryRunner();
        await runner.connect();
        try {
          await runner.startTransaction();
          const db = await runner.query('SELECT DB_NAME() AS BASE_DATOS');
          if (db?.[0]?.BASE_DATOS !== target.DB_NAME) throw new ConflictException('RIFA_CREDITO_BASE_NO_PERMITIDA');
          rows = await runner.query(sqlFinalizar, args);
          const final = this.firstRow(rows);
          const idfol = this.normalize(final?.IDFOL ?? final?.idfol);
          if (!idfol) throw new ConflictException('RIFA_CREDITO_FOLIO_FINAL_NO_DISPONIBLE');
          if (await creditosControlSqlHabilitado(this.config, runner)) {
            const resultadoRifa = await prepararRifaLiquidaciones(runner, idfol);
            revisionesRifa = resultadoRifa.revisiones;
            cuponesRifa = await obtenerCuponesEmitidos(runner, resultadoRifa.emisiones);
          } else {
            controlRifaInactivo = true;
          }
          await runner.commitTransaction();
        } catch (error) {
          if (runner.isTransactionActive) await runner.rollbackTransaction();
          throw error;
        } finally {
          await runner.release();
        }
      }
      const result = this.firstRow(rows);
      const idfolFinal = this.normalize(
        result?.IDFOL ?? result?.idfol ?? folio.IDFOL,
      );
      let summary: Awaited<ReturnType<PagosServiciosService['fetchSummary']>> | null = null;
      const advertencias: string[] = [];
      if (controlRifaInactivo) advertencias.push('RIFA_CONTROL_CREDITO_INACTIVO');
      if (revisionesRifa.length) advertencias.push('RIFA_HISTORIAL_EN_REVISION');
      try {
        summary = await this.fetchSummary(idfolFinal);
      } catch (error) {
        if (!habilitada) throw error;
        advertencias.push('RESUMEN_PENDIENTE');
        this.logger.error(`Pago ${idfolFinal} confirmado; resumen pendiente.`);
      }

      try { await this.auditMutation({
        action: 'PS_PAGO_FINALIZAR',
        entity: 'PV_CTR_FOL_ASVR',
        entityId: idfolFinal,
        suc: folio.SUC,
        metadata: {
          idfolInicial: folio.IDFOLINICIAL,
          idfolPrevio: folio.IDFOL,
          idfolFinal,
          formas,
          result,
        },
        user,
        ip,
      }); } catch (error) {
        if (!habilitada) throw error;
        advertencias.push('AUDITORIA_PENDIENTE');
        this.logger.error(`Pago ${idfolFinal} confirmado; auditoría pendiente.`);
      }

      const resultPayload =
        result ??
        ({
          IDFOL: idfolFinal,
          idfol: idfolFinal,
        } as Record<string, unknown>);

      return {
        ok: true,
        result: resultPayload,
        summary,
        ...(cuponesRifa ? { cuponesRifa } : {}),
        ...(revisionesRifa.length ? { revisionesRifa } : {}),
        ...(advertencias.length ? { advertencias } : {}),
      };
    } catch (error) {
      throw this.mapError(error, 'No se pudo finalizar pago de servicios');
    }
  }

  private async fetchSummary(idFol: string) {
    const rows = await this.dataSource.query(
      'EXEC dbo.sp_ps_form_summary @IDFOL=@0',
      [idFol],
    );
    return this.mapSummaryRow(this.firstRow(rows));
  }

  private async loadFolio(
    idFolRaw: string,
    user: JwtPayload,
  ): Promise<FolioRow> {
    const idFol = this.normalize(idFolRaw);
    if (!idFol) {
      throw new BadRequestException('idFol es requerido');
    }

    const rows = await this.dataSource.query(
      `
      SELECT TOP 1
        IDFOL,
        SUC,
        ESTA,
        OPV,
        AUT,
        ORIGEN_AUT,
        IDFOLINICIAL,
        TRY_CONVERT(FLOAT, CLIEN) AS CLIEN
      FROM dbo.PV_CTR_FOL_ASVR
      WHERE IDFOL = @0
         OR IDFOLINICIAL = @0
      ORDER BY CASE WHEN IDFOL = @0 THEN 0 ELSE 1 END, FCN DESC, FCNM DESC
      `,
      [idFol],
    );

    const row = this.firstRow(rows) as FolioRow | null;
    if (!row) {
      throw new NotFoundException(`Folio PS ${idFol} no existe`);
    }

    await this.checkFolioScope(row, user);
    return this.normalizedPsFolioRow(row);
  }

  async readableBranches(user: JwtPayload) {
    const flags = await this.access.getEffectiveCrudPermissions(user, 'PV_CAJAS', 'pagos-servicios', true);
    if (!flags.canRead) throw new ForbiddenException('Sin lectura de Punto de Venta');
    return this.branches(user);
  }

  async checkSharedFolio(
    row: { IDFOL: string; SUC?: string | null; CLIEN?: number | string | null },
    user: JwtPayload,
    operation: 'canRead' | 'canUpdate' | 'canDelete',
  ) {
    const flags = await this.access.getEffectiveCrudPermissions(user, 'PV_CAJAS', 'pagos-servicios', true);
    if (!flags.canRead || !flags[operation]) throw new ForbiddenException('Sin permiso para el folio PS');
    await this.checkFolioScope(row, user);
  }

  private async checkFolioScope(
    row: { IDFOL: string; SUC?: string | null; CLIEN?: number | string | null },
    user: JwtPayload,
  ) {
    const branches = await this.branches(user);
    this.checkBranch(branches, row.SUC ?? null);
    if (branches) {
      const lines = await this.dataSource.query(
        `SELECT DISTINCT ORD FROM dbo.PV_TICKET_LOG WHERE IDFOL=@0
          AND UPPER(LTRIM(RTRIM(UPC))) IN ('AD','AP','CR')
          AND LTRIM(RTRIM(ORD)) <> ''`, [row.IDFOL]);
      await this.checkOrigins(branches, lines.map((line: { ORD: string }) => line.ORD), row.CLIEN ?? null);
    }
  }

  private async branches(user: JwtPayload): Promise<Set<string> | null> {
    const id = parseIdentityNumber(user?.sub);
    const role = parseIdentityNumber(user?.roleId);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(role) ||
        role < 0 || !this.normalize(user?.username)) throw new ForbiddenException('Identidad PS incompleta');
    const scope = await this.access.getUserBranchScope(user, 'PV_CAJAS');
    if (scope.accesoTotal) return null;
    const allowed = new Set(scope.sucursales.map(s => this.normalizeUpper(s)).filter(Boolean));
    if (!scope.sucursales.length) {
      const own = this.normalizeUpper(user.suc);
      if (own && own !== '000') allowed.add(own);
    }
    if (!allowed.size) throw new ForbiddenException('Sin sucursal autorizada para PS');
    return allowed;
  }

  private checkBranch(branches: Set<string> | null, suc: string | null) {
    if (branches && !branches.has(this.normalizeUpper(suc)))
      throw new ForbiddenException('No autorizado para operar folios PS de otra sucursal');
  }

  private async checkOrigins(branches: Set<string> | null, refs: string[], client: string | number | null, mode: 'folio' | 'reference' = 'reference') {
    if (!branches || !refs.length) return;
    const allowed = await this.allowedOrigins(branches, refs, client, mode);
    if (refs.some(ref => !allowed.has(this.normalizeUpper(ref))))
      throw new ForbiddenException('Sucursal de origen del adeudo no autorizada');
  }

  private async allowedOrigins(branches: Set<string>, refs: string[], client: string | number | null, mode: 'folio' | 'reference') {
    const allowed = new Set<string>();
    if (!refs.length || !client) return allowed;
    // Solo la vinculación y el cobro admiten NDOC. Lista y detalle usan IDFOL.
    const rows: { ref: string; suc: string | null }[] = await this.dataSource.query(
      `;WITH refs AS (SELECT DISTINCT UPPER(LTRIM(RTRIM(value))) ref FROM OPENJSON(@0)),
      targets AS (
        SELECT ref, ref id FROM refs
        UNION
        SELECT r.ref, UPPER(LTRIM(RTRIM(c.IDFOL))) FROM refs r
        JOIN dbo.DAT_CTRL_CTAS c ON UPPER(LTRIM(RTRIM(c.NDOC)))=r.ref
        WHERE @2=1 AND TRY_CONVERT(bigint,c.CLIENT)=TRY_CONVERT(bigint,@1)
      )
      SELECT DISTINCT t.ref,p.SUC suc FROM targets t
      LEFT JOIN dbo.PV_CTR_FOL_ASVR p ON p.IDFOL=t.id OR
        (p.IDFOLINICIAL=t.id AND NOT EXISTS (SELECT 1 FROM dbo.PV_CTR_FOL_ASVR z WHERE z.IDFOL=t.id)
         AND (SELECT COUNT(*) FROM dbo.PV_CTR_FOL_ASVR z WHERE z.IDFOLINICIAL=t.id)=1)`,
      [JSON.stringify(refs), String(client), mode === 'reference' ? 1 : 0]);
    const denied = new Set<string>();
    for (const row of rows) {
      const key = this.normalizeUpper(row.ref);
      if (branches.has(this.normalizeUpper(row.suc))) allowed.add(key);
      else denied.add(key);
    }
    for (const key of denied) allowed.delete(key);
    return allowed;
  }

  private async regularizePsFolioById(
    idFol: string,
    hints?: { autHint?: string; origenHint?: 'CA' | 'VF' },
    user?: JwtPayload,
    operation: 'canCreate' | 'canUpdate' = 'canUpdate',
  ) {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const mutex = await acquirePsFolioMutex(runner, idFol);
      if (!mutex.exists || !mutex.idfolCurrent) throw new NotFoundException(`Folio PS ${idFol} no existe`);
      const rows = await runner.query(
        `SELECT TOP 1 IDFOL,SUC,ESTA,OPV,AUT,ORIGEN_AUT,IDFOLINICIAL,
                TRY_CONVERT(FLOAT, CLIEN) AS CLIEN
         FROM dbo.PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)
         WHERE IDFOL = @0`,
        [mutex.idfolCurrent],
      );
      const row = this.firstRow(rows) as FolioRow | null;
      if (!row) throw new NotFoundException(`Folio PS ${idFol} no existe`);
      if (user) {
        if (operation === 'canCreate') {
          const flags = await this.access.getEffectiveCrudPermissions(
            user,
            'PV_CAJAS',
            'pagos-servicios',
            true,
          );
          if (!flags.canRead || !flags.canCreate) {
            throw new ForbiddenException('Sin permiso para crear folio PS');
          }
          await this.checkFolioScope(row, user);
        } else {
          await this.checkSharedFolio(row, user, operation);
        }
      }
      if (hints?.autHint) row.AUT = hints.autHint;
      if (hints?.origenHint) row.ORIGEN_AUT = hints.origenHint;

      const normalized = this.normalizedPsFolioRow(row);
      const needsUpdate =
        this.normalize(row.AUT) !== normalized.AUT ||
        this.normalizeUpper(row.ESTA ?? '') !== normalized.ESTA ||
        this.normalize(row.IDFOLINICIAL ?? '') !== normalized.IDFOLINICIAL ||
        this.normalizeUpper(row.ORIGEN_AUT ?? '') !== normalized.ORIGEN_AUT;
      if (needsUpdate) {
        await runner.query(
          `UPDATE dbo.PV_CTR_FOL_ASVR
           SET AUT = @1, ESTA = @2, IDFOLINICIAL = @3, ORIGEN_AUT = @4
           WHERE IDFOL = @0`,
          [row.IDFOL, normalized.AUT, normalized.ESTA, normalized.IDFOLINICIAL, normalized.ORIGEN_AUT],
        );
      }
      await runner.commitTransaction();
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  private normalizedPsFolioRow(row: FolioRow): FolioRow {
    const aut = normalizeAut(row.AUT ?? 'PS');
    return {
      ...row,
      AUT: aut,
      ESTA: normalizeEstadoOperativo(row.ESTA ?? 'PENDIENTE'),
      IDFOLINICIAL: this.normalize(row.IDFOLINICIAL ?? '') || row.IDFOL,
      ORIGEN_AUT: inferOrigenAut({
        aut,
        origenAut: row.ORIGEN_AUT,
        fallback: 'CA',
      }),
    };
  }

  private async resolveReferenceOriginByFolio(
    refIdfol: string,
  ): Promise<'CA' | 'VF'> {
    const rows = await this.dataSource.query(
      `
      SELECT TOP 1 AUT, ORIGEN_AUT
      FROM dbo.PV_CTR_FOL_ASVR
      WHERE IDFOL = @0
         OR IDFOLINICIAL = @0
      ORDER BY CASE WHEN IDFOL = @0 THEN 0 ELSE 1 END, FCN DESC, FCNM DESC
      `,
      [refIdfol],
    );
    const row = this.firstRow(rows);
    if (!row) {
      throw new NotFoundException(`Referencia ${refIdfol} no existe`);
    }

    return inferOrigenAut({
      aut: row.AUT,
      origenAut: row.ORIGEN_AUT,
      fallback: 'CA',
    });
  }

  private async hasLinkedReferences(
    idFol: string,
    executor: { query(sql: string, params?: unknown[]): Promise<any> } = this.dataSource,
  ): Promise<boolean> {
    const rows = await executor.query(
      `
      SELECT TOP 1 1 AS HAS_REF
      FROM dbo.PV_TICKET_LOG
      WHERE IDFOL = @0
        AND LTRIM(RTRIM(ISNULL(ORD, ''))) <> ''
      `,
      [idFol],
    );
    return this.firstRow(rows) !== null;
  }

  private async assertNoMixedOrigen(
    folio: FolioRow,
    targetOrigin: 'CA' | 'VF',
    user: JwtPayload,
  ) {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const mutex = await acquirePsFolioMutex(runner, folio.IDFOL);
      if (!mutex.exists || !mutex.idfolCurrent) throw new NotFoundException(`Folio PS ${folio.IDFOL} no existe`);
      const rows = await runner.query(
        `SELECT TOP 1 IDFOL,SUC,ESTA,OPV,AUT,ORIGEN_AUT,IDFOLINICIAL,
                TRY_CONVERT(FLOAT, CLIEN) AS CLIEN
         FROM dbo.PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)
         WHERE IDFOL = @0`,
        [mutex.idfolCurrent],
      );
      const current = this.firstRow(rows) as FolioRow | null;
      if (!current) throw new NotFoundException(`Folio PS ${folio.IDFOL} no existe`);
      await this.checkSharedFolio(current, user, 'canUpdate');

      const explicitOrigin = this.normalizeUpper(current.ORIGEN_AUT ?? '');
      const aut = normalizeAut(current.AUT ?? '');
      const hasExplicit = explicitOrigin === 'CA' || explicitOrigin === 'VF';
      const hasLinkedReferences = await this.hasLinkedReferences(current.IDFOL, runner);
      if (hasExplicit && explicitOrigin !== targetOrigin && hasLinkedReferences) {
        throw new ConflictException(
          `No se permite mezclar referencias de origen ${explicitOrigin} con ${targetOrigin} en la misma transacción de pago de servicio.`,
        );
      }
      if (!hasExplicit && aut !== 'PS') {
        const inferred = inferOrigenAut({ aut, origenAut: explicitOrigin, fallback: 'CA' });
        if (inferred !== targetOrigin && hasLinkedReferences) {
          throw new ConflictException(
            `No se permite mezclar referencias de origen ${inferred} con ${targetOrigin} en la misma transacción de pago de servicio.`,
          );
        }
      }
      await runner.commitTransaction();
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  private mapSummaryRow(row: Record<string, unknown> | null) {
    const formas = this.parseJsonArray(row?.FORMAS_JSON);
    return {
      ok: true,
      idfol: this.normalize(row?.IDFOL ?? ''),
      suc: this.normalize(row?.SUC ?? ''),
      esta: this.normalize(row?.ESTA ?? ''),
      total: this.toNumber(row?.TOTAL) ?? 0,
      pagado: this.toNumber(row?.PAGADO) ?? 0,
      restante: this.toNumber(row?.RESTANTE) ?? 0,
      cambio: this.toNumber(row?.CAMBIO) ?? 0,
      ivaIntegrado: this.toInt(row?.IVA_INTEGRADO),
      formas,
    };
  }

  private async auditMutation(input: {
    action: string;
    entity: string;
    entityId: string;
    suc: string | null;
    metadata: unknown;
    user: JwtPayload;
    ip: string | null;
  }) {
    await this.audit.log({
      IDUSUARIO: Number(input.user?.sub ?? 0) || null,
      ACTION: input.action,
      MODULO: 'pago-servicios',
      ENTIDAD: input.entity,
      ENTIDAD_ID: input.entityId || null,
      SUC: input.suc,
      METADATA_JSON: JSON.stringify(input.metadata ?? {}),
      IP: input.ip,
    });
  }

  private auditActor(user: JwtPayload) {
    return (
      this.normalize(user?.username ?? String(user?.sub ?? '')) || 'system'
    );
  }

  private normalize(value: unknown) {
    return String(value ?? '').trim();
  }

  private normalizeUpper(value: unknown) {
    return this.normalize(value).toUpperCase();
  }

  private firstRow(rows: unknown[]): Record<string, unknown> | null {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const row = rows[0];
    if (!row || typeof row !== 'object') return null;
    return row as Record<string, unknown>;
  }

  private pickRowValue(row: Record<string, unknown> | null, keys: string[]) {
    if (!row) return null;
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(row, key)) {
        return row[key];
      }
    }
    return null;
  }

  private parseJsonObject(raw: unknown): Record<string, unknown> | null {
    if (raw == null) return null;
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
    const text = this.normalize(raw);
    if (!text) return null;
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  private parseJsonArray(raw: unknown): Record<string, unknown>[] {
    if (Array.isArray(raw)) {
      return raw.filter((item) => item && typeof item === 'object') as Record<
        string,
        unknown
      >[];
    }
    const text = this.normalize(raw);
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item) => item && typeof item === 'object',
      ) as Record<string, unknown>[];
    } catch {
      return [];
    }
  }

  private toInt(value: unknown) {
    if (value == null) return null;
    if (typeof value === 'number')
      return Number.isFinite(value) ? Math.trunc(value) : null;
    const parsed = Number.parseInt(String(value), 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private toNumber(value: unknown) {
    if (value == null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const parsed = Number.parseFloat(String(value));
    return Number.isFinite(parsed) ? parsed : null;
  }

  private mapError(error: unknown, fallback: string): Error {
    if (
      error instanceof BadRequestException ||
      error instanceof ConflictException ||
      error instanceof ForbiddenException ||
      error instanceof NotFoundException
    ) {
      return error;
    }

    if (error instanceof QueryFailedError) {
      return mapSqlServerError(
        error,
        fallback,
        'PagosServiciosService',
        this.extractSqlMessage(error),
      );
    }

    if (error instanceof Error) {
      return new BadRequestException(error.message || fallback);
    }

    return new BadRequestException(fallback);
  }

  private extractSqlMessage(error: QueryFailedError) {
    const errAny = error as any;
    const driver = errAny?.driverError ?? errAny?.originalError ?? null;
    const driverMessage = this.normalize(driver?.message ?? '');
    const baseMessage = this.normalize(errAny?.message ?? '');
    const raw = driverMessage || baseMessage;
    if (!raw) return '';

    return raw
      .replace(/^QueryFailedError:\s*/i, '')
      .replace(/^RequestError:\s*/i, '')
      .replace(/\s+\bat line \d+\b/i, '')
      .trim();
  }

  private isStoredProcedureParamError(error: unknown) {
    if (!(error instanceof QueryFailedError)) return false;
    const message = this.extractSqlMessage(error).toUpperCase();
    return (
      message.includes('TOO MANY ARGUMENTS SPECIFIED') ||
      (message.includes('PROCEDURE OR FUNCTION') &&
        message.includes('ARGUMENT'))
    );
  }
}
