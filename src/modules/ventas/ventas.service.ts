import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { JwtPayload } from '../auth/jwt.strategy';
import { AccessService } from '../access/access.service';
import { VentasResumenQueryDto } from './dto/ventas-resumen-query.dto';
import { VentasProyeccionQueryDto } from './dto/ventas-proyeccion-query.dto';
import { VentasProyeccionConfigDto } from './dto/ventas-proyeccion-config.dto';

type QueryRow = Record<string, unknown>;

const FORMAS_PAGO_VENTA = [
  'EFECTIVO',
  'TRANSFERENCIA',
  'DEPOSITO 3RO',
  'CHEQUE',
];
const FOLIOS_EXCEPCION_DF01 = [
  'DF01-20260717-CA-0039',
  'DF01-20260810-CA-0046',
  'DF01-20260529-VF-0040',
  'DF01-20260516-VF-0049',
  'DF01-20260814-CA-0028',
];
const SUCURSALES_EXCLUIDAS_ANALISIS = [
  'DF10',
  'OM01',
  'DM01',
  '001',
  '000',
  'DF03',
  '0',
  'DF011962025504418',
  'DF02',
];
const SUCURSALES_EXCLUIDAS_SQL = SUCURSALES_EXCLUIDAS_ANALISIS.map(
  (suc) => `'${suc}'`,
).join(', ');
const SUCURSALES_CORDOBA = ['DF04', 'DF14', 'DF24'];

const seasonalMonths = (year: number, values: Map<string, number>): number[] =>
  Array.from(
    { length: 12 },
    (_, index) => values.get(`${year}-${index + 1}`) ?? 0,
  );

const valuesFromYear = (values: Map<string, number>, year: number): number[] =>
  seasonalMonths(year, values);

@Injectable()
export class VentasService {
  private readonly matrizCache = new Map<
    string,
    { expiresAt: number; value: unknown }
  >();
  private readonly matrizProductosCache = new Map<
    string,
    { expiresAt: number; value: unknown }
  >();

  constructor(
    private readonly dataSource: DataSource,
    private readonly access: AccessService,
  ) {}

  async getResumen(query: VentasResumenQueryDto, user: JwtPayload) {
    const desde = this.parseDate(query.desde, 'desde');
    const hasta = this.parseDate(query.hasta, 'hasta');

    if (desde > hasta) {
      throw new BadRequestException('desde no puede ser posterior a hasta');
    }

    const days = Math.floor((hasta.getTime() - desde.getTime()) / 86400000) + 1;
    if (days > 366) {
      throw new BadRequestException(
        'El periodo máximo de consulta para el resumen es de 366 días',
      );
    }

    const requestedGranularidad = this.normalize(query.granularidad || 'ANUAL');
    // En el resumen general, ANUAL representa el año completo y su tendencia
    // debe leerse por meses para que el comportamiento dentro del año sea útil.
    const granularidad =
      requestedGranularidad === 'ANUAL' ? 'MENSUAL' : requestedGranularidad;

    const canViewAllBranches = await this.canViewAllBranches(user);
    const requestedSuc = this.normalize(query.suc);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);

    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }

    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');

    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const params: unknown[] = [this.toSqlDate(desde), this.toSqlDate(hasta)];
    const where: string[] = [
      "UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')",
      `UPPER(LTRIM(RTRIM(ISNULL(a.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`,
      "(UPPER(LTRIM(RTRIM(ISNULL(a.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA') OR (UPPER(LTRIM(RTRIM(a.SUC))) = 'DF01' AND LTRIM(RTRIM(a.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028')))",
      'pf.FCN >= @0',
      'pf.FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))',
    ];

    if (suc) {
      this.addSucursalFilter(where, params, 'a.SUC', suc);
    } else if (!canViewAllBranches && allowedSucs.length > 0) {
      const placeholders = allowedSucs.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`UPPER(LTRIM(RTRIM(a.SUC))) IN (${placeholders.join(', ')})`);
      params.push(...allowedSucs);
    }

    if (query.cliente?.trim()) {
      const clienteParam = params.length;
      where.push(
        `(CONVERT(VARCHAR(80), a.CLIEN) LIKE @${clienteParam} OR UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @${clienteParam})`,
      );
      params.push(`%${query.cliente.trim().toUpperCase()}%`);
    }

    const baseFrom = `
      FROM dbo.PV_CTR_FOL_FORM pf
      INNER JOIN dbo.PV_CTR_FOL_ASVR a
        ON LTRIM(RTRIM(a.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))
      LEFT JOIN (
        SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS Cliente
        FROM dbo.FACT_CLIENT_SHP
        GROUP BY IDC
      ) cu ON cu.IDC = a.CLIEN
    `;
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const amountSql = `
      TRY_CONVERT(
        DECIMAL(18, 2),
        REPLACE(
          REPLACE(CONVERT(VARCHAR(50), pf.IMPD), '$', ''),
          ',',
          ''
        )
      )
    `;

    const periodDays =
      Math.floor((hasta.getTime() - desde.getTime()) / 86400000) + 1;
    const previousHasta = new Date(desde.getTime() - 86400000);
    const previousDesde = new Date(
      previousHasta.getTime() - (periodDays - 1) * 86400000,
    );
    const previousParams = [
      this.toSqlDate(previousDesde),
      this.toSqlDate(previousHasta),
      ...params.slice(2),
    ];

    const trendDateSql =
      granularidad === 'ANUAL'
        ? 'CONVERT(VARCHAR(4), YEAR(CONVERT(DATE, pf.FCN)))'
        : granularidad === 'MENSUAL'
          ? 'CONVERT(VARCHAR(7), CONVERT(DATE, pf.FCN), 120)'
          : granularidad === 'SEMANAL'
            ? 'CONVERT(VARCHAR(10), DATEADD(DAY, (DATEDIFF(DAY, 0, CONVERT(DATE, pf.FCN)) / 7) * 7, 0), 23)'
            : 'CONVERT(VARCHAR(10), CONVERT(DATE, pf.FCN), 23)';

    const [
      summaryRows,
      unitsRows,
      productRows,
      branchRows,
      previousBranchRows,
      trendRows,
      previousSummaryRows,
    ] = await Promise.all([
      this.dataSource.query(
        `
        WITH Base AS (
          SELECT
            LTRIM(RTRIM(a.IDFOL)) AS idfol,
            a.CLIEN AS clien,
            ${amountSql} AS importe
          ${baseFrom}
          ${whereSql}
        ), Folios AS (
          SELECT idfol, COALESCE(SUM(COALESCE(importe, 0)), 0) AS saldo
          FROM Base
          GROUP BY idfol
        )
        SELECT
          COALESCE(SUM(CASE WHEN COALESCE(importe, 0) >= 0
            THEN COALESCE(importe, 0) ELSE 0 END), 0) AS ventaBruta,
          COALESCE(SUM(CASE WHEN COALESCE(importe, 0) < 0
            THEN ABS(COALESCE(importe, 0)) ELSE 0 END), 0) AS devoluciones,
          COALESCE(SUM(COALESCE(importe, 0)), 0) AS ventaNeta,
          COUNT(DISTINCT CASE WHEN f.saldo > 0 THEN b.idfol END) AS tickets,
          COUNT(DISTINCT b.clien) AS clientes
        FROM Base b
        INNER JOIN Folios f ON f.idfol = b.idfol;
        `,
        params,
      ),
      this.dataSource.query(
        `
        WITH Folios AS (
          SELECT DISTINCT LTRIM(RTRIM(a.IDFOL)) AS IDFOL
          ${baseFrom}
          ${whereSql}
        )
        SELECT COALESCE(SUM(COALESCE(l.CTD, 0)), 0) AS unidades
        FROM Folios f
        INNER JOIN dbo.PV_TICKET_LOG l
          ON LTRIM(RTRIM(l.IDFOL)) = f.IDFOL;
        `,
        params,
      ),
      this.dataSource.query(
        `
        WITH Folios AS (
          SELECT DISTINCT LTRIM(RTRIM(a.IDFOL)) AS IDFOL
          ${baseFrom}
          ${whereSql}
        )
        SELECT TOP 10
          MAX(NULLIF(LTRIM(RTRIM(l.ART)), '')) AS art,
          MAX(NULLIF(LTRIM(RTRIM(l.UPC)), '')) AS upc,
          MAX(NULLIF(LTRIM(RTRIM(l.DES)), '')) AS descripcion,
          COALESCE(SUM(COALESCE(l.CTD, 0)), 0) AS unidades,
          COALESCE(SUM(COALESCE(l.PVTAT, 0)), 0) AS ventaNeta
        FROM Folios f
        INNER JOIN dbo.PV_TICKET_LOG l
          ON LTRIM(RTRIM(l.IDFOL)) = f.IDFOL
        WHERE UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) NOT LIKE '%ABONO A CREDITO%'
        GROUP BY COALESCE(
          NULLIF(LTRIM(RTRIM(l.ART)), ''),
          NULLIF(LTRIM(RTRIM(l.UPC)), ''),
          l.ID
        )
        HAVING COALESCE(SUM(COALESCE(l.PVTAT, 0)), 0) <> 0
        ORDER BY ventaNeta DESC;
        `,
        params,
      ),
      this.dataSource.query(
        `
        WITH SucursalesRaw AS (
          SELECT
            UPPER(LTRIM(RTRIM(SUC))) AS suc,
            MAX(NULLIF(LTRIM(RTRIM([DESC])), '')) AS nombre
          FROM dbo.DAT_SUC
          WHERE NULLIF(LTRIM(RTRIM(SUC)), '') IS NOT NULL
            AND UPPER(LTRIM(RTRIM(SUC))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})
          GROUP BY UPPER(LTRIM(RTRIM(SUC)))
          UNION ALL
          SELECT DISTINCT
            UPPER(LTRIM(RTRIM(SUC))) AS suc,
            CAST(NULL AS VARCHAR(200)) AS nombre
          FROM dbo.PV_CTR_FOL_ASVR
          WHERE NULLIF(LTRIM(RTRIM(SUC)), '') IS NOT NULL
            AND UPPER(LTRIM(RTRIM(SUC))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})
        ), Sucursales AS (
          SELECT suc, MAX(nombre) AS nombre
          FROM SucursalesRaw
          GROUP BY suc
        ), VentasPorSucursal AS (
          SELECT
            UPPER(LTRIM(RTRIM(a.SUC))) AS suc,
            ${amountSql} AS importe,
            LTRIM(RTRIM(a.IDFOL)) AS idfol
          ${baseFrom}
          ${whereSql}
        )
        SELECT
          s.suc,
          s.nombre,
          COALESCE(SUM(CASE WHEN COALESCE(v.importe, 0) >= 0
            THEN COALESCE(v.importe, 0) ELSE 0 END), 0) AS ventaBruta,
          COALESCE(SUM(COALESCE(v.importe, 0)), 0) AS ventaNeta,
          COUNT(DISTINCT v.idfol) AS tickets
        FROM Sucursales s
        LEFT JOIN VentasPorSucursal v ON v.suc = s.suc
        GROUP BY s.suc, s.nombre
        ORDER BY ventaNeta DESC;
        `,
        params,
      ),
      this.dataSource.query(
        `
        SELECT
          UPPER(LTRIM(RTRIM(a.SUC))) AS suc,
          COALESCE(SUM(COALESCE(${amountSql}, 0)), 0) AS ventaNeta,
          COUNT(DISTINCT LTRIM(RTRIM(a.IDFOL))) AS tickets
        ${baseFrom}
        ${whereSql}
        GROUP BY UPPER(LTRIM(RTRIM(a.SUC)))
        ORDER BY ventaNeta DESC;
        `,
        previousParams,
      ),
      this.dataSource.query(
        `
        SELECT
          ${trendDateSql} AS fecha,
          COALESCE(SUM(COALESCE(${amountSql}, 0)), 0) AS ventaNeta,
          COUNT(DISTINCT LTRIM(RTRIM(a.IDFOL))) AS tickets
        ${baseFrom}
        ${whereSql}
        GROUP BY CONVERT(DATE, pf.FCN)
        ORDER BY CONVERT(DATE, pf.FCN);
        `,
        params,
      ),
      this.dataSource.query(
        `
        WITH Base AS (
          SELECT
            LTRIM(RTRIM(a.IDFOL)) AS idfol,
            a.CLIEN AS clien,
            ${amountSql} AS importe
          ${baseFrom}
          ${whereSql}
        ), Folios AS (
          SELECT idfol, COALESCE(SUM(COALESCE(importe, 0)), 0) AS saldo
          FROM Base
          GROUP BY idfol
        )
        SELECT
          COALESCE(SUM(CASE WHEN COALESCE(importe, 0) >= 0
            THEN COALESCE(importe, 0) ELSE 0 END), 0) AS ventaBruta,
          COALESCE(SUM(CASE WHEN COALESCE(importe, 0) < 0
            THEN ABS(COALESCE(importe, 0)) ELSE 0 END), 0) AS devoluciones,
          COALESCE(SUM(COALESCE(importe, 0)), 0) AS ventaNeta,
          COUNT(DISTINCT CASE WHEN f.saldo > 0 THEN b.idfol END) AS tickets,
          COUNT(DISTINCT b.clien) AS clientes
        FROM Base b
        INNER JOIN Folios f ON f.idfol = b.idfol;
        `,
        previousParams,
      ),
    ]);

    const row = (summaryRows?.[0] ?? {}) as QueryRow;
    const ventaBruta = this.toNumber(row.ventaBruta);
    const devoluciones = this.toNumber(row.devoluciones);
    const ventaNeta = this.toNumber(row.ventaNeta);
    const tickets = this.toNumber(row.tickets);
    const previousRow = (previousSummaryRows?.[0] ?? {}) as QueryRow;
    const previousVentaNeta = this.toNumber(previousRow.ventaNeta);
    const crecimiento =
      previousVentaNeta === 0
        ? ventaNeta === 0
          ? 0
          : null
        : this.round2(
            ((ventaNeta - previousVentaNeta) / Math.abs(previousVentaNeta)) *
              100,
          );
    const previousBranches = new Map<
      string,
      { ventaNeta: number; tickets: number }
    >(
      (previousBranchRows ?? []).map((item: QueryRow) => [
        this.toText(item.suc) ?? '',
        {
          ventaNeta: this.toNumber(item.ventaNeta),
          tickets: this.toNumber(item.tickets),
        },
      ]),
    );
    const aggregateCordoba = (
      rows: QueryRow[],
    ): {
      suc: string;
      nombre: string;
      ventaBruta: number;
      ventaNeta: number;
      tickets: number;
    } =>
      rows.reduce<{
        suc: string;
        nombre: string;
        ventaBruta: number;
        ventaNeta: number;
        tickets: number;
      }>(
        (acc, item) => ({
          suc: 'CORDOBA',
          nombre: 'Córdoba',
          ventaBruta: acc.ventaBruta + this.toNumber(item.ventaBruta),
          ventaNeta: acc.ventaNeta + this.toNumber(item.ventaNeta),
          tickets: acc.tickets + this.toNumber(item.tickets),
        }),
        {
          suc: 'CORDOBA',
          nombre: 'Córdoba',
          ventaBruta: 0,
          ventaNeta: 0,
          tickets: 0,
        },
      );
    const rawBranchRows = ((branchRows ?? []) as QueryRow[]).filter(
      (item) => canViewAllBranches || allowedSucs.includes(this.normalize(item.suc)),
    );
    const cordobaRows = rawBranchRows.filter((item) =>
      SUCURSALES_CORDOBA.includes(this.normalize(item.suc)),
    );
    const displayBranchRows =
      suc === 'CORDOBA'
        ? [aggregateCordoba(cordobaRows)]
        : suc
          ? rawBranchRows.filter((item) => this.normalize(item.suc) === suc)
          : canViewAllBranches || this.canAccessSucursal('CORDOBA', allowedSucs)
            ? [...rawBranchRows, aggregateCordoba(cordobaRows)]
            : rawBranchRows;
    const previousCordoba = aggregateCordoba(
      (previousBranchRows ?? []).filter((item: QueryRow) =>
        SUCURSALES_CORDOBA.includes(this.normalize(item.suc)),
      ),
    );
    previousBranches.set('CORDOBA', {
      ventaNeta: previousCordoba.ventaNeta,
      tickets: previousCordoba.tickets,
    });

    const tendencia = this.completeTrend(
      desde,
      hasta,
      granularidad,
      trendRows ?? [],
    );

    return {
      ok: true,
      filtros: {
        desde: this.toSqlDate(desde),
        hasta: this.toSqlDate(hasta),
        suc: suc || null,
      },
      reglas: {
        fuenteImporte: 'PV_CTR_FOL_FORM.IMPD',
        fechaVenta: 'PV_CTR_FOL_FORM.FCN',
        formasPago: FORMAS_PAGO_VENTA,
        estadosExcluidos: ['ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA'],
        foliosExcepcionDF01: FOLIOS_EXCEPCION_DF01,
        creditoPendienteExcluido: true,
      },
      resumen: {
        ventaBruta,
        devoluciones,
        ventaNeta,
        tickets,
        clientes: this.toNumber(row.clientes),
        unidades: this.toNumber(
          (unitsRows?.[0] as QueryRow | undefined)?.unidades,
        ),
        ticketPromedio: tickets > 0 ? this.round2(ventaNeta / tickets) : 0,
      },
      comparativa: {
        periodoAnterior: {
          desde: this.toSqlDate(previousDesde),
          hasta: this.toSqlDate(previousHasta),
          ventaNeta: previousVentaNeta,
          tickets: this.toNumber(previousRow.tickets),
        },
        crecimientoPorcentual: crecimiento,
      },
      tendenciaGranularidad: granularidad,
      tendencia,
      productos: (productRows ?? []).map((item: QueryRow) => ({
        art: this.toText(item.art),
        upc: this.toText(item.upc),
        descripcion: this.toText(item.descripcion),
        unidades: this.toNumber(item.unidades),
        ventaNeta: this.toNumber(item.ventaNeta),
      })),
      sucursales: displayBranchRows.map((item: QueryRow) => {
        const sucursal = this.toText(item.suc) ?? '';
        const ventaSucursal = this.toNumber(item.ventaNeta);
        const anterior = previousBranches.get(sucursal);
        const ventaAnterior = anterior?.ventaNeta ?? 0;
        return {
          suc: sucursal || null,
          nombre: this.toText(item.nombre),
          ventaBruta: this.toNumber(item.ventaBruta),
          ventaNeta: ventaSucursal,
          tickets: this.toNumber(item.tickets),
          ventaNetaAnterior: ventaAnterior,
          ticketsAnteriores: anterior?.tickets ?? 0,
          crecimientoPorcentual:
            ventaAnterior === 0
              ? ventaSucursal === 0
                ? 0
                : null
              : this.round2(
                  ((ventaSucursal - ventaAnterior) / Math.abs(ventaAnterior)) *
                    100,
                ),
          participacionPorcentual:
            ventaNeta === 0
              ? 0
              : this.round2((ventaSucursal / Math.abs(ventaNeta)) * 100),
        };
      }),
    };
  }

  async getProyeccion(query: VentasProyeccionQueryDto, user: JwtPayload) {
    const anioObjetivo = Number(
      query.anioObjetivo ?? new Date().getUTCFullYear() + 1,
    );
    const requestedSuc = this.normalize(query.suc);
    const canViewAllBranches = await this.canViewAllBranches(user);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const puedeModificarPorcentajes = await this.canEditProjection(user);
    const savedConfig = await this.getProjectionConfig(anioObjetivo, suc);
    const crecimiento = savedConfig ?? {
      conservador: 0.05,
      base: 0.1,
      optimista: 0.15,
    };

    const desde = `${anioObjetivo - 3}-01-01`;
    // Incluimos el año objetivo para comparar la meta contra la venta real
    // disponible; si es un año futuro, simplemente regresará ceros.
    const hasta = `${anioObjetivo + 1}-01-01`;
    const params: unknown[] = [desde, hasta];
    const branchWhere = suc
      ? `AND ${this.branchSql(params, 'a.SUC', suc)}`
      : !canViewAllBranches && allowedSucs.length > 0
        ? `AND UPPER(LTRIM(RTRIM(a.SUC))) IN (${allowedSucs.map((_, i) => `@${params.length + i}`).join(', ')})`
        : '';
    if (!suc && !canViewAllBranches) params.push(...allowedSucs);
    const amountSql = `TRY_CONVERT(DECIMAL(18, 2), REPLACE(REPLACE(CONVERT(VARCHAR(50), pf.IMPD), '$', ''), ',', ''))`;
    const rows = await this.dataSource.query(
      `
      SELECT YEAR(CONVERT(DATE, pf.FCN)) AS anio,
             MONTH(CONVERT(DATE, pf.FCN)) AS mes,
             COALESCE(SUM(COALESCE(${amountSql}, 0)), 0) AS ventaNeta
      FROM dbo.PV_CTR_FOL_FORM pf
      INNER JOIN dbo.PV_CTR_FOL_ASVR a ON LTRIM(RTRIM(a.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))
      WHERE UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')
        AND UPPER(LTRIM(RTRIM(ISNULL(a.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})
        AND (UPPER(LTRIM(RTRIM(ISNULL(a.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA')
          OR (UPPER(LTRIM(RTRIM(a.SUC))) = 'DF01' AND LTRIM(RTRIM(a.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028')))
        AND pf.FCN >= @0
        AND pf.FCN < CONVERT(DATE, @1)
        ${branchWhere}
      GROUP BY YEAR(CONVERT(DATE, pf.FCN)), MONTH(CONVERT(DATE, pf.FCN))
      ORDER BY anio, mes;
      `,
      params,
    );
    const actuals = (rows ?? []).map((row: QueryRow) => ({
      anio: Number(row.anio),
      mes: Number(row.mes),
      ventaNeta: this.toNumber(row.ventaNeta),
    }));
    const byYearMonth = new Map<string, number>(
      actuals.map(
        (row) => [`${row.anio}-${row.mes}`, row.ventaNeta] as [string, number],
      ),
    );
    const seasonalYears = [anioObjetivo - 3, anioObjetivo - 2];
    const seasonalTotals = seasonalYears.map((year) =>
      seasonalMonths(year, byYearMonth),
    );
    const weights = Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      const shares = seasonalTotals
        .map((values) => {
          const total = values.reduce((sum, value) => sum + value, 0);
          return total > 0 ? values[month - 1] / total : 0;
        })
        .filter((value) => value > 0);
      return shares.length
        ? shares.reduce((sum, value) => sum + value, 0) / shares.length
        : 1 / 12;
    });
    const weightTotal = weights.reduce((sum, value) => sum + value, 0) || 1;
    const normalizedWeights = weights.map((value) => value / weightTotal);
    const lastActualYear = anioObjetivo - 1;
    const lastActual = actuals
      .filter((row) => row.anio === lastActualYear)
      .reduce((sum, row) => sum + row.ventaNeta, 0);
    const baseAnnual =
      lastActual > 0
        ? lastActual
        : seasonalTotals.flat().reduce((sum, value) => sum + value, 0) /
          Math.max(seasonalYears.length, 1);
    const scenarioTotals = {
      conservador: this.round2(baseAnnual * (1 + crecimiento.conservador)),
      base: this.round2(baseAnnual * (1 + crecimiento.base)),
      optimista: this.round2(baseAnnual * (1 + crecimiento.optimista)),
    };
    let ventaRealAcumulada = 0;
    let metaBaseAcumulada = 0;
    const meses = normalizedWeights.map((peso, index) => {
      const ventaReal = this.round2(
        byYearMonth.get(`${anioObjetivo}-${index + 1}`) ?? 0,
      );
      const metaBase = this.round2(scenarioTotals.base * peso);
      ventaRealAcumulada = this.round2(ventaRealAcumulada + ventaReal);
      metaBaseAcumulada = this.round2(metaBaseAcumulada + metaBase);
      return {
        mes: index + 1,
        etiqueta: this.monthName(index + 1),
        peso: this.round2(peso * 100) / 100,
        conservador: this.round2(scenarioTotals.conservador * peso),
        base: metaBase,
        optimista: this.round2(scenarioTotals.optimista * peso),
        ventaReal,
        diferenciaBase: this.round2(ventaReal - metaBase),
        ventaRealAcumulada,
        metaBaseAcumulada,
        diferenciaBaseAcumulada: this.round2(
          ventaRealAcumulada - metaBaseAcumulada,
        ),
        cumplimientoBaseAcumulado:
          metaBaseAcumulada === 0
            ? 0
            : this.round2((ventaRealAcumulada / metaBaseAcumulada) * 100),
      };
    });
    const desempenoSucursales = await this.getProjectionBranchPerformance(
      anioObjetivo,
      suc,
      canViewAllBranches,
      allowedSucs,
      crecimiento,
    );
    return {
      ok: true,
      filtros: { anioObjetivo, suc: suc || null },
      supuestos: crecimiento,
      cierreBaseAnterior: this.round2(baseAnnual),
      escenarios: scenarioTotals,
      ventaRealObjetivo: ventaRealAcumulada,
      diferenciaBase: this.round2(ventaRealAcumulada - scenarioTotals.base),
      cumplimientoBase:
        scenarioTotals.base === 0
          ? 0
          : this.round2((ventaRealAcumulada / scenarioTotals.base) * 100),
      historico: actuals,
      meses,
      permisos: {
        puedeModificarPorcentajes,
        rol: puedeModificarPorcentajes ? 'EDICION' : 'CONSULTA',
      },
      configuracionPorcentajes: crecimiento,
      sucursales: await this.getAuthorizedBranches(user),
      desempenoSucursales,
      reglas: {
        fuenteImporte: 'PV_CTR_FOL_FORM.IMPD',
        fechaVenta: 'PV_CTR_FOL_FORM.FCN',
        sucursalesExcluidas: SUCURSALES_EXCLUIDAS_ANALISIS,
        distribucion:
          'Promedio del peso mensual de los dos años históricos anteriores',
      },
    };
  }

  async saveProyeccionConfig(dto: VentasProyeccionConfigDto, user: JwtPayload) {
    if (!(await this.canEditProjection(user))) {
      throw new ForbiddenException(
        'Se requieren permisos de creación y actualización para modificar la proyección',
      );
    }
    const suc = this.normalize(dto.suc);
    if (!(await this.canViewAllBranches(user))) {
      const allowedSucs = await this.resolveAuthorizedSucs(user);
      if (!suc || !this.canAccessSucursal(suc, allowedSucs)) {
        throw new ForbiddenException('No autorizado para modificar esta sucursal');
      }
    }
    if (suc && SUCURSALES_EXCLUIDAS_ANALISIS.includes(suc)) {
      throw new BadRequestException(
        'La sucursal seleccionada está excluida del análisis',
      );
    }
    await this.ensureProjectionConfigTable();
    const values = [
      dto.anioObjetivo,
      suc,
      this.projectionRate(dto.crecimientoConservador, 0.05),
      this.projectionRate(dto.crecimientoBase, 0.1),
      this.projectionRate(dto.crecimientoOptimista, 0.15),
      String((user as any)?.username ?? ''),
    ];
    await this.dataSource.query(
      `MERGE dbo.VENTAS_PROYECCION_CONFIG AS target
       USING (SELECT @0 AS ANIO, @1 AS SUC) AS source
       ON target.ANIO = source.ANIO AND target.SUC = source.SUC
       WHEN MATCHED THEN UPDATE SET CONSERVADOR = @2, BASE = @3, OPTIMISTA = @4, ACTUALIZADO_POR = @5, ACTUALIZADO_EN = SYSUTCDATETIME()
       WHEN NOT MATCHED THEN INSERT (ANIO, SUC, CONSERVADOR, BASE, OPTIMISTA, ACTUALIZADO_POR)
       VALUES (@0, @1, @2, @3, @4, @5);`,
      values,
    );
    return {
      ok: true,
      anioObjetivo: dto.anioObjetivo,
      suc: suc || null,
      configuracionPorcentajes: {
        conservador: values[2],
        base: values[3],
        optimista: values[4],
      },
    };
  }

  private async canEditProjection(user: JwtPayload): Promise<boolean> {
    const permissions = await this.access.getEffectiveCrudPermissions(
      user,
      'MOD_VENTAS',
      'MOD_VENTAS',
      true,
    );
    return permissions.canCreate && permissions.canUpdate;
  }

  private async ensureProjectionConfigTable() {
    await this.dataSource.query(`
      IF OBJECT_ID('dbo.VENTAS_PROYECCION_CONFIG', 'U') IS NULL
      BEGIN
        CREATE TABLE dbo.VENTAS_PROYECCION_CONFIG (
          ANIO INT NOT NULL,
          SUC VARCHAR(20) NOT NULL CONSTRAINT DF_VENTAS_PROYECCION_CONFIG_SUC DEFAULT '',
          CONSERVADOR DECIMAL(9, 6) NOT NULL,
          BASE DECIMAL(9, 6) NOT NULL,
          OPTIMISTA DECIMAL(9, 6) NOT NULL,
          ACTUALIZADO_POR VARCHAR(120) NULL,
          ACTUALIZADO_EN DATETIME2 NOT NULL CONSTRAINT DF_VENTAS_PROYECCION_CONFIG_FECHA DEFAULT SYSUTCDATETIME(),
          CONSTRAINT PK_VENTAS_PROYECCION_CONFIG PRIMARY KEY (ANIO, SUC)
        );
      END
    `);
  }

  private async getProjectionConfig(anio: number, suc: string) {
    // Las consultas y exportaciones nunca deben crear objetos en la base.
    const [metadata] = await this.dataSource.query(
      "SELECT OBJECT_ID('dbo.VENTAS_PROYECCION_CONFIG', 'U') AS configId",
    );
    if (!metadata?.configId) return null;
    const rows = await this.dataSource.query(
      `SELECT TOP 1 CONSERVADOR, BASE, OPTIMISTA FROM dbo.VENTAS_PROYECCION_CONFIG WHERE ANIO = @0 AND SUC = @1`,
      [anio, suc],
    );
    const row = rows?.[0] as QueryRow | undefined;
    if (!row) return null;
    return {
      conservador: this.toNumber(row.CONSERVADOR),
      base: this.toNumber(row.BASE),
      optimista: this.toNumber(row.OPTIMISTA),
    };
  }

  async getAuthorizedBranches(user: JwtPayload) {
    const global = await this.canViewAllBranches(user);
    const allowed = global ? [] : await this.resolveAuthorizedSucs(user);
    return (await this.getProjectionBranches()).filter(
      (branch) => global || (branch.suc != null && this.canAccessSucursal(branch.suc, allowed)),
    );
  }

  private async getProjectionBranches() {
    const rows = await this.dataSource.query(`
      SELECT UPPER(LTRIM(RTRIM(SUC))) AS suc,
             MAX(NULLIF(LTRIM(RTRIM([DESC])), '')) AS nombre
      FROM dbo.DAT_SUC
      WHERE NULLIF(LTRIM(RTRIM(SUC)), '') IS NOT NULL
        AND UPPER(LTRIM(RTRIM(SUC))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})
      GROUP BY UPPER(LTRIM(RTRIM(SUC)))
      ORDER BY suc
    `);
    const branches = (rows ?? []).map((row: QueryRow) => ({
      suc: this.toText(row.suc),
      nombre: this.toText(row.nombre),
    }));
    return [...branches, { suc: 'CORDOBA', nombre: 'Córdoba' }];
  }

  private async getProjectionBranchPerformance(
    anioObjetivo: number,
    suc: string,
    canViewAllBranches: boolean,
    allowedSucs: string[],
    crecimiento: { base: number },
  ) {
    const params: unknown[] = [
      `${anioObjetivo - 3}-01-01`,
      `${anioObjetivo + 1}-01-01`,
    ];
    const branchWhere = suc
      ? `AND ${this.branchSql(params, 'a.SUC', suc)}`
      : !canViewAllBranches && allowedSucs.length > 0
        ? `AND UPPER(LTRIM(RTRIM(a.SUC))) IN (${allowedSucs.map((_, i) => `@${params.length + i}`).join(', ')})`
        : '';
    if (!suc && !canViewAllBranches) params.push(...allowedSucs);
    const amountSql = `TRY_CONVERT(DECIMAL(18, 2), REPLACE(REPLACE(CONVERT(VARCHAR(50), pf.IMPD), '$', ''), ',', ''))`;
    const rows = await this.dataSource.query(
      `SELECT UPPER(LTRIM(RTRIM(a.SUC))) AS suc,
              YEAR(CONVERT(DATE, pf.FCN)) AS anio,
              MONTH(CONVERT(DATE, pf.FCN)) AS mes,
              COALESCE(SUM(COALESCE(${amountSql}, 0)), 0) AS ventaNeta
       FROM dbo.PV_CTR_FOL_FORM pf
       INNER JOIN dbo.PV_CTR_FOL_ASVR a ON LTRIM(RTRIM(a.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))
       WHERE UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')
         AND UPPER(LTRIM(RTRIM(ISNULL(a.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})
         AND (UPPER(LTRIM(RTRIM(ISNULL(a.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA')
           OR (UPPER(LTRIM(RTRIM(a.SUC))) = 'DF01' AND LTRIM(RTRIM(a.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028')))
         AND pf.FCN >= @0 AND pf.FCN < CONVERT(DATE, @1)
         ${branchWhere}
       GROUP BY UPPER(LTRIM(RTRIM(a.SUC))), YEAR(CONVERT(DATE, pf.FCN)), MONTH(CONVERT(DATE, pf.FCN))`,
      params,
    );
    const names = new Map(
      (await this.getProjectionBranches()).map((item) => [
        item.suc,
        item.nombre,
      ]),
    );
    const grouped = new Map<string, Map<string, number>>();
    for (const row of rows ?? []) {
      const branch = this.toText(row.suc);
      if (!branch) continue;
      if (!grouped.has(branch)) grouped.set(branch, new Map());
      grouped
        .get(branch)!
        .set(
          `${Number(row.anio)}-${Number(row.mes)}`,
          this.toNumber(row.ventaNeta),
        );
    }
    const buildBranch = (branch: string, values: Map<string, number>) => {
      const seasonalYears = [anioObjetivo - 3, anioObjetivo - 2];
      const seasonal = seasonalYears.map((year) =>
        seasonalMonths(year, values),
      );
      const previousYear = valuesFromYear(values, anioObjetivo - 1);
      const previousTotal = previousYear.reduce((sum, value) => sum + value, 0);
      const seasonalAverage =
        seasonal.flat().reduce((sum, value) => sum + value, 0) /
        seasonalYears.length;
      const baseAnnual = previousTotal > 0 ? previousTotal : seasonalAverage;
      const metaBase = this.round2(baseAnnual * (1 + crecimiento.base));
      const ventaReal = this.round2(
        valuesFromYear(values, anioObjetivo).reduce(
          (sum, value) => sum + value,
          0,
        ),
      );
      return {
        suc: branch,
        nombre: names.get(branch) ?? '',
        metaBase,
        ventaReal,
        diferencia: this.round2(ventaReal - metaBase),
        cumplimiento:
          metaBase === 0 ? 0 : this.round2((ventaReal / metaBase) * 100),
      };
    };
    const cordobaValues = new Map<string, number>();
    for (const branch of SUCURSALES_CORDOBA) {
      for (const [period, value] of grouped.get(branch) ?? []) {
        cordobaValues.set(period, (cordobaValues.get(period) ?? 0) + value);
      }
    }
    const branchRows = [...grouped.entries()]
      .filter(([branch]) => !suc || suc === 'CORDOBA' || branch === suc)
      .map(([branch, values]) => buildBranch(branch, values));
    if (suc === 'CORDOBA') return [buildBranch('CORDOBA', cordobaValues)];
    if (!suc && (canViewAllBranches || this.canAccessSucursal('CORDOBA', allowedSucs))) {
      branchRows.push(buildBranch('CORDOBA', cordobaValues));
    }
    return branchRows.sort((a, b) => b.ventaReal - a.ventaReal);
  }

  async getControlVentas(query: VentasResumenQueryDto, user: JwtPayload) {
    const desde = this.parseDate(query.desde, 'desde');
    const hasta = this.parseDate(query.hasta, 'hasta');
    if (desde > hasta)
      throw new BadRequestException('desde no puede ser posterior a hasta');

    const canViewAllBranches = await this.canViewAllBranches(user);
    const requestedSuc = this.normalize(query.suc);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const amountSql = `TRY_CONVERT(DECIMAL(18, 2), REPLACE(REPLACE(CONVERT(VARCHAR(50), pf.IMPD), '$', ''), ',', ''))`;
    const formSql = "UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, ''))))";
    const baseFrom = `
      FROM dbo.PV_CTR_FOL_FORM pf
      INNER JOIN dbo.PV_CTR_FOL_ASVR a ON LTRIM(RTRIM(a.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))
      LEFT JOIN (
        SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS Cliente
        FROM dbo.FACT_CLIENT_SHP GROUP BY IDC
      ) cu ON cu.IDC = a.CLIEN
    `;
    const buildScope = (from: Date, to: Date) => {
      const params: unknown[] = [this.toSqlDate(from), this.toSqlDate(to)];
      const where: string[] = [
        `(${formSql} IN ('EFECTIVO', 'TRANSFERENCIA', 'CHEQUE', 'DEPOSITO 3RO') OR ${formSql} LIKE 'TARJETA%')`,
        `UPPER(LTRIM(RTRIM(ISNULL(a.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`,
        "(UPPER(LTRIM(RTRIM(ISNULL(a.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA') OR (UPPER(LTRIM(RTRIM(a.SUC))) = 'DF01' AND LTRIM(RTRIM(a.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028')))",
        'pf.FCN >= @0',
        'pf.FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))',
      ];
      if (suc) {
        this.addSucursalFilter(where, params, 'a.SUC', suc);
      } else if (!canViewAllBranches && allowedSucs.length > 0) {
        const placeholders = allowedSucs.map(
          (_, index) => `@${params.length + index}`,
        );
        where.push(
          `UPPER(LTRIM(RTRIM(a.SUC))) IN (${placeholders.join(', ')})`,
        );
        params.push(...allowedSucs);
      }
      if (query.clienteId?.trim()) {
        where.push(`CONVERT(VARCHAR(80), a.CLIEN) = @${params.length}`);
        params.push(query.clienteId.trim());
      } else if (query.cliente?.trim()) {
        where.push(
          `(CONVERT(VARCHAR(80), a.CLIEN) LIKE @${params.length} OR UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @${params.length})`,
        );
        params.push(`%${query.cliente.trim().toUpperCase()}%`);
      }
      return { whereSql: `WHERE ${where.join(' AND ')}`, params };
    };
    const periodExpression =
      this.normalize(query.granularidad || 'ANUAL') === 'ANUAL'
        ? 'CONVERT(VARCHAR(7), CONVERT(DATE, pf.FCN), 120)'
        : 'CONVERT(VARCHAR(10), CONVERT(DATE, pf.FCN), 23)';
    const selectBreakdown = `
      COALESCE(SUM(CASE WHEN ${formSql} = 'EFECTIVO' THEN COALESCE(${amountSql}, 0) ELSE 0 END), 0) AS efectivo,
      COALESCE(SUM(CASE WHEN ${formSql} = 'TRANSFERENCIA' THEN COALESCE(${amountSql}, 0) ELSE 0 END), 0) AS transferencia,
      COALESCE(SUM(CASE WHEN ${formSql} LIKE 'TARJETA%' THEN COALESCE(${amountSql}, 0) ELSE 0 END), 0) AS tarjeta,
      COALESCE(SUM(CASE WHEN ${formSql} = 'CHEQUE' THEN COALESCE(${amountSql}, 0) ELSE 0 END), 0) AS cheque,
      COALESCE(SUM(CASE WHEN ${formSql} = 'DEPOSITO 3RO' THEN COALESCE(${amountSql}, 0) ELSE 0 END), 0) AS deposito3ro,
      COALESCE(SUM(COALESCE(${amountSql}, 0)), 0) AS total
    `;
    const periodoScope = buildScope(desde, hasta);
    const periodoRows = await this.dataSource.query(
      `SELECT ${periodExpression} AS periodo, ${selectBreakdown} ${baseFrom} ${periodoScope.whereSql} GROUP BY ${periodExpression} ORDER BY ${periodExpression};`,
      periodoScope.params,
    );

    const todayText = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mexico_City',
    }).format(new Date());
    const currentYear = Number(todayText.slice(0, 4));
    const yearStart = new Date(`${currentYear}-01-01T00:00:00`);
    const selectedUntil =
      hasta < new Date(`${todayText}T00:00:00`)
        ? hasta
        : new Date(`${todayText}T00:00:00`);
    const acumuladoHasta =
      selectedUntil < yearStart ? yearStart : selectedUntil;
    const yearScope = buildScope(yearStart, acumuladoHasta);
    const yearRows = await this.dataSource.query(
      `SELECT CONVERT(VARCHAR(7), CONVERT(DATE, pf.FCN), 120) AS periodo, ${selectBreakdown} ${baseFrom} ${yearScope.whereSql} GROUP BY CONVERT(VARCHAR(7), CONVERT(DATE, pf.FCN), 120) ORDER BY periodo;`,
      yearScope.params,
    );
    const normalizeRow = (row: QueryRow) => ({
      periodo: this.toText(row.periodo),
      efectivo: this.toNumber(row.efectivo),
      transferencia: this.toNumber(row.transferencia),
      tarjeta: this.toNumber(row.tarjeta),
      cheque: this.toNumber(row.cheque),
      deposito3ro: this.toNumber(row.deposito3ro),
      total: this.toNumber(row.total),
    });
    return {
      periodo: periodoRows.map((row: QueryRow) => normalizeRow(row)),
      acumuladoAnual: yearRows.map((row: QueryRow) => normalizeRow(row)),
      anio: currentYear,
      acumuladoHasta: this.toSqlDate(acumuladoHasta),
      suc: suc || null,
    };
  }

  async getClientes(query: VentasResumenQueryDto, user: JwtPayload) {
    const desde = this.parseDate(query.desde, 'desde');
    const hasta = this.parseDate(query.hasta, 'hasta');

    if (desde > hasta) {
      throw new BadRequestException('desde no puede ser posterior a hasta');
    }

    const canViewAllBranches = await this.canViewAllBranches(user);
    const requestedSuc = this.normalize(query.suc);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);

    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }

    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');

    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const params: unknown[] = [this.toSqlDate(desde), this.toSqlDate(hasta)];
    const where: string[] = [
      "UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')",
      `UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`,
      "(UPPER(LTRIM(RTRIM(ISNULL(v.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA') OR (UPPER(LTRIM(RTRIM(v.SUC))) = 'DF01' AND LTRIM(RTRIM(v.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028'))) ",
      'pf.FCN >= @0',
      'pf.FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))',
    ];

    if (suc) {
      this.addSucursalFilter(where, params, 'v.SUC', suc);
    } else if (!canViewAllBranches && allowedSucs.length > 0) {
      const placeholders = allowedSucs.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`UPPER(LTRIM(RTRIM(v.SUC))) IN (${placeholders.join(', ')})`);
      params.push(...allowedSucs);
    }

    if (query.cliente?.trim()) {
      const clienteParam = params.length;
      where.push(
        `(CONVERT(VARCHAR(80), v.CLIEN) LIKE @${clienteParam} OR UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @${clienteParam})`,
      );
      params.push(`%${query.cliente.trim().toUpperCase()}%`);
    }

    const amountSql = `
      ISNULL(
        TRY_CONVERT(
          DECIMAL(18, 2),
          REPLACE(REPLACE(CONVERT(VARCHAR(50), pf.IMPD), '$', ''), ',', '')
        ),
        0
      )
    `;
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const rows = await this.dataSource.query(
      `
      WITH ClientesUnicos AS (
        SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS Cliente
        FROM dbo.FACT_CLIENT_SHP
        GROUP BY IDC
      ), Ventas AS (
        SELECT
          v.CLIEN AS idc,
          COALESCE(cu.Cliente, 'Sin nombre') AS cliente,
          UPPER(LTRIM(RTRIM(v.SUC))) AS suc,
          YEAR(TRY_CONVERT(DATE, pf.FCN)) AS anio,
          MONTH(TRY_CONVERT(DATE, pf.FCN)) AS mes,
          ${amountSql} AS importe,
          LTRIM(RTRIM(v.IDFOL)) AS idfol
        FROM dbo.PV_CTR_FOL_FORM pf
        INNER JOIN dbo.PV_CTR_FOL_ASVR v
        ON LTRIM(RTRIM(v.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))
        LEFT JOIN ClientesUnicos cu ON cu.IDC = v.CLIEN
        ${whereSql}
      )
      SELECT
        idc,
        cliente,
        suc,
        anio,
        mes,
        SUM(importe) AS ventaNeta,
        COUNT(DISTINCT idfol) AS tickets
      FROM Ventas
      WHERE mes IS NOT NULL
      GROUP BY idc, cliente, suc, anio, mes
      ORDER BY anio DESC, mes DESC, ventaNeta DESC, cliente
      OFFSET 0 ROWS FETCH NEXT 500 ROWS ONLY;
      `,
      params,
    );

    return {
      ok: true,
      filtros: {
        desde: this.toSqlDate(desde),
        hasta: this.toSqlDate(hasta),
        suc: suc || null,
        cliente: query.cliente?.trim() || null,
      },
      reglas: {
        fuenteImporte: 'PV_CTR_FOL_FORM.IMPD',
        fechaVenta: 'PV_CTR_FOL_FORM.FCN',
        formasPago: FORMAS_PAGO_VENTA,
        estadosExcluidos: ['ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA'],
        creditoPendienteExcluido: true,
      },
      clientes: (rows ?? []).map((item: QueryRow) => ({
        idc: this.toText(item.idc),
        cliente: this.toText(item.cliente) ?? 'Sin nombre',
        suc: this.toText(item.suc),
        anio: this.toNumber(item.anio),
        mes: this.toNumber(item.mes),
        ventaNeta: this.toNumber(item.ventaNeta),
        tickets: this.toNumber(item.tickets),
      })),
    };
  }

  async getRiesgoClientes(query: VentasResumenQueryDto, user: JwtPayload) {
    const desde = this.parseDate(query.desde, 'desde');
    const hasta = this.parseDate(query.hasta, 'hasta');
    if (desde > hasta)
      throw new BadRequestException('desde no puede ser posterior a hasta');

    const requestedSuc = this.normalize(query.suc);
    const canViewAllBranches = await this.canViewAllBranches(user);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }
    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const days = Math.floor((hasta.getTime() - desde.getTime()) / 86400000) + 1;
    const anteriorHasta = new Date(desde.getTime() - 86400000);
    const anteriorDesde = new Date(
      anteriorHasta.getTime() - (days - 1) * 86400000,
    );
    const historicoDesde = new Date(
      Date.UTC(
        desde.getUTCFullYear() - 2,
        desde.getUTCMonth(),
        desde.getUTCDate(),
      ),
    );
    const params: unknown[] = [
      this.toSqlDate(historicoDesde),
      this.toSqlDate(hasta),
      this.toSqlDate(desde),
      this.toSqlDate(hasta),
      this.toSqlDate(anteriorDesde),
      this.toSqlDate(anteriorHasta),
    ];
    const branchSql = suc
      ? `AND ${this.branchSql(params, 'v.SUC', suc)}`
      : !canViewAllBranches && allowedSucs.length > 0
        ? `AND UPPER(LTRIM(RTRIM(v.SUC))) IN (${allowedSucs.map((_, i) => `@${params.length + i}`).join(', ')})`
        : '';
    if (!suc && !canViewAllBranches) params.push(...allowedSucs);
    const amountSql = `ISNULL(TRY_CONVERT(DECIMAL(18, 2), REPLACE(REPLACE(CONVERT(VARCHAR(50), pf.IMPD), '$', ''), ',', '')), 0)`;
    const riesgoSucursalSql =
      suc === 'CORDOBA' ? "'CORDOBA'" : 'UPPER(LTRIM(RTRIM(v.SUC)))';
    const baseWhere = `
      UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE', 'TARJETA', 'TARJETA CREDITO', 'CREDITO', 'DEUDOR')
      AND UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})
      AND UPPER(LTRIM(RTRIM(ISNULL(v.AUT, '')))) NOT IN ('CR', 'PAD')
      AND (UPPER(LTRIM(RTRIM(ISNULL(v.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA'))
      AND TRY_CONVERT(DATE, pf.FCN) >= @0
      AND TRY_CONVERT(DATE, pf.FCN) < DATEADD(DAY, 1, CONVERT(DATE, @1))
      ${branchSql}`;
    const fromSql = `
      FROM dbo.PV_CTR_FOL_FORM pf
      INNER JOIN dbo.PV_CTR_FOL_ASVR v ON LTRIM(RTRIM(v.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))
      LEFT JOIN (SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS cliente FROM dbo.FACT_CLIENT_SHP GROUP BY IDC) cu ON cu.IDC = v.CLIEN
      WHERE ${baseWhere}`;
    const rows = await this.dataSource.query(
      `
      SELECT CONVERT(VARCHAR(80), v.CLIEN) AS idc,
        COALESCE(cu.cliente, 'Sin nombre') AS cliente,
         ${riesgoSucursalSql} AS suc,
        SUM(CASE WHEN TRY_CONVERT(DATE, pf.FCN) BETWEEN CONVERT(DATE, @2) AND CONVERT(DATE, @3) THEN ${amountSql} ELSE 0 END) AS actual,
        SUM(CASE WHEN TRY_CONVERT(DATE, pf.FCN) BETWEEN CONVERT(DATE, @4) AND CONVERT(DATE, @5) THEN ${amountSql} ELSE 0 END) AS anterior,
        SUM(CASE WHEN YEAR(TRY_CONVERT(DATE, pf.FCN)) = YEAR(CONVERT(DATE, @2)) - 1 THEN ${amountSql} ELSE 0 END) AS anioAnterior,
        SUM(CASE WHEN YEAR(TRY_CONVERT(DATE, pf.FCN)) = YEAR(CONVERT(DATE, @2)) - 2 THEN ${amountSql} ELSE 0 END) AS haceDosAnios,
        MAX(TRY_CONVERT(DATE, pf.FCN)) AS ultimaCompra,
        COUNT(DISTINCT LTRIM(RTRIM(v.IDFOL))) AS tickets
      ${fromSql}
       GROUP BY CONVERT(VARCHAR(80), v.CLIEN), COALESCE(cu.cliente, 'Sin nombre'), ${riesgoSucursalSql};
      `,
      params,
    );
    const monthlyRows = await this.dataSource.query(
      `
       SELECT CONVERT(VARCHAR(80), v.CLIEN) AS idc, ${riesgoSucursalSql} AS suc,
        CONVERT(VARCHAR(7), TRY_CONVERT(DATE, pf.FCN), 120) AS periodo,
        SUM(${amountSql}) AS importe
      ${fromSql}
       GROUP BY CONVERT(VARCHAR(80), v.CLIEN), ${riesgoSucursalSql}, CONVERT(VARCHAR(7), TRY_CONVERT(DATE, pf.FCN), 120);
      `,
      params,
    );
    const monthly = new Map<string, number[]>();
    for (const row of monthlyRows ?? []) {
      const key = `${this.toText(row.idc) ?? ''}|${this.toText(row.suc) ?? ''}`;
      const values = monthly.get(key) ?? [];
      values.push(this.toNumber(row.importe));
      monthly.set(key, values);
    }
    const now = new Date();
    const items = (rows ?? [])
      .map((row: QueryRow) => {
        const actual = this.round2(this.toNumber(row.actual));
        const anterior = this.round2(this.toNumber(row.anterior));
        const anioAnterior = this.round2(this.toNumber(row.anioAnterior));
        const haceDosAnios = this.round2(this.toNumber(row.haceDosAnios));
        const baseComparacion = anterior > 0 ? anterior : anioAnterior;
        const variacion =
          baseComparacion > 0
            ? this.round2((actual / baseComparacion - 1) * 100)
            : actual > 0
              ? 100
              : 0;
        const ultimaCompra = row.ultimaCompra
          ? new Date(String(row.ultimaCompra))
          : null;
        const diasSinCompra = ultimaCompra
          ? Math.max(
              0,
              Math.floor((now.getTime() - ultimaCompra.getTime()) / 86400000),
            )
          : null;
        const sinCompra = actual <= 0 && baseComparacion > 0;
        const nivel =
          sinCompra || variacion <= -50
            ? 'CRITICO'
            : variacion <= -25
              ? 'ALTO'
              : variacion <= -10
                ? 'MEDIO'
                : variacion >= 20
                  ? 'CRECIMIENTO'
                  : variacion > 0
                    ? 'RECUPERACION'
                    : 'ESTABLE';
        const perdida = this.round2(Math.max(baseComparacion - actual, 0));
        const key = `${this.toText(row.idc) ?? ''}|${this.toText(row.suc) ?? ''}`;
        const series = monthly.get(key) ?? [];
        const score = Math.min(
          100,
          Math.round(
            (sinCompra ? 60 : Math.max(0, -variacion)) +
              Math.min(30, (diasSinCompra ?? 0) / 3) +
              (series.length < 2 ? 10 : 0),
          ),
        );
        return {
          idc: this.toText(row.idc),
          cliente: this.toText(row.cliente) ?? 'Sin nombre',
          suc: this.toText(row.suc),
          actual,
          anterior,
          anioAnterior,
          haceDosAnios,
          variacion,
          perdida,
          ultimaCompra: ultimaCompra ? this.toSqlDate(ultimaCompra) : null,
          diasSinCompra,
          tickets: this.toNumber(row.tickets),
          nivel,
          score,
          serie: series,
          motivo: sinCompra
            ? 'Sin compra en el periodo seleccionado'
            : variacion <= -10
              ? 'Caída frente al periodo de comparación'
              : variacion >= 20
                ? 'Crecimiento relevante'
                : 'Comportamiento estable',
        };
      })
      .filter(
        (row) =>
          row.actual > 0 ||
          row.anterior > 0 ||
          row.anioAnterior > 0 ||
          row.haceDosAnios > 0,
      )
      .sort((a, b) => b.score - a.score || b.perdida - a.perdida);
    const summary = {
      total: items.length,
      criticos: items.filter((row) => row.nivel === 'CRITICO').length,
      altos: items.filter((row) => row.nivel === 'ALTO').length,
      medios: items.filter((row) => row.nivel === 'MEDIO').length,
      crecimiento: items.filter(
        (row) => row.nivel === 'CRECIMIENTO' || row.nivel === 'RECUPERACION',
      ).length,
      ventaEnRiesgo: this.round2(
        items
          .filter((row) => ['CRITICO', 'ALTO', 'MEDIO'].includes(row.nivel))
          .reduce((sum, row) => sum + row.perdida, 0),
      ),
      clientesSinCompra: items.filter(
        (row) => row.nivel === 'CRITICO' && row.actual <= 0,
      ).length,
    };
    return {
      ok: true,
      filtros: {
        desde: this.toSqlDate(desde),
        hasta: this.toSqlDate(hasta),
        suc: suc || null,
      },
      comparacion: {
        desde: this.toSqlDate(anteriorDesde),
        hasta: this.toSqlDate(anteriorHasta),
      },
      summary,
      clientes: items,
    };
  }

  async searchClientes(q: string, requestedSucursal: string, user: JwtPayload) {
    const search = String(q ?? '')
      .trim()
      .toUpperCase();
    if (search.length < 2) return { clientes: [] };
    const requestedSuc = this.normalize(requestedSucursal);
    const canViewAllBranches = await this.canViewAllBranches(user);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    )
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    const params: unknown[] = [`%${search}%`];
    const branchSql = suc
      ? `AND ${this.branchSql(params, 'v.SUC', suc)}`
      : !canViewAllBranches && allowedSucs.length > 0
        ? `AND UPPER(LTRIM(RTRIM(v.SUC))) IN (${allowedSucs.map((_, i) => `@${params.length + i}`).join(', ')})`
        : '';
    const excludedBranchSql = `AND UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`;
    if (!suc && !canViewAllBranches) params.push(...allowedSucs);
    const rows = await this.dataSource.query(
      `
      WITH ClientesUnicos AS (
        SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS Cliente
        FROM dbo.FACT_CLIENT_SHP GROUP BY IDC
      )
      SELECT TOP 30 CONVERT(VARCHAR(80), v.CLIEN) AS idc, cu.Cliente AS cliente
      FROM dbo.PV_CTR_FOL_ASVR v
      LEFT JOIN ClientesUnicos cu ON cu.IDC = v.CLIEN
      WHERE (CONVERT(VARCHAR(80), v.CLIEN) LIKE @0 OR UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @0)
        ${branchSql}
        ${excludedBranchSql}
      GROUP BY v.CLIEN, cu.Cliente
      ORDER BY CASE WHEN UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @0 THEN 0 ELSE 1 END, cliente;
    `,
      params,
    );
    return {
      clientes: (rows ?? []).map((row: QueryRow) => ({
        idc: this.toText(row.idc),
        cliente: this.toText(row.cliente) ?? 'Sin nombre',
      })),
    };
  }

  async searchProductos(
    q: string,
    requestedSucursal: string,
    user: JwtPayload,
  ) {
    const search = String(q ?? '')
      .trim()
      .toUpperCase();
    if (search.length < 2) return { productos: [] };
    const requestedSuc = this.normalize(requestedSucursal);
    const canViewAllBranches = await this.canViewAllBranches(user);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    )
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    const params: unknown[] = [`%${search}%`];
    const branchSql = suc
      ? `AND ${this.branchSql(params, 'v.SUC', suc)}`
      : !canViewAllBranches && allowedSucs.length > 0
        ? `AND UPPER(LTRIM(RTRIM(v.SUC))) IN (${allowedSucs.map((_, i) => `@${params.length + i}`).join(', ')})`
        : '';
    const excludedBranchSql = `AND UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`;
    if (!suc && !canViewAllBranches) params.push(...allowedSucs);
    const rows = await this.dataSource.query(
      `
      SELECT TOP 30
        NULLIF(LTRIM(RTRIM(l.ART)), '') AS art,
        NULLIF(LTRIM(RTRIM(l.UPC)), '') AS upc,
        NULLIF(LTRIM(RTRIM(l.DES)), '') AS descripcion
      FROM dbo.PV_TICKET_LOG l
      INNER JOIN dbo.PV_CTR_FOL_ASVR v ON LTRIM(RTRIM(v.IDFOL)) = LTRIM(RTRIM(l.IDFOL))
      WHERE (UPPER(LTRIM(RTRIM(COALESCE(l.ART, '')))) LIKE @0 OR UPPER(LTRIM(RTRIM(COALESCE(l.UPC, '')))) LIKE @0 OR UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) LIKE @0)
        AND UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) NOT LIKE '%ABONO A CREDITO%'
        ${branchSql}
        ${excludedBranchSql}
      GROUP BY l.ART, l.UPC, l.DES
      ORDER BY CASE WHEN UPPER(LTRIM(RTRIM(COALESCE(l.ART, '')))) LIKE @0 OR UPPER(LTRIM(RTRIM(COALESCE(l.UPC, '')))) LIKE @0 THEN 0 ELSE 1 END, descripcion;
    `,
      params,
    );
    return {
      productos: (rows ?? []).map((row: QueryRow) => {
        const art = this.toText(row.art);
        const upc = this.toText(row.upc);
        const descripcion = this.toText(row.descripcion) ?? 'Sin descripción';
        const tipo = art ? 'ART' : upc ? 'UPC' : 'DES';
        const valor = art ?? upc ?? descripcion;
        return { art, upc, descripcion, valorExacto: `${tipo}:${valor}` };
      }),
    };
  }

  async getMatrizClientes(query: VentasResumenQueryDto, user: JwtPayload) {
    const hasProducto = Boolean(query.productoId?.trim() || query.producto?.trim());
    const granularidad = this.normalize(query.granularidad || 'ANUAL');
    const comparar = this.parseComparisonYears(query.compararAnios);
    const requestedPeriodos = this.parseComparisonPeriods(query.periodos);
    const periodos = granularidad === 'ANUAL' ? requestedPeriodos : [];
    const excluirMeses = this.parseExcludedMonths(query.excluirMeses);
    let desde = this.parseDate(query.desde, 'desde');
    let hasta = this.parseDate(query.hasta, 'hasta');

    if (periodos.length > 0) {
      desde = new Date(
        Date.UTC(
          Math.min(...periodos.map((periodo) => Number(periodo.slice(0, 4)))),
          0,
          1,
        ),
      );
      const last = [...periodos].sort().at(-1)!;
      const year = Number(last.slice(0, 4));
      const month = Number(last.slice(5, 7));
      hasta = new Date(Date.UTC(year, month, 0));
    } else if (comparar.length > 0) {
      desde = new Date(Date.UTC(Math.min(...comparar), 0, 1));
      hasta = new Date(Date.UTC(Math.max(...comparar), 11, 31));
    }
    if (desde > hasta) {
      throw new BadRequestException('desde no puede ser posterior a hasta');
    }

    const canViewAllBranches = await this.canViewAllBranches(user);
    const requestedSuc = this.normalize(query.suc);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const cacheKey = JSON.stringify({
      usuario: user?.username ?? '',
      rol: (user as any)?.roleId ?? (user as any)?.IDROL ?? '',
      desde: this.toSqlDate(desde),
      hasta: this.toSqlDate(hasta),
      suc,
      cliente: query.cliente?.trim().toUpperCase() ?? '',
      clienteId: query.clienteId?.trim() ?? '',
      producto: query.producto?.trim().toUpperCase() ?? '',
      productoId: query.productoId?.trim().toUpperCase() ?? '',
      granularidad,
      comparar,
      periodos,
      excluirMeses,
    });
    const cached = this.matrizCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    this.matrizCache.delete(cacheKey);

    const params: unknown[] = [this.toSqlDate(desde), this.toSqlDate(hasta)];
    const where: string[] = [
      ...(!hasProducto ? ["UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')"] : []),
      `UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`,
      "(UPPER(LTRIM(RTRIM(ISNULL(v.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA') OR (UPPER(LTRIM(RTRIM(v.SUC))) = 'DF01' AND LTRIM(RTRIM(v.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028'))) ",
      'pf.FCN >= @0',
      'pf.FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))',
    ];
    if (suc) {
      this.addSucursalFilter(where, params, 'v.SUC', suc);
    } else if (!canViewAllBranches && allowedSucs.length > 0) {
      const placeholders = allowedSucs.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`UPPER(LTRIM(RTRIM(v.SUC))) IN (${placeholders.join(', ')})`);
      params.push(...allowedSucs);
    }
    if (query.clienteId?.trim()) {
      const clienteIdParam = params.length;
      where.push(`CONVERT(VARCHAR(80), v.CLIEN) = @${clienteIdParam}`);
      params.push(query.clienteId.trim());
    } else if (query.cliente?.trim()) {
      const clienteParam = params.length;
      where.push(
        `(CONVERT(VARCHAR(80), v.CLIEN) LIKE @${clienteParam} OR UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @${clienteParam})`,
      );
      params.push(`%${query.cliente.trim().toUpperCase()}%`);
    }
    if (hasProducto) {
      where.push(
        "UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) NOT LIKE '%ABONO A CREDITO%'",
      );
    }
    if (query.productoId?.trim()) {
      const [tipo, ...rawValue] = query.productoId
        .trim()
        .toUpperCase()
        .split(':');
      const productoValue = rawValue.join(':').trim();
      if (!productoValue || !['ART', 'UPC', 'DES'].includes(tipo))
        throw new BadRequestException('Identificador de producto inválido');
      const productoColumn =
        tipo === 'ART' ? 'l.ART' : tipo === 'UPC' ? 'l.UPC' : 'l.DES';
      const productoParam = params.length;
      where.push(
        `UPPER(LTRIM(RTRIM(COALESCE(${productoColumn}, '')))) = @${productoParam}`,
      );
      params.push(productoValue);
    } else if (query.producto?.trim()) {
      const productoParam = params.length;
      where.push(
        `(UPPER(LTRIM(RTRIM(COALESCE(l.ART, '')))) LIKE @${productoParam} OR UPPER(LTRIM(RTRIM(COALESCE(l.UPC, '')))) LIKE @${productoParam} OR UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) LIKE @${productoParam})`,
      );
      params.push(`%${query.producto!.trim().toUpperCase()}%`);
    }

    const fechaSql = 'TRY_CONVERT(DATE, pf.FCN)';
    const periodoSql =
      granularidad === 'ANUAL'
        ? `CONVERT(VARCHAR(7), ${fechaSql}, 120)`
        : `CONVERT(VARCHAR(10), ${fechaSql}, 23)`;
    if (periodos.length > 0) {
      const placeholders = periodos.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`${periodoSql} IN (${placeholders.join(', ')})`);
      params.push(...periodos);
    }
    if (excluirMeses.length > 0) {
      const placeholders = excluirMeses.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`MONTH(${fechaSql}) NOT IN (${placeholders.join(', ')})`);
      params.push(...excluirMeses);
    }
    const amountSql = `ISNULL(TRY_CONVERT(DECIMAL(18, 2), REPLACE(REPLACE(CONVERT(VARCHAR(50), ${hasProducto ? 'l.PVTAT' : 'pf.IMPD'}), '$', ''), ',', '')), 0)`;
    const unitsSql = hasProducto ? 'COALESCE(l.CTD, 0)' : '0';
    const sucSelectSql =
      suc === 'CORDOBA' ? "'CORDOBA'" : 'UPPER(LTRIM(RTRIM(v.SUC)))';
    const rows = await this.dataSource.query(
      `
      WITH ClientesUnicos AS (
        SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS Cliente
        FROM dbo.FACT_CLIENT_SHP
        GROUP BY IDC
      ), Ventas AS (
         SELECT v.CLIEN AS idc, COALESCE(cu.Cliente, 'Sin nombre') AS cliente,
           ${sucSelectSql} AS suc, ${periodoSql} AS periodo, ${amountSql} AS importe, ${unitsSql} AS unidades
        FROM ${hasProducto ? `(SELECT LTRIM(RTRIM(IDFOL)) AS IDFOL, MIN(FCN) AS FCN FROM dbo.PV_CTR_FOL_FORM WHERE UPPER(LTRIM(RTRIM(ISNULL(FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE') AND FCN >= @0 AND FCN < DATEADD(DAY, 1, CONVERT(DATE, @1)) GROUP BY LTRIM(RTRIM(IDFOL)))` : 'dbo.PV_CTR_FOL_FORM'} pf
        INNER JOIN dbo.PV_CTR_FOL_ASVR v
          ON ${hasProducto ? 'v.IDFOL = pf.IDFOL' : 'LTRIM(RTRIM(v.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))'}
        ${hasProducto ? 'INNER JOIN dbo.PV_TICKET_LOG l ON l.IDFOL = v.IDFOL' : ''}
        LEFT JOIN ClientesUnicos cu ON cu.IDC = v.CLIEN
        ${`WHERE ${where.join(' AND ')}`}
      )
         SELECT idc, cliente, suc, periodo, SUM(importe) AS importe, SUM(unidades) AS unidades
      FROM Ventas
      WHERE periodo IS NOT NULL
      GROUP BY idc, cliente, suc, periodo
      ORDER BY cliente, suc, periodo;
      `,
      params,
    );

    const columns = this.buildMatrixColumns(
      desde,
      hasta,
      granularidad,
      comparar,
      periodos,
      excluirMeses,
    );
    const columnMap = new Map(columns.map((column) => [column.sqlKey, column]));
    const rowMap = new Map<
      string,
      {
        idc: string | null;
        cliente: string;
        suc: string | null;
        valores: Record<string, number>;
        unidades: Record<string, number>;
        total: number;
        totalUnidades: number;
      }
    >();
    for (const item of rows ?? []) {
      const idc = this.toText(item.idc);
      const cliente = this.toText(item.cliente) ?? 'Sin nombre';
      const sucursal = this.toText(item.suc);
      const key = `${idc ?? ''}|${cliente}|${sucursal ?? ''}`;
      const target = rowMap.get(key) ?? {
        idc,
        cliente,
        suc: sucursal,
        valores: {},
        unidades: {},
        total: 0,
        totalUnidades: 0,
      };
      const period = this.toText(item.periodo);
      const importe = this.toNumber(item.importe);
      const unidades = this.toNumber(item.unidades);
      if (period) {
        const column = columnMap.get(period);
        if (column) {
          target.valores[column.key] = this.round2(
            (target.valores[column.key] ?? 0) + importe,
          );
          target.total = this.round2(target.total + importe);
          target.unidades[column.key] =
            (target.unidades[column.key] ?? 0) + unidades;
          target.totalUnidades += unidades;
        }
      }
      rowMap.set(key, target);
    }

    const result = {
      ok: true,
      filtros: {
        desde: this.toSqlDate(desde),
        hasta: this.toSqlDate(hasta),
        suc: suc || null,
        cliente: query.cliente?.trim() || null,
        clienteId: query.clienteId?.trim() || null,
        producto: query.producto?.trim() || null,
        productoId: query.productoId?.trim() || null,
        granularidad,
        compararAnios: comparar,
        periodos,
        excluirMeses,
      },
      columnas: columns.map(({ key, label }) => ({ key, label })),
      filas: [...rowMap.values()].sort((a, b) => b.total - a.total),
    };
    this.matrizCache.set(cacheKey, {
      expiresAt: Date.now() + 30_000,
      value: result,
    });
    if (this.matrizCache.size > 50) {
      const firstKey = this.matrizCache.keys().next().value;
      if (firstKey) this.matrizCache.delete(firstKey);
    }
    return result;
  }

  async getMatrizProductos(query: VentasResumenQueryDto, user: JwtPayload) {
    const granularidad = this.normalize(query.granularidad || 'ANUAL');
    const comparar = this.parseComparisonYears(query.compararAnios);
    const requestedPeriodos = this.parseComparisonPeriods(query.periodos);
    const periodos = granularidad === 'ANUAL' ? requestedPeriodos : [];
    const excluirMeses = this.parseExcludedMonths(query.excluirMeses);
    let desde = this.parseDate(query.desde, 'desde');
    let hasta = this.parseDate(query.hasta, 'hasta');
    if (periodos.length > 0) {
      desde = new Date(
        Date.UTC(
          Math.min(...periodos.map((periodo) => Number(periodo.slice(0, 4)))),
          0,
          1,
        ),
      );
      const last = [...periodos].sort().at(-1)!;
      const year = Number(last.slice(0, 4));
      const month = Number(last.slice(5, 7));
      hasta = new Date(Date.UTC(year, month, 0));
    } else if (comparar.length > 0) {
      desde = new Date(Date.UTC(Math.min(...comparar), 0, 1));
      hasta = new Date(Date.UTC(Math.max(...comparar), 11, 31));
    }
    if (desde > hasta)
      throw new BadRequestException('desde no puede ser posterior a hasta');

    const requestedSuc = this.normalize(query.suc);
    const canViewAllBranches = await this.canViewAllBranches(user);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }
    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const productCacheKey = JSON.stringify({
      tipo: 'productos',
      usuario: user?.username ?? '',
      rol: (user as any)?.roleId ?? (user as any)?.IDROL ?? '',
      desde: this.toSqlDate(desde),
      hasta: this.toSqlDate(hasta),
      suc,
      cliente: query.cliente?.trim().toUpperCase() ?? '',
      clienteId: query.clienteId?.trim() ?? '',
      producto: query.producto?.trim().toUpperCase() ?? '',
      productoId: query.productoId?.trim().toUpperCase() ?? '',
      granularidad,
      comparar,
      periodos,
      excluirMeses,
    });
    const cachedProducts = this.matrizProductosCache.get(productCacheKey);
    if (cachedProducts && cachedProducts.expiresAt > Date.now()) {
      return cachedProducts.value;
    }
    this.matrizProductosCache.delete(productCacheKey);

    const params: unknown[] = [this.toSqlDate(desde), this.toSqlDate(hasta)];
    const where: string[] = [
      "UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) NOT LIKE '%ABONO A CREDITO%'",
      `UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`,
      "(UPPER(LTRIM(RTRIM(ISNULL(v.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA') OR (UPPER(LTRIM(RTRIM(v.SUC))) = 'DF01' AND LTRIM(RTRIM(v.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028'))) ",
      'pf.FCN >= @0',
      'pf.FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))',
    ];
    if (suc) {
      this.addSucursalFilter(where, params, 'v.SUC', suc);
    } else if (!canViewAllBranches && allowedSucs.length > 0) {
      const placeholders = allowedSucs.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`UPPER(LTRIM(RTRIM(v.SUC))) IN (${placeholders.join(', ')})`);
      params.push(...allowedSucs);
    }
    if (query.clienteId?.trim()) {
      const clienteIdParam = params.length;
      where.push(`CONVERT(VARCHAR(80), v.CLIEN) = @${clienteIdParam}`);
      params.push(query.clienteId.trim());
    } else if (query.cliente?.trim()) {
      const clienteParam = params.length;
      where.push(
        `(CONVERT(VARCHAR(80), v.CLIEN) LIKE @${clienteParam} OR UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @${clienteParam})`,
      );
      params.push(`%${query.cliente.trim().toUpperCase()}%`);
    }
    if (query.productoId?.trim()) {
      const [tipo, ...rawValue] = query.productoId
        .trim()
        .toUpperCase()
        .split(':');
      const productoValue = rawValue.join(':').trim();
      if (!productoValue || !['ART', 'UPC', 'DES'].includes(tipo))
        throw new BadRequestException('Identificador de producto inválido');
      const productoColumn =
        tipo === 'ART' ? 'l.ART' : tipo === 'UPC' ? 'l.UPC' : 'l.DES';
      const productoParam = params.length;
      where.push(
        `UPPER(LTRIM(RTRIM(COALESCE(${productoColumn}, '')))) = @${productoParam}`,
      );
      params.push(productoValue);
    } else if (query.producto?.trim()) {
      const productoParam = params.length;
      where.push(
        `(UPPER(LTRIM(RTRIM(COALESCE(l.ART, '')))) LIKE @${productoParam} OR UPPER(LTRIM(RTRIM(COALESCE(l.UPC, '')))) LIKE @${productoParam} OR UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) LIKE @${productoParam})`,
      );
      params.push(`%${query.producto.trim().toUpperCase()}%`);
    }

    const fechaSql = 'TRY_CONVERT(DATE, pf.FCN)';
    const periodoSql =
      granularidad === 'ANUAL'
        ? `CONVERT(VARCHAR(7), ${fechaSql}, 120)`
        : `CONVERT(VARCHAR(10), ${fechaSql}, 23)`;
    if (periodos.length > 0) {
      const placeholders = periodos.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`${periodoSql} IN (${placeholders.join(', ')})`);
      params.push(...periodos);
    }
    if (excluirMeses.length > 0) {
      const placeholders = excluirMeses.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`MONTH(${fechaSql}) NOT IN (${placeholders.join(', ')})`);
      params.push(...excluirMeses);
    }
    const sucSelectSql =
      suc === 'CORDOBA' ? "'CORDOBA'" : 'UPPER(LTRIM(RTRIM(v.SUC)))';
    const rows = await this.dataSource.query(
      `
      WITH ClientesUnicos AS (
        SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS Cliente
        FROM dbo.FACT_CLIENT_SHP
        GROUP BY IDC
      )
      SELECT
        NULLIF(LTRIM(RTRIM(l.ART)), '') AS art,
        NULLIF(LTRIM(RTRIM(l.UPC)), '') AS upc,
        COALESCE(NULLIF(LTRIM(RTRIM(l.DES)), ''), NULLIF(LTRIM(RTRIM(l.ART)), ''), NULLIF(LTRIM(RTRIM(l.UPC)), ''), 'Sin descripción') AS descripcion,
        ${sucSelectSql} AS suc,
        ${periodoSql} AS periodo,
        COALESCE(SUM(COALESCE(l.CTD, 0)), 0) AS unidades,
        COALESCE(SUM(COALESCE(l.PVTAT, 0)), 0) AS ventaNeta
      FROM (SELECT LTRIM(RTRIM(IDFOL)) AS IDFOL, MIN(FCN) AS FCN
            FROM dbo.PV_CTR_FOL_FORM
            WHERE UPPER(LTRIM(RTRIM(ISNULL(FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')
              AND FCN >= @0 AND FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))
            GROUP BY LTRIM(RTRIM(IDFOL))) pf
      INNER JOIN dbo.PV_CTR_FOL_ASVR v ON v.IDFOL = pf.IDFOL
      INNER JOIN dbo.PV_TICKET_LOG l ON l.IDFOL = v.IDFOL
      LEFT JOIN ClientesUnicos cu ON cu.IDC = v.CLIEN
      WHERE ${where.join(' AND ')}
      GROUP BY l.ART, l.UPC, l.DES, ${sucSelectSql}, ${periodoSql};
      `,
      params,
    );
    const columns = this.buildMatrixColumns(
      desde,
      hasta,
      granularidad,
      comparar,
      periodos,
      excluirMeses,
    );
    const columnMap = new Map(columns.map((column) => [column.sqlKey, column]));
    const productMap = new Map<
      string,
      {
        art: string | null;
        upc: string | null;
        producto: string;
        suc: string | null;
        valores: Record<string, number>;
        unidades: Record<string, number>;
        totalVenta: number;
        totalUnidades: number;
      }
    >();
    for (const item of rows ?? []) {
      const art = this.toText(item.art);
      const upc = this.toText(item.upc);
      const producto = this.toText(item.descripcion) ?? 'Sin descripción';
      const sucursal = this.toText(item.suc);
      const key = `${art ?? ''}|${upc ?? ''}|${producto}|${sucursal ?? ''}`;
      const target = productMap.get(key) ?? {
        art,
        upc,
        producto,
        suc: sucursal,
        valores: {},
        unidades: {},
        totalVenta: 0,
        totalUnidades: 0,
      };
      const period = this.toText(item.periodo);
      const column = period ? columnMap.get(period) : undefined;
      if (column) {
        const venta = this.toNumber(item.ventaNeta);
        const unidades = this.toNumber(item.unidades);
        target.valores[column.key] = this.round2(
          (target.valores[column.key] ?? 0) + venta,
        );
        target.unidades[column.key] =
          (target.unidades[column.key] ?? 0) + unidades;
        target.totalVenta = this.round2(target.totalVenta + venta);
        target.totalUnidades += unidades;
      }
      productMap.set(key, target);
    }
    const result = {
      ok: true,
      filtros: {
        desde: this.toSqlDate(desde),
        hasta: this.toSqlDate(hasta),
        suc: suc || null,
        cliente: query.cliente?.trim() || null,
        clienteId: query.clienteId?.trim() || null,
        producto: query.producto?.trim() || null,
        productoId: query.productoId?.trim() || null,
        granularidad,
        compararAnios: comparar,
        periodos,
        excluirMeses,
      },
      columnas: columns.map(({ key, label }) => ({ key, label })),
      filas: [...productMap.values()].sort(
        (a, b) => b.totalVenta - a.totalVenta,
      ),
    };
    this.matrizProductosCache.set(productCacheKey, {
      expiresAt: Date.now() + 60_000,
      value: result,
    });
    if (this.matrizProductosCache.size > 30) {
      const firstKey = this.matrizProductosCache.keys().next().value;
      if (firstKey) this.matrizProductosCache.delete(firstKey);
    }
    return result;
  }

  async getDetalleProductosClientes(
    query: VentasResumenQueryDto,
    user: JwtPayload,
  ) {
    const desde = this.parseDate(query.desde, 'desde');
    const hasta = this.parseDate(query.hasta, 'hasta');
    if (desde > hasta)
      throw new BadRequestException('desde no puede ser posterior a hasta');
    const canViewAllBranches = await this.canViewAllBranches(user);
    const requestedSuc = this.normalize(query.suc);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    const suc = requestedSuc || (canViewAllBranches ? '' : allowedSucs.length === 1 ? allowedSucs[0] : '');
    if (!canViewAllBranches && requestedSuc && !this.canAccessSucursal(requestedSuc, allowedSucs))
      throw new ForbiddenException('No autorizado para consultar ventas de otra sucursal');
    if (!canViewAllBranches && !suc && allowedSucs.length === 0)
      throw new BadRequestException('No se pudo resolver la sucursal del usuario');

    const params: unknown[] = [this.toSqlDate(desde), this.toSqlDate(hasta)];
    const where: string[] = [
      "UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) NOT LIKE '%ABONO A CREDITO%'",
      `UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`,
      "(UPPER(LTRIM(RTRIM(ISNULL(v.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA') OR (UPPER(LTRIM(RTRIM(v.SUC))) = 'DF01' AND LTRIM(RTRIM(v.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028'))) ",
      'pf.FCN >= @0',
      'pf.FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))',
    ];
    if (suc) this.addSucursalFilter(where, params, 'v.SUC', suc);
    else if (!canViewAllBranches && allowedSucs.length > 0) {
      where.push(`UPPER(LTRIM(RTRIM(v.SUC))) IN (${allowedSucs.map((_, i) => `@${params.length + i}`).join(', ')})`);
      params.push(...allowedSucs);
    }
    if (query.clienteId?.trim()) {
      where.push(`CONVERT(VARCHAR(80), v.CLIEN) = @${params.length}`);
      params.push(query.clienteId.trim());
    } else if (query.cliente?.trim()) {
      where.push(`(CONVERT(VARCHAR(80), v.CLIEN) LIKE @${params.length} OR UPPER(LTRIM(RTRIM(COALESCE(cu.Cliente, '')))) LIKE @${params.length})`);
      params.push(`%${query.cliente.trim().toUpperCase()}%`);
    }
    if (query.productoId?.trim()) {
      const [tipo, ...raw] = query.productoId.trim().toUpperCase().split(':');
      const value = raw.join(':').trim();
      if (!value || !['ART', 'UPC', 'DES'].includes(tipo)) throw new BadRequestException('Identificador de producto inválido');
      const column = tipo === 'ART' ? 'l.ART' : tipo === 'UPC' ? 'l.UPC' : 'l.DES';
      where.push(`UPPER(LTRIM(RTRIM(COALESCE(${column}, '')))) = @${params.length}`);
      params.push(value);
    } else if (query.producto?.trim()) {
      where.push(`(UPPER(LTRIM(RTRIM(COALESCE(l.ART, '')))) LIKE @${params.length} OR UPPER(LTRIM(RTRIM(COALESCE(l.UPC, '')))) LIKE @${params.length} OR UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) LIKE @${params.length})`);
      params.push(`%${query.producto.trim().toUpperCase()}%`);
    }
    const fechaSql = 'TRY_CONVERT(DATE, pf.FCN)';
    const periodoSql = `CONVERT(VARCHAR(7), ${fechaSql}, 120)`;
    const periodos = this.parseComparisonPeriods(query.periodos);
    if (periodos.length > 0) {
      where.push(`${periodoSql} IN (${periodos.map((_, i) => `@${params.length + i}`).join(', ')})`);
      params.push(...periodos);
    }
    const excluirMeses = this.parseExcludedMonths(query.excluirMeses);
    if (excluirMeses.length > 0) {
      where.push(`MONTH(${fechaSql}) NOT IN (${excluirMeses.map((_, i) => `@${params.length + i}`).join(', ')})`);
      params.push(...excluirMeses);
    }
    const importeSql = `TRY_CONVERT(DECIMAL(18, 2), REPLACE(REPLACE(CONVERT(VARCHAR(50), l.PVTAT), '$', ''), ',', ''))`;
    const rows = await this.dataSource.query(
      `WITH ClientesUnicos AS (
         SELECT IDC, MAX(NULLIF(LTRIM(RTRIM(RazonSocialReceptor)), '')) AS Cliente
         FROM dbo.FACT_CLIENT_SHP GROUP BY IDC
       )
       SELECT ${periodoSql} AS periodo, LTRIM(RTRIM(v.IDFOL)) AS idfol, CONVERT(VARCHAR(80), v.CLIEN) AS idc,
         COALESCE(cu.Cliente, 'Sin nombre') AS cliente, UPPER(LTRIM(RTRIM(v.SUC))) AS suc,
         NULLIF(LTRIM(RTRIM(l.ART)), '') AS art, NULLIF(LTRIM(RTRIM(l.UPC)), '') AS upc,
         COALESCE(NULLIF(LTRIM(RTRIM(l.DES)), ''), NULLIF(LTRIM(RTRIM(l.ART)), ''), NULLIF(LTRIM(RTRIM(l.UPC)), ''), 'Sin descripción') AS producto,
         COALESCE(SUM(COALESCE(l.CTD, 0)), 0) AS unidades,
         COALESCE(SUM(COALESCE(${importeSql}, 0)), 0) AS importe,
         COUNT(DISTINCT LTRIM(RTRIM(pf.IDFOL))) AS folios
       FROM (SELECT LTRIM(RTRIM(IDFOL)) AS IDFOL, MIN(FCN) AS FCN
             FROM dbo.PV_CTR_FOL_FORM
             WHERE UPPER(LTRIM(RTRIM(ISNULL(FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')
               AND FCN >= @0 AND FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))
             GROUP BY LTRIM(RTRIM(IDFOL))) pf
       INNER JOIN dbo.PV_CTR_FOL_ASVR v ON v.IDFOL = pf.IDFOL
       INNER JOIN dbo.PV_TICKET_LOG l ON l.IDFOL = v.IDFOL
       LEFT JOIN ClientesUnicos cu ON cu.IDC = v.CLIEN
       WHERE ${where.join(' AND ')}
       GROUP BY ${periodoSql}, v.IDFOL, v.CLIEN, cu.Cliente, v.SUC, l.ART, l.UPC, l.DES
       ORDER BY ${periodoSql}, suc, cliente, unidades DESC;`,
      params,
    );
    return {
      ok: true,
      filtros: { desde: this.toSqlDate(desde), hasta: this.toSqlDate(hasta), suc: suc || null, cliente: query.cliente?.trim() || null, clienteId: query.clienteId?.trim() || null, producto: query.producto?.trim() || null, productoId: query.productoId?.trim() || null, periodos, excluirMeses },
      filas: (rows ?? []).map((row: QueryRow) => ({
        periodo: this.toText(row.periodo), idfol: this.toText(row.idfol), idc: this.toText(row.idc), cliente: this.toText(row.cliente) ?? 'Sin nombre', suc: this.toText(row.suc), art: this.toText(row.art), upc: this.toText(row.upc), producto: this.toText(row.producto) ?? 'Sin descripción', unidades: this.toNumber(row.unidades), importe: this.toNumber(row.importe), folios: this.toNumber(row.folios),
      })),
    };
  }

  async getRendimientoProductos(
    query: VentasResumenQueryDto,
    user: JwtPayload,
  ) {
    const desde = this.parseDate(query.desde, 'desde');
    const hasta = this.parseDate(query.hasta, 'hasta');
    if (desde > hasta)
      throw new BadRequestException('desde no puede ser posterior a hasta');

    const days = Math.floor((hasta.getTime() - desde.getTime()) / 86400000) + 1;
    if (days > 366)
      throw new BadRequestException(
        'El periodo máximo de consulta es de 366 días',
      );

    const requestedSuc = this.normalize(query.suc);
    const canViewAllBranches = await this.canViewAllBranches(user);
    const allowedSucs = canViewAllBranches
      ? []
      : await this.resolveAuthorizedSucs(user);
    const suc =
      requestedSuc ||
      (canViewAllBranches
        ? ''
        : allowedSucs.length === 1
          ? allowedSucs[0]
          : '');
    if (
      !canViewAllBranches &&
      requestedSuc &&
      !this.canAccessSucursal(requestedSuc, allowedSucs)
    ) {
      throw new ForbiddenException(
        'No autorizado para consultar ventas de otra sucursal',
      );
    }
    if (!canViewAllBranches && !suc && allowedSucs.length === 0) {
      throw new BadRequestException(
        'No se pudo resolver la sucursal del usuario',
      );
    }

    const previousHasta = new Date(desde.getTime() - 86400000);
    const previousDesde = new Date(
      previousHasta.getTime() - (days - 1) * 86400000,
    );

    const buildWhere = (start: Date, end: Date) => {
      const params: unknown[] = [this.toSqlDate(start), this.toSqlDate(end)];
      const where: string[] = [
        "UPPER(LTRIM(RTRIM(ISNULL(pf.FORM, '')))) IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')",
        "UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) NOT LIKE '%ABONO A CREDITO%'",
        `UPPER(LTRIM(RTRIM(ISNULL(v.SUC, '')))) NOT IN (${SUCURSALES_EXCLUIDAS_SQL})`,
        "(UPPER(LTRIM(RTRIM(ISNULL(v.ESTA, '')))) NOT IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA') OR (UPPER(LTRIM(RTRIM(v.SUC))) = 'DF01' AND LTRIM(RTRIM(v.IDFOL)) IN ('DF01-20260717-CA-0039', 'DF01-20260810-CA-0046', 'DF01-20260529-VF-0040', 'DF01-20260516-VF-0049', 'DF01-20260814-CA-0028'))) ",
        'pf.FCN >= @0',
        'pf.FCN < DATEADD(DAY, 1, CONVERT(DATE, @1))',
      ];
      if (suc) {
        this.addSucursalFilter(where, params, 'v.SUC', suc);
      } else if (!canViewAllBranches && allowedSucs.length > 0) {
        const placeholders = allowedSucs.map(
          (_, index) => `@${params.length + index}`,
        );
        where.push(
          `UPPER(LTRIM(RTRIM(v.SUC))) IN (${placeholders.join(', ')})`,
        );
        params.push(...allowedSucs);
      }
      if (query.productoId?.trim()) {
        const [tipo, ...rawValue] = query.productoId
          .trim()
          .toUpperCase()
          .split(':');
        const value = rawValue.join(':').trim();
        if (!value || !['ART', 'UPC', 'DES'].includes(tipo))
          throw new BadRequestException('Identificador de producto inválido');
        const column =
          tipo === 'ART' ? 'l.ART' : tipo === 'UPC' ? 'l.UPC' : 'l.DES';
        where.push(
          `UPPER(LTRIM(RTRIM(COALESCE(${column}, '')))) = @${params.length}`,
        );
        params.push(value);
      } else if (query.producto?.trim()) {
        where.push(
          `(UPPER(LTRIM(RTRIM(COALESCE(l.ART, '')))) LIKE @${params.length} OR UPPER(LTRIM(RTRIM(COALESCE(l.UPC, '')))) LIKE @${params.length} OR UPPER(LTRIM(RTRIM(COALESCE(l.DES, '')))) LIKE @${params.length})`,
        );
        params.push(`%${query.producto.trim().toUpperCase()}%`);
      }
      return { where: where.join(' AND '), params };
    };

    const queryPeriod = async (start: Date, end: Date) => {
      const built = buildWhere(start, end);
      const rows = await this.dataSource.query(
        `
        SELECT
          NULLIF(LTRIM(RTRIM(l.ART)), '') AS art,
          NULLIF(LTRIM(RTRIM(l.UPC)), '') AS upc,
          COALESCE(NULLIF(LTRIM(RTRIM(l.DES)), ''), NULLIF(LTRIM(RTRIM(l.ART)), ''), NULLIF(LTRIM(RTRIM(l.UPC)), ''), 'Sin descripción') AS producto,
          UPPER(LTRIM(RTRIM(v.SUC))) AS suc,
          COALESCE(SUM(COALESCE(l.CTD, 0)), 0) AS unidades,
          COALESCE(SUM(COALESCE(l.PVTAT, 0)), 0) AS ventaNeta,
          COALESCE(SUM(CASE WHEN a.CTOP IS NOT NULL THEN COALESCE(l.CTD, 0) * TRY_CONVERT(DECIMAL(18, 4), a.CTOP) ELSE 0 END), 0) AS costoTotal,
          MAX(CASE WHEN a.CTOP IS NOT NULL THEN TRY_CONVERT(DECIMAL(18, 4), a.CTOP) ELSE NULL END) AS costoUnitario,
          MAX(CASE WHEN a.CTOP IS NOT NULL THEN 1 ELSE 0 END) AS costoDisponible
        FROM dbo.PV_CTR_FOL_FORM pf
        INNER JOIN dbo.PV_CTR_FOL_ASVR v ON LTRIM(RTRIM(v.IDFOL)) = LTRIM(RTRIM(pf.IDFOL))
        INNER JOIN dbo.PV_TICKET_LOG l ON LTRIM(RTRIM(l.IDFOL)) = LTRIM(RTRIM(v.IDFOL))
        LEFT JOIN dbo.DAT_ART a ON UPPER(LTRIM(RTRIM(a.SUC))) = UPPER(LTRIM(RTRIM(v.SUC))) AND LTRIM(RTRIM(a.ART)) = LTRIM(RTRIM(l.ART))
        WHERE ${built.where}
        GROUP BY l.ART, l.UPC, l.DES, UPPER(LTRIM(RTRIM(v.SUC)));
        `,
        built.params,
      );
      return rows ?? [];
    };

    const [currentRows, previousRows] = await Promise.all([
      queryPeriod(desde, hasta),
      queryPeriod(previousDesde, previousHasta),
    ]);
    type ProductMetric = {
      art: string | null;
      upc: string | null;
      producto: string;
      suc: string | null;
      unidades: number;
      ventaNeta: number;
      costoTotal: number;
      costoUnitario: number | null;
      costoDisponible: boolean;
    };
    const toMetric = (row: QueryRow): ProductMetric => ({
      art: this.toText(row.art),
      upc: this.toText(row.upc),
      producto: this.toText(row.producto) ?? 'Sin descripción',
      suc: this.toText(row.suc),
      unidades: this.toNumber(row.unidades),
      ventaNeta: this.toNumber(row.ventaNeta),
      costoTotal: this.toNumber(row.costoTotal),
      costoUnitario:
        row.costoUnitario == null ? null : this.toNumber(row.costoUnitario),
      costoDisponible: this.toNumber(row.costoDisponible) > 0,
    });
    const keyOf = (row: ProductMetric) =>
      `${row.art ?? ''}|${row.upc ?? ''}|${row.producto}|${row.suc ?? ''}`;
    const previous = new Map<string, ProductMetric>(
      previousRows.map((row) => {
        const metric = toMetric(row);
        return [keyOf(metric), metric] as [string, ProductMetric];
      }),
    );
    const current = new Map<string, ProductMetric>(
      currentRows.map((row) => {
        const metric = toMetric(row);
        return [keyOf(metric), metric] as [string, ProductMetric];
      }),
    );
    const filas = [...new Set([...current.keys(), ...previous.keys()])]
      .map((key) => {
        const metric = current.get(key) ?? {
          ...(previous.get(key) as ProductMetric),
          unidades: 0,
          ventaNeta: 0,
          costoTotal: 0,
        };
        const old = previous.get(keyOf(metric));
        const utilidad = metric.ventaNeta - metric.costoTotal;
        const ventaAnterior = old?.ventaNeta ?? 0;
        const utilidadAnterior = old ? old.ventaNeta - old.costoTotal : 0;
        const variacionVenta =
          ventaAnterior === 0
            ? metric.ventaNeta > 0
              ? 100
              : 0
            : ((metric.ventaNeta - ventaAnterior) / Math.abs(ventaAnterior)) *
              100;
        const variacionUtilidad =
          utilidadAnterior === 0
            ? utilidad > 0
              ? 100
              : 0
            : ((utilidad - utilidadAnterior) / Math.abs(utilidadAnterior)) *
              100;
        return {
          ...metric,
          utilidad: this.round2(utilidad),
          margen:
            metric.ventaNeta === 0
              ? 0
              : this.round2((utilidad / metric.ventaNeta) * 100),
          precioPromedio:
            metric.unidades === 0
              ? 0
              : this.round2(metric.ventaNeta / metric.unidades),
          unidadesAnterior: old?.unidades ?? 0,
          ventaAnterior: this.round2(ventaAnterior),
          utilidadAnterior: this.round2(utilidadAnterior),
          variacionVenta: this.round2(variacionVenta),
          variacionUtilidad: this.round2(variacionUtilidad),
          estado:
            variacionVenta >= 10
              ? 'ALZA'
              : variacionVenta <= -10
                ? 'BAJA'
                : 'ESTABLE',
        };
      })
      .sort((a, b) => b.ventaNeta - a.ventaNeta);
    const resumen = filas.reduce(
      (acc, row) => {
        acc.ventaNeta += row.ventaNeta;
        acc.unidades += row.unidades;
        acc.costoTotal += row.costoTotal;
        if (row.costoDisponible) acc.productosConCosto += 1;
        if (row.estado === 'ALZA') acc.alza += 1;
        if (row.estado === 'BAJA') acc.baja += 1;
        return acc;
      },
      {
        ventaNeta: 0,
        unidades: 0,
        costoTotal: 0,
        productosConCosto: 0,
        alza: 0,
        baja: 0,
      },
    );
    const utilidad = resumen.ventaNeta - resumen.costoTotal;
    return {
      ok: true,
      filtros: {
        desde: this.toSqlDate(desde),
        hasta: this.toSqlDate(hasta),
        suc: suc || null,
        producto: query.producto?.trim() || null,
        productoId: query.productoId?.trim() || null,
      },
      resumen: {
        productos: filas.length,
        unidades: this.round2(resumen.unidades),
        ventaNeta: this.round2(resumen.ventaNeta),
        costoTotal: this.round2(resumen.costoTotal),
        utilidad: this.round2(utilidad),
        margen:
          resumen.ventaNeta === 0
            ? 0
            : this.round2((utilidad / resumen.ventaNeta) * 100),
        productosConCosto: resumen.productosConCosto,
        alza: resumen.alza,
        baja: resumen.baja,
      },
      filas,
    };
  }

  private parseComparisonYears(value?: string): number[] {
    if (!value?.trim()) return [];
    const years = value.split(',').map((item) => Number(item.trim()));
    if (
      years.length < 2 ||
      years.some(
        (year) => !Number.isInteger(year) || year < 2000 || year > 2100,
      )
    ) {
      throw new BadRequestException(
        'compararAnios debe tener dos o más años válidos separados por coma',
      );
    }
    return [...new Set(years)].sort((a, b) => a - b);
  }

  private parseComparisonPeriods(value?: string): string[] {
    if (!value?.trim()) return [];
    const periods = value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (
      periods.length === 0 ||
      periods.some((period) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
    ) {
      throw new BadRequestException(
        'periodos debe contener valores YYYY-MM separados por coma',
      );
    }
    return [...new Set(periods)];
  }

  private parseExcludedMonths(value?: string): number[] {
    if (!value?.trim()) return [];
    const months = value.split(',').map((item) => Number(item.trim()));
    if (
      months.some(
        (month) => !Number.isInteger(month) || month < 1 || month > 12,
      )
    ) {
      throw new BadRequestException(
        'excluirMeses debe contener meses del 1 al 12 separados por coma',
      );
    }
    return [...new Set(months)].sort((a, b) => a - b);
  }

  private buildMatrixColumns(
    desde: Date,
    hasta: Date,
    granularidad: string,
    years: number[],
    periodos: string[] = [],
    excluirMeses: number[] = [],
  ) {
    const columns: Array<{ key: string; label: string; sqlKey: string }> = [];
    const monthNames = [
      'Enero',
      'Febrero',
      'Marzo',
      'Abril',
      'Mayo',
      'Junio',
      'Julio',
      'Agosto',
      'Septiembre',
      'Octubre',
      'Noviembre',
      'Diciembre',
    ];
    if (granularidad === 'ANUAL' && periodos.length > 0) {
      for (const sqlKey of periodos) {
        const month = Number(sqlKey.slice(5, 7));
        if (!excluirMeses.includes(month))
          columns.push({
            key: sqlKey,
            sqlKey,
            label: `${monthNames[month - 1]} ${sqlKey.slice(0, 4)}`,
          });
      }
      return columns;
    }
    if (granularidad === 'ANUAL' && years.length > 1) {
      for (let month = 1; month <= 12; month += 1) {
        if (excluirMeses.includes(month)) continue;
        for (const year of years) {
          const sqlKey = `${year}-${String(month).padStart(2, '0')}`;
          columns.push({
            key: sqlKey,
            sqlKey,
            label: `${monthNames[month - 1]} ${year}`,
          });
        }
      }
      return columns;
    }
    if (granularidad === 'ANUAL') {
      const cursor = new Date(desde);
      cursor.setUTCDate(1);
      while (cursor <= hasta) {
        if (!excluirMeses.includes(cursor.getUTCMonth() + 1)) {
          const sqlKey = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`;
          columns.push({
            key: sqlKey,
            sqlKey,
            label: `${monthNames[cursor.getUTCMonth()]} ${cursor.getUTCFullYear()}`,
          });
        }
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      }
      return columns;
    }
    const cursor = new Date(desde);
    const weekdayNames = [
      'Domingo',
      'Lunes',
      'Martes',
      'Miércoles',
      'Jueves',
      'Viernes',
      'Sábado',
    ];
    while (cursor <= hasta) {
      const sqlKey = cursor.toISOString().slice(0, 10);
      const monthName = monthNames[cursor.getUTCMonth()].toLowerCase();
      const day = cursor.getUTCDate();
      const label =
        granularidad === 'SEMANAL'
          ? `${weekdayNames[cursor.getUTCDay()]} ${day} de ${monthName}`
          : granularidad === 'DIARIO'
            ? `${day} de ${monthName} de ${cursor.getUTCFullYear()}`
            : `${day} de ${monthName}`;
      columns.push({ key: sqlKey, sqlKey, label });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return columns;
  }

  private async canViewAllBranches(user: JwtPayload): Promise<boolean> {
    return this.access.hasExplicitFrontTotal(user.sub ?? user.idUsuario, user.roleId);
  }

  private async resolveAuthorizedSucs(user: JwtPayload): Promise<string[]> {
    const username = this.normalize(user?.username);
    if (!username) throw new ForbiddenException('Usuario sin sucursales autorizadas para ventas');

    const rows = await this.dataSource.query(
      `
      SELECT DISTINCT UPPER(LTRIM(RTRIM(SUC))) AS SUC
      FROM dbo.USR_MOD_SUC
      WHERE UPPER(LTRIM(RTRIM(USUARIO))) = UPPER(@0)
        AND ACTIVO = 1
        AND UPPER(LTRIM(RTRIM(MODULO))) = 'MOD_VENTAS'
      ORDER BY SUC;
      `,
      [username],
    );

    const sucs = (rows ?? [])
      .map((row: QueryRow) => this.normalize(row.SUC))
      .filter(Boolean);
    const fallback = this.normalize(user?.suc);
    const assignedSucs = sucs.length ? sucs.filter((s: string) => s !== '000') : fallback && fallback !== '000' ? [fallback] : [];
    if (!assignedSucs.length) {
      throw new ForbiddenException('Usuario sin sucursales autorizadas para ventas');
    }
    return assignedSucs;
  }

  private normalize(value: unknown): string {
    return String(value ?? '')
      .trim()
      .toUpperCase();
  }

  private addSucursalFilter(
    where: string[],
    params: unknown[],
    column: string,
    suc: string,
  ): void {
    if (!suc) return;
    const normalizedColumn = `UPPER(LTRIM(RTRIM(${column})))`;
    if (suc === 'CORDOBA') {
      const placeholders = SUCURSALES_CORDOBA.map(
        (_, index) => `@${params.length + index}`,
      );
      where.push(`${normalizedColumn} IN (${placeholders.join(', ')})`);
      params.push(...SUCURSALES_CORDOBA);
      return;
    }
    where.push(`${normalizedColumn} = @${params.length}`);
    params.push(suc);
  }

  private canAccessSucursal(requested: string, allowed: string[]): boolean {
    if (requested !== 'CORDOBA') return allowed.includes(requested);
    return SUCURSALES_CORDOBA.every((suc) => allowed.includes(suc));
  }

  private branchSql(params: unknown[], column: string, suc: string): string {
    if (!suc) return '';
    const normalizedColumn = `UPPER(LTRIM(RTRIM(${column})))`;
    if (suc === 'CORDOBA') {
      const placeholders = SUCURSALES_CORDOBA.map(
        (_, index) => `@${params.length + index}`,
      );
      params.push(...SUCURSALES_CORDOBA);
      return `${normalizedColumn} IN (${placeholders.join(', ')})`;
    }
    const index = params.length;
    params.push(suc);
    return `${normalizedColumn} = @${index}`;
  }

  private completeTrend(
    desde: Date,
    hasta: Date,
    granularidad: string,
    rows: QueryRow[],
  ): Array<{ fecha: string; ventaNeta: number; tickets: number }> {
    const values = new Map<string, { ventaNeta: number; tickets: number }>();
    for (const row of rows) {
      const fecha = this.toText(row.fecha);
      if (!fecha) continue;
      values.set(fecha, {
        ventaNeta: this.toNumber(row.ventaNeta),
        tickets: this.toNumber(row.tickets),
      });
    }

    const keys: string[] = [];
    if (granularidad === 'MENSUAL') {
      const cursor = new Date(
        Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth(), 1),
      );
      const fin = new Date(
        Date.UTC(hasta.getUTCFullYear(), hasta.getUTCMonth(), 1),
      );
      while (cursor <= fin) {
        keys.push(cursor.toISOString().slice(0, 7));
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      }
    } else if (granularidad === 'ANUAL') {
      for (
        let year = desde.getUTCFullYear();
        year <= hasta.getUTCFullYear();
        year += 1
      ) {
        keys.push(String(year));
      }
    } else if (granularidad === 'DIARIO') {
      const cursor = new Date(desde);
      while (cursor <= hasta) {
        keys.push(cursor.toISOString().slice(0, 10));
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    } else {
      const cursor = new Date(desde);
      const epoch = Date.UTC(1970, 0, 1);
      const offset = Math.floor((cursor.getTime() - epoch) / 86400000 / 7) * 7;
      cursor.setTime(epoch + offset * 86400000);
      while (cursor <= hasta) {
        keys.push(cursor.toISOString().slice(0, 10));
        cursor.setUTCDate(cursor.getUTCDate() + 7);
      }
    }

    return keys.map((fecha) => ({
      fecha,
      ventaNeta: values.get(fecha)?.ventaNeta ?? 0,
      tickets: values.get(fecha)?.tickets ?? 0,
    }));
  }

  private parseDate(value: string, field: string): Date {
    const match = /^\d{4}-\d{2}-\d{2}$/.exec(value);
    if (!match) {
      throw new BadRequestException(`${field} debe tener formato YYYY-MM-DD`);
    }
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new BadRequestException(`${field} no contiene una fecha válida`);
    }
    return date;
  }

  private toSqlDate(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private toNumber(value: unknown): number {
    const number = Number(value ?? 0);
    return Number.isFinite(number) ? this.round2(number) : 0;
  }

  private toText(value: unknown): string | null {
    const text = String(value ?? '').trim();
    return text || null;
  }

  private round2(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private projectionRate(value: number | undefined, fallback: number): number {
    const rate = Number(value ?? fallback);
    if (!Number.isFinite(rate) || rate < -1 || rate > 5) {
      throw new BadRequestException(
        'Los crecimientos deben estar entre -100% y 500%',
      );
    }
    return rate;
  }

  private monthName(month: number): string {
    return (
      [
        'Enero',
        'Febrero',
        'Marzo',
        'Abril',
        'Mayo',
        'Junio',
        'Julio',
        'Agosto',
        'Septiembre',
        'Octubre',
        'Noviembre',
        'Diciembre',
      ][month - 1] ?? ''
    );
  }
}
