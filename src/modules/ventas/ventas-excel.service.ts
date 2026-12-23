import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { VentasService } from './ventas.service';
import type { JwtPayload } from '../auth/jwt.strategy';

const moneyFormat = '$#,##0.00;-$#,##0.00';
const unitsFormat = '#,##0.00';

@Injectable()
export class VentasExcelService {
  constructor(private readonly ventas: VentasService) {}

  async generate(tipo: string, query: any, user: JwtPayload): Promise<Buffer> {
    const normalized = String(tipo || '')
      .trim()
      .toLowerCase();
    const data =
      normalized === 'general'
        ? await this.ventas.getResumen(query, user)
        : normalized === 'productos'
          ? await this.ventas.getMatrizProductos(query, user)
          : await this.ventas.getMatrizClientes(query, user);
    const control =
      normalized === 'productos' ||
      query.producto?.trim() ||
      query.productoId?.trim()
        ? null
        : await this.ventas.getControlVentas(query, user);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'IOE BUSINESS';
    workbook.created = new Date();

    if (normalized === 'general') this.general(workbook, data, query, control);
    else {
      const filtros = (data as { filtros: { desde: string; hasta: string; periodos?: string[] } }).filtros;
      const detail = await this.ventas.getDetalleProductosClientes({
        ...query,
        desde: filtros.desde,
        hasta: filtros.hasta,
        periodos: (filtros.periodos ?? []).join(','),
      }, user);
      this.unitSummary(workbook, detail, query);
      this.matrix(
        workbook,
        data,
        query,
        normalized === 'productos' ? 'productos' : 'clientes',
        control,
      );
      this.detailSheet(workbook, detail, query);
    }

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    if (normalized === 'general')
      return this.attachGeneralNativeCharts(buffer, data);
    return this.attachNativeCharts(
      buffer,
      data,
      query,
      normalized === 'productos' ? 'productos' : 'clientes',
    );
  }

  private unitSummary(
    workbook: ExcelJS.Workbook,
    detail: any,
    query: any,
  ): void {
    const rows = (detail?.filas ?? []) as any[];
    const clients = new Map<string, any>();
    const products = new Map<string, any>();
    const branches = new Map<string, any>();
    for (const row of rows) {
      const clientKey = `${row.idc ?? ''}|${row.cliente ?? ''}`;
      const client = clients.get(clientKey) ?? { idc: row.idc ?? '', cliente: row.cliente ?? 'Sin nombre', unidades: 0, importe: 0, variantes: new Set<string>(), sucursales: new Set<string>() };
      client.unidades += Number(row.unidades ?? 0);
      client.importe += Number(row.importe ?? 0);
      client.variantes.add(`${row.art ?? ''}|${row.upc ?? ''}|${row.producto ?? ''}`);
      client.sucursales.add(row.suc ?? '');
      clients.set(clientKey, client);
      const productKey = `${row.art ?? ''}|${row.upc ?? ''}|${row.producto ?? ''}`;
      const product = products.get(productKey) ?? { art: row.art ?? '', upc: row.upc ?? '', producto: row.producto ?? 'Sin descripción', unidades: 0, importe: 0, clientes: new Set<string>(), sucursales: new Set<string>() };
      product.unidades += Number(row.unidades ?? 0);
      product.importe += Number(row.importe ?? 0);
      product.clientes.add(clientKey);
      product.sucursales.add(row.suc ?? '');
      products.set(productKey, product);
      const branch = branches.get(row.suc ?? '') ?? { suc: row.suc ?? '', unidades: 0, importe: 0, clientes: new Set<string>(), variantes: new Set<string>() };
      branch.unidades += Number(row.unidades ?? 0);
      branch.importe += Number(row.importe ?? 0);
      branch.clientes.add(clientKey);
      branch.variantes.add(productKey);
      branches.set(row.suc ?? '', branch);
    }
    const topClients = [...clients.values()].map((row) => ({ ...row, variantes: row.variantes.size, sucursales: row.sucursales.size })).sort((a, b) => b.unidades - a.unidades || b.importe - a.importe).slice(0, 20);
    const topProducts = [...products.values()].map((row) => ({ ...row, clientes: row.clientes.size, sucursales: row.sucursales.size })).sort((a, b) => b.unidades - a.unidades || b.importe - a.importe).slice(0, 20);
    const branchRows = [...branches.values()].map((row) => ({ ...row, clientes: row.clientes.size, variantes: row.variantes.size })).sort((a, b) => b.unidades - a.unidades);
    const sheet = workbook.addWorksheet('Resumen por unidades', this.sheetOptions());
    this.header(sheet, 'Resumen de ventas por unidades', query);
    sheet.getCell('D5').value = 'Base principal: unidades vendidas por cliente y variante. Los importes corresponden únicamente a las partidas filtradas.';
    sheet.getCell('D6').value = 'Se excluyen movimientos ABONO A CREDITO, cancelados/anulados y sucursales fuera del alcance autorizado.';
    sheet.getCell('D5').font = { italic: true, color: { argb: 'FF52606D' } };
    sheet.getCell('D6').font = { italic: true, color: { argb: 'FF52606D' } };
    this.writeRows(sheet, 8, ['INDICADOR', 'VALOR'], [
      ['Registros detalle', rows.length],
      ['Clientes', clients.size],
      ['Variantes', products.size],
      ['Unidades vendidas', rows.reduce((sum, row) => sum + Number(row.unidades ?? 0), 0)],
      ['Importe de venta', rows.reduce((sum, row) => sum + Number(row.importe ?? 0), 0)],
      ['Folios involucrados', new Set(rows.map((row) => row.idfol).filter(Boolean)).size],
    ]);
    this.numberColumn(sheet, 2, 12, 14);
    this.currencyColumn(sheet, 2, 13, 13);
    this.writeRows(sheet, 17, ['#', 'CLIENTE ID', 'CLIENTE', 'UNIDADES', 'IMPORTE DE VENTA', 'VARIANTES', 'SUCURSALES'], topClients.map((row, index) => [index + 1, row.idc, row.cliente, row.unidades, row.importe, row.variantes, row.sucursales]));
    this.numberColumn(sheet, 4, 18, 17 + topClients.length);
    this.currencyColumn(sheet, 5, 18, 17 + topClients.length);
    const productsStart = 20 + topClients.length;
    this.writeRows(sheet, productsStart, ['#', 'ART', 'UPC', 'PRODUCTO / VARIANTE', 'UNIDADES', 'IMPORTE DE VENTA', 'CLIENTES', 'SUCURSALES'], topProducts.map((row, index) => [index + 1, row.art, row.upc, row.producto, row.unidades, row.importe, row.clientes, row.sucursales]));
    this.numberColumn(sheet, 5, productsStart + 1, productsStart + topProducts.length);
    this.currencyColumn(sheet, 6, productsStart + 1, productsStart + topProducts.length);
    const branchesStart = productsStart + topProducts.length + 3;
    this.writeRows(sheet, branchesStart, ['#', 'SUCURSAL', 'UNIDADES', 'IMPORTE DE VENTA', 'CLIENTES', 'VARIANTES'], branchRows.map((row, index) => [index + 1, row.suc, row.unidades, row.importe, row.clientes, row.variantes]));
    this.numberColumn(sheet, 3, branchesStart + 1, branchesStart + branchRows.length);
    this.currencyColumn(sheet, 4, branchesStart + 1, branchesStart + branchRows.length);
  }

  private detailSheet(
    workbook: ExcelJS.Workbook,
    detail: any,
    query: any,
  ): void {
    const sheet = workbook.addWorksheet('Detalle por unidades', this.sheetOptions());
    this.header(sheet, 'Detalle de ventas por cliente y variante', query);
    sheet.getCell('D5').value = 'Una fila representa una combinación de folio, periodo, cliente, sucursal y variante del producto.';
    sheet.getCell('D6').value = 'La información proviene de las partidas de los folios individuales que cumplen los filtros de la consulta.';
    sheet.getCell('D5').font = { italic: true, color: { argb: 'FF52606D' } };
    sheet.getCell('D6').font = { italic: true, color: { argb: 'FF52606D' } };
    const rows = [...(detail?.filas ?? [])].sort((a: any, b: any) => String(a.periodo ?? '').localeCompare(String(b.periodo ?? '')) || String(a.suc ?? '').localeCompare(String(b.suc ?? '')) || String(a.cliente ?? '').localeCompare(String(b.cliente ?? '')) || Number(b.unidades ?? 0) - Number(a.unidades ?? 0));
    this.writeRows(sheet, 8, ['PERIODO', 'CLIENTE ID', 'CLIENTE', 'SUCURSAL', 'ART', 'UPC', 'PRODUCTO / VARIANTE', 'UNIDADES VENDIDAS', 'IMPORTE DE VENTA', 'FOLIOS'], rows.map((row: any) => [row.periodo ?? '', row.idc ?? '', row.cliente ?? '', row.suc ?? '', row.art ?? '', row.upc ?? '', row.producto ?? '', Number(row.unidades ?? 0), Number(row.importe ?? 0), Number(row.folios ?? 0)]));
    this.numberColumn(sheet, 8, 9, 8 + rows.length);
    this.currencyColumn(sheet, 9, 9, 8 + rows.length);
    sheet.getColumn(7).width = 32;
    sheet.getColumn(8).width = 20;
    sheet.getColumn(9).width = 20;
  }

  private numberColumn(sheet: ExcelJS.Worksheet, column: number, start: number, end: number): void {
    for (let row = start; row <= Math.max(start, end); row++) sheet.getCell(row, column).numFmt = unitsFormat;
  }

  async generateProyeccion(query: any, user: JwtPayload): Promise<Buffer> {
    const data = await this.ventas.getProyeccion(query, user);
    const selectedSucursal = String(query.suc ?? '')
      .trim()
      .toUpperCase();
    const projectionBranches = (data.desempenoSucursales ?? []).filter(
      (row: any) =>
        !selectedSucursal ||
        String(row.suc ?? '')
          .trim()
          .toUpperCase() === selectedSucursal,
    );
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'IOE BUSINESS';
    workbook.created = new Date();
    const summary = workbook.addWorksheet('Resumen', this.sheetOptions());
    this.header(summary, 'Metas y proyección de ventas', query);
    this.writeRows(
      summary,
      7,
      ['INDICADOR', 'VALOR'],
      [
        ['Año objetivo', data.filtros?.anioObjetivo ?? ''],
        ['Sucursal', data.filtros?.suc || 'Todas'],
        ['Cierre base anterior', Number(data.cierreBaseAnterior ?? 0)],
        ['Meta conservadora', Number(data.escenarios?.conservador ?? 0)],
        ['Meta base', Number(data.escenarios?.base ?? 0)],
        ['Meta optimista', Number(data.escenarios?.optimista ?? 0)],
        ['Venta real del año', Number(data.ventaRealObjetivo ?? 0)],
        ['Cumplimiento meta base', Number(data.cumplimientoBase ?? 0) / 100],
        ['Diferencia contra meta', Number(data.diferenciaBase ?? 0)],
      ],
    );
    [9, 10, 11, 12, 13, 15].forEach((row) =>
      this.currencyCell(summary, row, 2),
    );
    summary.getCell('B16').numFmt = '0.00%';
    const monthly = workbook.addWorksheet(
      'Seguimiento mensual',
      this.sheetOptions(),
    );
    this.header(monthly, 'Seguimiento mensual de metas', query);
    this.writeRows(
      monthly,
      7,
      [
        'MES',
        'META BASE',
        'VENTA REAL',
        'DIFERENCIA',
        'VENTA ACUMULADA',
        'META ACUMULADA',
        'CUMPLIMIENTO ACUMULADO',
      ],
      (data.meses ?? []).map((row: any) => [
        row.etiqueta,
        Number(row.base ?? 0),
        Number(row.ventaReal ?? 0),
        Number(row.diferenciaBase ?? 0),
        Number(row.ventaRealAcumulada ?? 0),
        Number(row.metaBaseAcumulada ?? 0),
        Number(row.cumplimientoBaseAcumulado ?? 0) / 100,
      ]),
    );
    for (let row = 8; row <= monthly.rowCount; row++) {
      for (let col = 2; col <= 6; col++)
        monthly.getCell(row, col).numFmt = moneyFormat;
      monthly.getCell(row, 7).numFmt = '0.00%';
    }
    const branches = workbook.addWorksheet(
      'Comparativo sucursales',
      this.sheetOptions(),
    );
    this.header(branches, 'Comparativo de cumplimiento por sucursal', query);
    this.writeRows(
      branches,
      7,
      [
        '#',
        'SUCURSAL',
        'NOMBRE',
        'META BASE',
        'VENTA REAL',
        'DIFERENCIA',
        'CUMPLIMIENTO',
        'ESTADO',
      ],
      projectionBranches.map((row: any, index: number) => [
        index + 1,
        row.suc ?? '',
        row.nombre ?? '',
        Number(row.metaBase ?? 0),
        Number(row.ventaReal ?? 0),
        Number(row.diferencia ?? 0),
        Number(row.cumplimiento ?? 0) / 100,
        Number(row.cumplimiento ?? 0) >= 100 ? 'Cumple' : 'Atención',
      ]),
    );
    for (let row = 8; row <= branches.rowCount; row++) {
      for (let col = 4; col <= 6; col++)
        branches.getCell(row, col).numFmt = moneyFormat;
      branches.getCell(row, 7).numFmt = '0.00%';
    }
    const charts = workbook.addWorksheet('Gráficas', this.sheetOptions());
    this.chartHeader(charts, 'Gráficas de metas y ventas', query);
    const chartBranches = projectionBranches.slice(0, 20);
    const monthlyRows = (data.meses ?? []).map((month: any) => [
      month?.etiqueta ?? '',
      Number(month?.ventaReal ?? 0),
      Number(month?.base ?? 0),
    ]);
    this.writeRows(
      charts,
      7,
      ['PERIODO', 'VENTA REAL', 'META BASE'],
      monthlyRows,
    );
    const branchRows = chartBranches.map((branch: any) => [
      branch?.suc ?? '',
      Number(branch?.ventaReal ?? 0),
    ]);
    this.writeRowsAt(
      charts,
      7,
      4,
      ['SUCURSAL', 'VENTA REAL TOTAL'],
      branchRows,
    );
    const branchTotalRow = charts.getRow(8 + branchRows.length);
    branchTotalRow.getCell(4).value = 'TOTAL';
    branchTotalRow.getCell(5).value = branchRows.reduce(
      (sum: number, row: any[]) => sum + Number(row[1] ?? 0),
      0,
    );
    branchTotalRow.getCell(5).numFmt = moneyFormat;
    branchTotalRow.font = { bold: true, color: { argb: 'FF0B3D78' } };
    branchTotalRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDFF3FB' },
    };
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    // Excel rechaza los dibujos XML insertados manualmente en algunos clientes.
    // La hoja "Gráficas" conserva toda la información editable para que el
    // usuario pueda insertar o modificar gráficos sin corromper el libro.
    return buffer;
  }

  private async attachProjectionNativeCharts(
    buffer: Buffer,
    data: any,
  ): Promise<Buffer> {
    const labels = (data.meses ?? []).map((row: any) =>
      String(row.etiqueta ?? ''),
    );
    const values = (data.meses ?? []).map((row: any) =>
      Number(row.ventaReal ?? 0),
    );
    const branches = (data.desempenoSucursales ?? []).slice(0, 20);
    if (!labels.length || !branches.length) return buffer;
    const zip = await JSZip.loadAsync(buffer);
    const sheetXml = await zip
      .file('xl/worksheets/sheet4.xml')
      ?.async('string');
    const contentTypes = await zip.file('[Content_Types].xml')?.async('string');
    if (!sheetXml || !contentTypes) return buffer;
    zip.file(
      'xl/worksheets/sheet4.xml',
      sheetXml.replace('</worksheet>', '<drawing r:id="rId1"/></worksheet>'),
    );
    zip.file(
      'xl/worksheets/_rels/sheet4.xml.rels',
      this.nativeSheetRelsXml('drawing3.xml'),
    );
    zip.file(
      'xl/drawings/drawing3.xml',
      this.nativeDrawingXml(6, 15).replaceAll(
        'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id=',
        'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id=',
      ),
    );
    zip.file(
      'xl/drawings/_rels/drawing3.xml.rels',
      this.nativeDrawingRelsXml(),
    );
    zip.file(
      'xl/charts/chart1.xml',
      this.nativeChartXml(
        'line',
        labels,
        values,
        'Venta real',
        'A',
        'B',
        'Venta real por mes',
      ),
    );
    zip.file(
      'xl/charts/chart2.xml',
      this.nativeChartXml(
        'bar',
        branches.map((row: any) => String(row.suc ?? '')),
        branches.map((row: any) => Number(row.ventaReal ?? 0)),
        'Venta real',
        'D',
        'E',
        'Venta real por sucursal',
      ),
    );
    zip.file(
      '[Content_Types].xml',
      this.upsertContentTypes(contentTypes, [
        [
          '/xl/drawings/drawing3.xml',
          'application/vnd.openxmlformats-officedocument.drawing+xml',
        ],
        [
          '/xl/charts/chart1.xml',
          'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
        ],
        [
          '/xl/charts/chart2.xml',
          'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
        ],
      ]),
    );
    return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
  }

  private general(
    workbook: ExcelJS.Workbook,
    data: any,
    query: any,
    control: any,
  ): void {
    const summary = data.resumen ?? {};
    const sheet = workbook.addWorksheet('Resumen', this.sheetOptions());
    this.header(sheet, 'Reporte general de ventas', query);
    this.writeRows(
      sheet,
      7,
      ['INDICADOR', 'VALOR'],
      [
        ['Venta bruta', Number(summary.ventaBruta ?? 0)],
        ['Devoluciones', Number(summary.devoluciones ?? 0)],
        ['Venta neta', Number(summary.ventaNeta ?? 0)],
        ['Tickets', Number(summary.tickets ?? 0)],
        ['Unidades', Number(summary.unidades ?? 0)],
        ['Clientes', Number(summary.clientes ?? 0)],
        ['Ticket promedio', Number(summary.ticketPromedio ?? 0)],
      ],
    );
    [8, 9, 10, 14].forEach((row) => this.currencyCell(sheet, row, 2));

    const branches = workbook.addWorksheet(
      'Resumen por sucursal',
      this.sheetOptions(),
    );
    this.header(branches, 'Resumen por sucursal', query);
    this.writeRows(
      branches,
      7,
      [
        'SUCURSAL',
        'NOMBRE',
        'VENTA NETA',
        'PERIODO ANTERIOR',
        'CRECIMIENTO',
        '% PARTICIPACIÓN',
        'TICKETS',
      ],
      (data.sucursales ?? []).map((row: any) => [
        row.suc ?? '',
        row.nombre ?? '',
        Number(row.ventaNeta ?? 0),
        Number(row.ventaNetaAnterior ?? 0),
        row.crecimientoPorcentual == null
          ? ''
          : Number(row.crecimientoPorcentual) / 100,
        Number(row.participacionPorcentual ?? 0) / 100,
        Number(row.tickets ?? 0),
      ]),
    );
    this.currencyColumn(branches, 3, 8, Math.max(8, branches.rowCount));
    this.currencyColumn(branches, 4, 8, Math.max(8, branches.rowCount));
    for (let row = 8; row <= Math.max(8, branches.rowCount); row++) {
      branches.getCell(row, 5).numFmt = '0.00%;-0.00%';
      branches.getCell(row, 6).numFmt = '0.00%';
    }

    const products = workbook.addWorksheet(
      'Productos estrella',
      this.sheetOptions(),
    );
    this.header(products, 'Productos estrella', query);
    this.writeRows(
      products,
      7,
      ['RANKING', 'PRODUCTO', 'VENTA NETA', 'UNIDADES'],
      (data.productos ?? []).map((row: any, index: number) => [
        index + 1,
        row.descripcion ?? row.art ?? '',
        Number(row.ventaNeta ?? 0),
        Number(row.unidades ?? 0),
      ]),
    );
    this.currencyColumn(products, 3, 8, Math.max(8, products.rowCount));
    this.createGeneralChartDataSheet(workbook, data, query);
    this.createControlSheet(workbook, control, query);
  }

  private matrix(
    workbook: ExcelJS.Workbook,
    data: any,
    query: any,
    kind: 'clientes' | 'productos',
    control: any,
  ): void {
    const sheet = workbook.addWorksheet(
      kind === 'productos' ? 'Ventas por producto' : 'Ventas por cliente',
      this.sheetOptions(),
    );
    this.header(
      sheet,
      kind === 'productos' ? 'Ventas por producto' : 'Ventas por cliente',
      query,
    );
    const columns = (data.columnas ?? []) as any[];
    const clientesPorProducto =
      kind === 'clientes' &&
      Boolean(query.producto?.trim() || query.productoId?.trim());
    const unidades = query.vista === 'unidades';
    const value = (row: any, column: any) =>
      Number((unidades ? row.unidades : row.valores)?.[column.key] ?? 0);
    const totalValue = (row: any) =>
      Number(
        unidades
          ? (row.totalUnidades ?? 0)
          : kind === 'productos'
            ? (row.totalVenta ?? 0)
            : (row.total ?? 0),
      );
    const metricLabel = unidades ? 'UNIDADES' : 'TOTAL $';
    const headers =
      kind === 'productos'
        ? [
            'ARTÍCULO',
            'PRODUCTO',
            'SUCURSAL',
            ...columns.map(
              (column) =>
                `${String(column.label ?? '')}${unidades ? ' UNIDADES' : ' $'}`,
            ),
            metricLabel,
          ]
        : clientesPorProducto
          ? [
              'CLIENT ID',
              'CLIENTE',
              'SUCURSAL',
              ...columns.map(
                (column) =>
                  `${String(column.label ?? '')}${unidades ? ' UNIDADES' : ' $'}`,
              ),
              metricLabel,
              '% PARTICIPACIÓN',
            ]
          : [
              'CLIENT ID',
              'CLIENTE',
              'SUCURSAL',
              ...columns.map(
                (column) =>
                  `${String(column.label ?? '')}${unidades ? ' UNIDADES' : ' $'}`,
              ),
              metricLabel,
            ];
    const grandTotal = (data.filas ?? []).reduce(
      (sum: number, row: any) => sum + Number(row.total ?? 0),
      0,
    );
    const participationTotal = unidades
      ? (data.filas ?? []).reduce(
          (sum: number, row: any) => sum + Number(row.totalUnidades ?? 0),
          0,
        )
      : grandTotal;
    const rows = (data.filas ?? []).map((row: any) => {
      const values = columns.map((column) => value(row, column));
      return kind === 'productos'
        ? [
            row.art ?? row.upc ?? '',
            row.producto ?? '',
            row.suc ?? '',
            ...values,
            totalValue(row),
          ]
        : clientesPorProducto
          ? [
              row.idc ?? '',
              row.cliente ?? '',
              row.suc ?? '',
              ...values,
              totalValue(row),
              participationTotal === 0
                ? 0
                : (unidades
                    ? Number(row.totalUnidades ?? 0)
                    : Number(row.total ?? 0)) / participationTotal,
            ]
          : [
              row.idc ?? '',
              row.cliente ?? '',
              row.suc ?? '',
              ...values,
              totalValue(row),
            ];
    });
    const totals =
      kind === 'productos'
        ? [
            '',
            'TOTAL PRODUCTOS',
            '',
            ...columns.map((column) =>
              (data.filas ?? []).reduce(
                (sum: number, row: any) => sum + value(row, column),
                0,
              ),
            ),
            (data.filas ?? []).reduce(
              (sum: number, row: any) => sum + totalValue(row),
              0,
            ),
          ]
        : clientesPorProducto
          ? [
              '',
              'TOTAL PRODUCTO',
              '',
              ...columns.map((column) =>
                (data.filas ?? []).reduce(
                  (sum: number, row: any) => sum + value(row, column),
                  0,
                ),
              ),
              (data.filas ?? []).reduce(
                (sum: number, row: any) => sum + totalValue(row),
                0,
              ),
              1,
            ]
          : [
              '',
              'TOTAL MES',
              '',
              ...columns.map((column) =>
                (data.filas ?? []).reduce(
                  (sum: number, row: any) => sum + value(row, column),
                  0,
                ),
              ),
              (data.filas ?? []).reduce(
                (sum: number, row: any) => sum + totalValue(row),
                0,
              ),
            ];
    this.writeRows(sheet, 7, headers, [...rows, totals]);
    const moneyColumns: number[] = [];
    if (!unidades)
      for (let col = 4; col <= 3 + columns.length + 1; col++)
        moneyColumns.push(col);
    for (const col of moneyColumns)
      this.currencyColumn(sheet, col, 8, Math.max(8, sheet.rowCount));
    if (clientesPorProducto) {
      const percentColumn = headers.length;
      for (let row = 8; row <= sheet.rowCount; row++)
        sheet.getCell(row, percentColumn).numFmt = '0.00%';
    }
    const totalRow = sheet.getRow(sheet.rowCount);
    totalRow.font = { bold: true, color: { argb: 'FF0B3D78' } };
    totalRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDFF3FB' },
    };
    this.createChartDataSheet(workbook, data, query, kind, columns, unidades);
    if (control) this.createControlSheet(workbook, control, query);
  }

  private createChartDataSheet(
    workbook: ExcelJS.Workbook,
    data: any,
    query: any,
    kind: 'clientes' | 'productos',
    columns: any[],
    unidades: boolean,
  ): void {
    const filas = (data.filas ?? []) as any[];
    const labels = columns.map((column) =>
      String(column.label ?? column.key ?? 'Periodo'),
    );
    const values = columns.map((column) =>
      filas.reduce(
        (sum: number, row: any) =>
          sum +
          Number((unidades ? row.unidades : row.valores)?.[column.key] ?? 0),
        0,
      ),
    );
    const metric = unidades ? 'Unidades' : 'Monto ($)';
    const sheet = workbook.addWorksheet('Gráficas', this.sheetOptions());
    this.chartHeader(
      sheet,
      kind === 'clientes'
        ? 'Gráficas de ventas por cliente'
        : 'Gráficas de ventas por producto',
      query,
    );
    this.writeRows(
      sheet,
      7,
      ['PERIODO', metric],
      labels.map((label, index) => [label, values[index]]),
    );
    const totalForRow = (row: any) =>
      Number(
        unidades
          ? (row.totalUnidades ?? 0)
          : kind === 'productos'
            ? (row.totalVenta ?? 0)
            : (row.total ?? 0),
      );
    const rankingMap = new Map<string, number>();
    for (const row of filas) {
      const label = String(
        kind === 'productos'
          ? (row.producto ?? row.art ?? row.upc ?? '')
          : (row.cliente ?? row.idc ?? ''),
      ).trim();
      if (!label) continue;
      rankingMap.set(label, (rankingMap.get(label) ?? 0) + totalForRow(row));
    }
    const ranking = [...rankingMap.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
    this.writeRowsAt(
      sheet,
      7,
      4,
      [kind === 'productos' ? 'PRODUCTO' : 'CLIENTE', metric],
      ranking.map((item) => [item.label, item.value]),
    );
    const rankingTotalRow = sheet.getRow(8 + ranking.length);
    rankingTotalRow.getCell(4).value = 'TOTAL';
    rankingTotalRow.getCell(5).value = ranking.reduce(
      (sum, item) => sum + item.value,
      0,
    );
    rankingTotalRow.font = { bold: true, color: { argb: 'FF0B3D78' } };
    rankingTotalRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDFF3FB' },
    };
    if (!unidades)
      this.currencyColumn(sheet, 2, 8, Math.max(8, sheet.rowCount));
    if (!unidades)
      this.currencyColumn(sheet, 5, 8, Math.max(8, sheet.rowCount));
    sheet.getColumn(1).width = 18;
    sheet.getColumn(2).width = 22;
    sheet.getColumn(5).width = 34;
  }

  private createGeneralChartDataSheet(
    workbook: ExcelJS.Workbook,
    data: any,
    query: any,
  ): void {
    const trend = (data.tendencia ?? []) as any[];
    const labels = trend.map((item) =>
      String(item.fecha ?? item.periodo ?? 'Periodo'),
    );
    const values = trend.map((item) => Number(item.ventaNeta ?? 0));
    const branches = (data.sucursales ?? [])
      .map((row: any) => ({
        label: String(row.suc ?? ''),
        value: Number(row.ventaNeta ?? 0),
      }))
      .filter((item: { label: string }) => item.label)
      .sort((a: { value: number }, b: { value: number }) => b.value - a.value)
      .slice(0, 20);
    const sheet = workbook.addWorksheet('Gráficas', this.sheetOptions());
    this.chartHeader(sheet, 'Gráficas del resumen general de ventas', query);
    this.writeRows(
      sheet,
      7,
      ['PERIODO', 'Monto ($)'],
      labels.map((label, index) => [label, values[index]]),
    );
    this.writeRowsAt(
      sheet,
      7,
      4,
      ['SUCURSAL', 'Monto ($)'],
      branches.map((item) => [item.label, item.value]),
    );
    const branchTotalRow = sheet.getRow(8 + branches.length);
    branchTotalRow.getCell(4).value = 'TOTAL';
    branchTotalRow.getCell(5).value = branches.reduce(
      (sum, item) => sum + item.value,
      0,
    );
    branchTotalRow.font = { bold: true, color: { argb: 'FF0B3D78' } };
    branchTotalRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDFF3FB' },
    };
    this.currencyColumn(sheet, 2, 8, Math.max(8, sheet.rowCount));
    this.currencyColumn(sheet, 5, 8, Math.max(8, sheet.rowCount));
  }

  private createControlSheet(
    workbook: ExcelJS.Workbook,
    control: any,
    query: any,
  ): void {
    if (!control) return;
    const sheet = workbook.addWorksheet(
      'Control de ventas',
      this.sheetOptions(),
    );
    this.header(sheet, 'Control de ventas por forma de pago', query);
    sheet.views = [{ state: 'frozen', ySplit: 7, topLeftCell: 'A8' }];
    sheet.mergeCells('A6:G6');
    sheet.getCell('A6').value =
      `Periodo consultado: ${query.desde ?? ''} a ${query.hasta ?? ''}`;
    sheet.getCell('A6').font = { bold: true, color: { argb: 'FF0B3D78' } };
    const columns = [
      'PERIODO',
      'EFECTIVO',
      'TRANSFERENCIA',
      'TARJETA',
      'CHEQUE',
      'DEPOSITO 3RO',
      'TOTAL DEL PERIODO',
    ];
    const rows = (control.periodo ?? []).map((row: any, index: number) => [
      row.periodo,
      Number(row.efectivo ?? 0),
      Number(row.transferencia ?? 0),
      Number(row.tarjeta ?? 0),
      Number(row.cheque ?? 0),
      Number(row.deposito3ro ?? 0),
      { formula: `SUM(B${8 + index}:F${8 + index})` },
    ]);
    this.writeRows(sheet, 7, columns, rows);
    sheet.autoFilter = {
      from: { row: 7, column: 1 },
      to: { row: 7, column: columns.length },
    };
    for (let col = 2; col <= 7; col++)
      this.currencyColumn(sheet, col, 8, Math.max(8, sheet.rowCount));
    const periodEnd = 7 + rows.length;
    const totalRow = sheet.getRow(periodEnd + 1);
    totalRow.getCell(1).value = 'TOTAL DEL PERIODO';
    for (let col = 2; col <= 7; col++) {
      const letter = String.fromCharCode(64 + col);
      totalRow.getCell(col).value = {
        formula: `SUM(${letter}8:${letter}${periodEnd})`,
      };
      totalRow.getCell(col).numFmt = moneyFormat;
    }
    totalRow.font = { bold: true, color: { argb: 'FF0B3D78' } };
    totalRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDFF3FB' },
    };

    const annualStart = 6;
    const annualColumn = 9;
    sheet.mergeCells(`I${annualStart}:O${annualStart}`);
    sheet.getCell(`I${annualStart}`).value =
      `ACUMULADO DEL AÑO ${control.anio ?? ''}`;
    sheet.getCell(`I${annualStart}`).font = {
      bold: true,
      color: { argb: 'FF0B3D78' },
    };
    const annualHeader = annualStart + 1;
    this.writeRowsAt(
      sheet,
      annualHeader,
      annualColumn,
      [
        'MES',
        'EFECTIVO',
        'TRANSFERENCIA',
        'TARJETA',
        'CHEQUE',
        'DEPOSITO 3RO',
        'TOTAL ACUMULADO',
      ],
      (control.acumuladoAnual ?? []).map((row: any, index: number) => [
        this.formatAnnualPeriod(row.periodo),
        Number(row.efectivo ?? 0),
        Number(row.transferencia ?? 0),
        Number(row.tarjeta ?? 0),
        Number(row.cheque ?? 0),
        Number(row.deposito3ro ?? 0),
        {
          formula: `SUM(J${annualHeader + 1 + index}:N${annualHeader + 1 + index})`,
        },
      ]),
    );
    const annualEnd = annualHeader + (control.acumuladoAnual ?? []).length;
    for (let col = annualColumn + 1; col <= annualColumn + 6; col++)
      this.currencyColumn(
        sheet,
        col,
        annualHeader + 1,
        Math.max(annualHeader + 1, annualEnd),
      );
    const annualTotal = sheet.getRow(annualEnd + 1);
    annualTotal.getCell(annualColumn).value = 'TOTAL ACUMULADO';
    for (let col = annualColumn + 1; col <= annualColumn + 6; col++) {
      const letter = String.fromCharCode(64 + col);
      annualTotal.getCell(col).value = {
        formula: `SUM(${letter}${annualHeader + 1}:${letter}${annualEnd})`,
      };
      annualTotal.getCell(col).numFmt = moneyFormat;
    }
    annualTotal.font = { bold: true, color: { argb: 'FF0B3D78' } };
    annualTotal.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDFF3FB' },
    };
    sheet.mergeCells(`I${annualTotal.number + 2}:O${annualTotal.number + 2}`);
    sheet.getCell(`I${annualTotal.number + 2}`).value =
      `El acumulado considera meses anteriores y el mes actual hasta ${control.acumuladoHasta ?? query.hasta ?? ''}.`;
    sheet.getCell(`I${annualTotal.number + 2}`).font = {
      italic: true,
      color: { argb: 'FF666666' },
    };
  }

  private async attachGeneralNativeCharts(
    buffer: Buffer,
    data: any,
  ): Promise<Buffer> {
    const trend = (data.tendencia ?? []) as any[];
    const labels = trend.map((item) =>
      String(item.fecha ?? item.periodo ?? 'Periodo'),
    );
    const values = trend.map((item) => Number(item.ventaNeta ?? 0));
    const branches = (data.sucursales ?? [])
      .map((row: any) => ({
        label: String(row.suc ?? ''),
        value: Number(row.ventaNeta ?? 0),
      }))
      .filter((item: { label: string }) => item.label)
      .sort((a: { value: number }, b: { value: number }) => b.value - a.value)
      .slice(0, 20);
    if (labels.length === 0 || branches.length === 0) return buffer;
    return this.attachChartsToSheet(
      buffer,
      4,
      labels,
      values,
      branches.map((item) => item.label),
      branches.map((item) => item.value),
      'Monto ($)',
      'Tendencia de ventas',
      'Ventas por sucursal',
    );
  }

  private nativeGeneralSheetRelsXml(drawingFile: string): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/${drawingFile}"/></Relationships>`;
  }

  private async attachNativeCharts(
    buffer: Buffer,
    data: any,
    query: any,
    kind: 'clientes' | 'productos',
  ): Promise<Buffer> {
    const columns = (data.columnas ?? []) as any[];
    if (columns.length === 0) return buffer;
    const filas = (data.filas ?? []) as any[];
    const unidades = query.vista === 'unidades';
    const labels = columns.map((column) =>
      String(column.label ?? column.key ?? 'Periodo'),
    );
    const values = columns.map((column) =>
      filas.reduce(
        (sum: number, row: any) =>
          sum +
          Number((unidades ? row.unidades : row.valores)?.[column.key] ?? 0),
        0,
      ),
    );
    const metric = unidades ? 'Unidades' : 'Monto ($)';
    const rankingMap = new Map<string, number>();
    for (const row of filas) {
      const label = String(
        kind === 'productos'
          ? (row.producto ?? row.art ?? row.upc ?? '')
          : (row.cliente ?? row.idc ?? ''),
      ).trim();
      if (!label) continue;
      const value = Number(
        unidades
          ? (row.totalUnidades ?? 0)
          : kind === 'productos'
            ? (row.totalVenta ?? 0)
            : (row.total ?? 0),
      );
      rankingMap.set(label, (rankingMap.get(label) ?? 0) + value);
    }
    const ranking = [...rankingMap.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
    const rankingLabels = ranking.map((item) => item.label);
    const rankingValues = ranking.map((item) => item.value);
    return this.attachChartsToSheet(
      buffer,
      3,
      labels,
      values,
      rankingLabels,
      rankingValues,
      metric,
      'Tendencia de ventas',
      kind === 'productos' ? 'Top productos' : 'Top clientes',
    );
  }

  private async attachChartsToSheet(
    buffer: Buffer,
    sheetNumber: number,
    labels: string[],
    values: number[],
    rankingLabels: string[],
    rankingValues: number[],
    metric: string,
    trendTitle: string,
    rankingTitle: string,
  ): Promise<Buffer> {
    const zip = await JSZip.loadAsync(buffer);
    const sheetPath = `xl/worksheets/sheet${sheetNumber}.xml`;
    const relsPath = `xl/worksheets/_rels/sheet${sheetNumber}.xml.rels`;
    const sheetXml = await zip.file(sheetPath)?.async('string');
    const contentTypes = await zip.file('[Content_Types].xml')?.async('string');
    if (!sheetXml || !contentTypes) return buffer;

    let relsXml = await zip.file(relsPath)?.async('string');
    let drawingFile: string;
    let drawingXml: string;
    let drawingRelsXml: string;
    let updatedSheetXml = sheetXml;
    let drawingRelationshipId = 'rId1';

    const drawingRelationship = relsXml?.match(
      /<Relationship\s+Id="([^"]+)"\s+Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/drawing"\s+Target="([^"]+)"\s*\/>/,
    );

    if (drawingRelationship && relsXml) {
      drawingRelationshipId = drawingRelationship[1];
      drawingFile = `xl/drawings/${drawingRelationship[2].replace(/^\.\.\/drawings\//, '')}`;
      drawingXml = (await zip.file(drawingFile)?.async('string')) ?? '';
      const drawingRelsPath = `xl/drawings/_rels/${drawingFile.split('/').pop()}.rels`;
      drawingRelsXml = (await zip.file(drawingRelsPath)?.async('string')) ?? '';
      const maxRelId = [...drawingRelsXml.matchAll(/Id="rId(\d+)"/g)].reduce(
        (max, match) => Math.max(max, Number(match[1])),
        0,
      );
      const chartRel1 = `rId${maxRelId + 1}`;
      const chartRel2 = `rId${maxRelId + 2}`;
      const chartNumberStart = this.nextPackageNumber(zip, 'xl/charts/chart');
      const chart1 = `xl/charts/chart${chartNumberStart}.xml`;
      const chart2 = `xl/charts/chart${chartNumberStart + 1}.xml`;
      const anchors = this.nativeChartAnchors(
        6,
        15,
        chartRel1,
        chartRel2,
        100,
        101,
      );
      drawingXml = drawingXml.replace('</xdr:wsDr>', `${anchors}</xdr:wsDr>`);
      drawingRelsXml = drawingRelsXml.replace(
        '</Relationships>',
        `<Relationship Id="${chartRel1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartNumberStart}.xml"/><Relationship Id="${chartRel2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartNumberStart + 1}.xml"/></Relationships>`,
      );
      zip.file(drawingFile, drawingXml);
      zip.file(drawingRelsPath, drawingRelsXml);
      zip.file(
        chart1,
        this.nativeChartXml(
          'line',
          labels,
          values,
          metric,
          'A',
          'B',
          trendTitle,
        ),
      );
      zip.file(
        chart2,
        this.nativeChartXml(
          'bar',
          rankingLabels,
          rankingValues,
          metric,
          'D',
          'E',
          rankingTitle,
        ),
      );
      zip.file(
        '[Content_Types].xml',
        this.upsertContentTypes(contentTypes, [
          [
            `/xl/charts/chart${chartNumberStart}.xml`,
            'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
          ],
          [
            `/xl/charts/chart${chartNumberStart + 1}.xml`,
            'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
          ],
        ]),
      );
      return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
    }

    drawingFile = `xl/drawings/drawing${this.nextPackageNumber(zip, 'xl/drawings/drawing')}.xml`;
    const drawingName = drawingFile.split('/').pop()!;
    const chartNumberStart = this.nextPackageNumber(zip, 'xl/charts/chart');
    const chartRel1 = 'rId1';
    const chartRel2 = 'rId2';
    drawingXml = this.nativeDrawingXmlWithRelations(
      6,
      15,
      chartRel1,
      chartRel2,
      100,
      101,
    );
    drawingRelsXml = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="${chartRel1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartNumberStart}.xml"/><Relationship Id="${chartRel2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartNumberStart + 1}.xml"/></Relationships>`;
    relsXml =
      relsXml ??
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    relsXml = relsXml.replace(
      '</Relationships>',
      `<Relationship Id="${drawingRelationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/${drawingName}"/></Relationships>`,
    );
    if (updatedSheetXml.includes('<pageMargins'))
      updatedSheetXml = updatedSheetXml.replace(
        '<pageMargins',
        `<drawing r:id="${drawingRelationshipId}"/><pageMargins`,
      );
    else
      updatedSheetXml = updatedSheetXml.replace(
        '</worksheet>',
        `<drawing r:id="${drawingRelationshipId}"/></worksheet>`,
      );
    zip.file(sheetPath, updatedSheetXml);
    zip.file(relsPath, relsXml);
    zip.file(drawingFile, drawingXml);
    zip.file(`xl/drawings/_rels/${drawingName}.rels`, drawingRelsXml);
    zip.file(
      `xl/charts/chart${chartNumberStart}.xml`,
      this.nativeChartXml('line', labels, values, metric, 'A', 'B', trendTitle),
    );
    zip.file(
      `xl/charts/chart${chartNumberStart + 1}.xml`,
      this.nativeChartXml(
        'bar',
        rankingLabels,
        rankingValues,
        metric,
        'D',
        'E',
        rankingTitle,
      ),
    );
    zip.file(
      '[Content_Types].xml',
      this.upsertContentTypes(contentTypes, [
        [
          `/xl/drawings/${drawingName}`,
          'application/vnd.openxmlformats-officedocument.drawing+xml',
        ],
        [
          `/xl/charts/chart${chartNumberStart}.xml`,
          'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
        ],
        [
          `/xl/charts/chart${chartNumberStart + 1}.xml`,
          'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
        ],
      ]),
    );
    return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
  }

  private nextPackageNumber(zip: JSZip, prefix: string): number {
    let next = 1;
    for (const name of Object.keys(zip.files)) {
      const match = new RegExp(
        `^${prefix.replace(/[.*+?^${}()|[\\]\\]/g, '\\\\$&')}(\\d+)\\.xml$`,
      ).exec(name);
      if (match) next = Math.max(next, Number(match[1]) + 1);
    }
    return next;
  }

  private nativeChartAnchors(
    firstColumn: number,
    secondColumn: number,
    firstRelId: string,
    secondRelId: string,
    firstObjectId: number,
    secondObjectId: number,
  ): string {
    return this.nativeDrawingXmlWithRelations(
      firstColumn,
      secondColumn,
      firstRelId,
      secondRelId,
      firstObjectId,
      secondObjectId,
    )
      .replace(/^.*?<xdr:wsDr[^>]*>/s, '')
      .replace(/<\/xdr:wsDr>.*$/s, '');
  }

  private nativeDrawingXmlWithRelations(
    firstColumn: number,
    secondColumn: number,
    firstRelId: string,
    secondRelId: string,
    firstObjectId: number,
    secondObjectId: number,
  ): string {
    const anchor = (
      column: number,
      objectId: number,
      relId: string,
      name: string,
    ) =>
      `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${column}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${column + 8}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>24</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="${objectId}" name="${name}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="3000000"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchor(firstColumn, firstObjectId, firstRelId, 'Tendencia')}${anchor(secondColumn, secondObjectId, secondRelId, 'Histograma')}</xdr:wsDr>`;
  }

  private nativeSheetRelsXml(drawingFile: string): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/${drawingFile}"/></Relationships>`;
  }

  private nativeDrawingRelsXml(): string {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/></Relationships>';
  }

  private nativeDrawingXml(firstColumn: number, secondColumn: number): string {
    return this.nativeDrawingXmlBody(firstColumn, secondColumn)
      .replaceAll('<xdr:graphicFrame macro="">', '<xdr:graphicFrame>')
      .replaceAll(
        '<xdr:xfrm/>',
        '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="3000000"/></xdr:xfrm>',
      )
      .replaceAll(
        'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id=',
        'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id=',
      );
  }

  private nativeDrawingXmlBody(
    firstColumn: number,
    secondColumn: number,
  ): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${firstColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${firstColumn + 8}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>24</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Tendencia"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor><xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${secondColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>6</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${secondColumn + 8}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>24</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="Histograma"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
  }

  private upsertContentTypes(
    contentTypes: string,
    entries: Array<[string, string]>,
  ): string {
    let result = contentTypes;
    for (const [partName, contentType] of entries) {
      const escaped = partName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(
        new RegExp(`<Override PartName="${escaped}"[^>]*/>`, 'g'),
        '',
      );
      result = result.replace(
        '</Types>',
        `<Override PartName="${partName}" ContentType="${contentType}"/></Types>`,
      );
    }
    return result;
  }

  private nativeChartXml(
    type: 'line' | 'bar',
    labels: string[],
    values: number[],
    metric: string,
    categoryColumn: string,
    valueColumn: string,
    title: string,
  ): string {
    return this.nativeChartXmlBody(
      type,
      labels,
      values,
      metric,
      categoryColumn,
      valueColumn,
      title,
    ).replace(
      'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
      'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
    );
  }

  private nativeChartXmlBody(
    type: 'line' | 'bar',
    labels: string[],
    values: number[],
    metric: string,
    categoryColumn: string,
    valueColumn: string,
    title: string,
  ): string {
    const esc = (value: string) =>
      value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
    const lastRow = labels.length + 7;
    const strCache = `<c:strCache><c:ptCount val="${labels.length}"/>${labels.map((label, index) => `<c:pt idx="${index}"><c:v>${esc(label)}</c:v></c:pt>`).join('')}</c:strCache>`;
    const numCache = `<c:numCache><c:formatCode>#,##0.00</c:formatCode><c:ptCount val="${values.length}"/>${values.map((value, index) => `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`).join('')}</c:numCache>`;
    // El título de la serie se referencia a la celda de encabezado para que
    // Excel lo reconozca como una serie válida y siga siendo editable.
    const seriesTitle = `<c:tx><c:strRef><c:f>'Gráficas'!$B$7</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(metric)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`;
    const series = `<c:ser><c:idx val="0"/><c:order val="0"/>${seriesTitle}<c:cat><c:strRef><c:f>'Gráficas'!$${categoryColumn}$8:$${categoryColumn}$${lastRow}</c:f>${strCache}</c:strRef></c:cat><c:val><c:numRef><c:f>'Gráficas'!$${valueColumn}$8:$${valueColumn}$${lastRow}</c:f>${numCache}</c:numRef></c:val>${type === 'line' ? '<c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>' : ''}</c:ser>`;
    const axisA = type === 'line' ? '-2012345678' : '-2012345677';
    const axisB = type === 'line' ? '2012345678' : '2012345677';
    const plot =
      type === 'line'
        ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:axId val="${axisA}"/><c:axId val="${axisB}"/></c:lineChart>`
        : `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:axId val="${axisA}"/><c:axId val="${axisB}"/></c:barChart>`;
    const axes = `<c:catAx><c:axId val="${axisA}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="${axisB}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="${axisB}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="$#,##0.00" sourceLinked="0"/><c:tickLblPos val="nextTo"/><c:crossAx val="${axisA}"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="es-MX" sz="1400"/><a:t>${esc(title)}</a:t></a:r></a:p></c:rich></c:tx><c:layout/><c:overlay val="0"/></c:title><c:plotArea><c:layout/>${plot}${axes}</c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
  }

  private chartHeader(
    sheet: ExcelJS.Worksheet,
    title: string,
    query: any,
  ): void {
    const imagePath = this.logoPath();
    if (imagePath) {
      const imageId = sheet.workbook.addImage({
        filename: imagePath,
        extension: 'png',
      });
      sheet.addImage(imageId, 'A1:C4');
    }
    sheet.mergeCells('D1:H2');
    sheet.getCell('D1').value = 'IOE BUSINESS';
    sheet.getCell('D1').font = {
      bold: true,
      size: 18,
      color: { argb: 'FF0B3D78' },
    };
    sheet.getCell('D3').value = title;
    sheet.getCell('D3').font = { bold: true, size: 13 };
    sheet.getCell('D4').value =
      `Periodo: ${query.desde ?? ''} a ${query.hasta ?? ''} | Sucursal: ${query.suc || 'Todas'}`;
    sheet.getCell('D4').font = { size: 10, color: { argb: 'FF666666' } };
    sheet.getRow(1).height = 24;
    sheet.getRow(2).height = 24;
    sheet.getRow(3).height = 20;
    sheet.getRow(4).height = 18;
  }

  private header(sheet: ExcelJS.Worksheet, title: string, query: any): void {
    const imagePath = this.logoPath();
    if (imagePath) {
      const imageId = sheet.workbook.addImage({
        filename: imagePath,
        extension: 'png',
      });
      sheet.addImage(imageId, 'A1:C4');
    }
    sheet.mergeCells('D1:H2');
    sheet.getCell('D1').value = 'IOE BUSINESS';
    sheet.getCell('D1').font = {
      bold: true,
      size: 18,
      color: { argb: 'FF0B3D78' },
    };
    sheet.getCell('D3').value = title;
    sheet.getCell('D3').font = { bold: true, size: 13 };
    sheet.getCell('D4').value =
      `Periodo: ${query.desde ?? ''} a ${query.hasta ?? ''} | Sucursal: ${query.suc || 'Todas'}`;
    sheet.getCell('D4').font = { size: 10, color: { argb: 'FF666666' } };
    sheet.getRow(1).height = 24;
    sheet.getRow(2).height = 24;
    sheet.getRow(3).height = 20;
    sheet.getRow(4).height = 18;
  }

  private writeRows(
    sheet: ExcelJS.Worksheet,
    headerRow: number,
    headers: string[],
    rows: any[][],
  ): void {
    this.writeRowsAt(sheet, headerRow, 1, headers, rows, true);
  }

  private writeRowsAt(
    sheet: ExcelJS.Worksheet,
    headerRow: number,
    startColumn: number,
    headers: string[],
    rows: any[][],
    configureSheet = false,
  ): void {
    const header = sheet.getRow(headerRow);
    headers.forEach((value, index) => {
      header.getCell(startColumn + index).value = value;
    });
    header.height = 24;
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0B3D78' },
    };
    header.alignment = {
      vertical: 'middle',
      horizontal: 'center',
      wrapText: true,
    };
    rows.forEach((values, rowIndex) => {
      const row = sheet.getRow(headerRow + 1 + rowIndex);
      values.forEach((value, colIndex) => {
        row.getCell(startColumn + colIndex).value = value;
      });
      row.alignment = { vertical: 'middle' };
      row.height = 18;
    });
    for (let col = 1; col <= headers.length; col++) {
      const cell = sheet.getColumn(startColumn + col - 1);
      cell.width = Math.min(28, Math.max(13, headers[col - 1].length + 3));
    }
    if (configureSheet) {
      sheet.views = [{ state: 'frozen', ySplit: headerRow }];
      sheet.autoFilter = {
        from: { row: headerRow, column: startColumn },
        to: { row: headerRow, column: startColumn + headers.length - 1 },
      };
    }
  }

  private currencyCell(
    sheet: ExcelJS.Worksheet,
    row: number,
    column: number,
  ): void {
    sheet.getCell(row, column).numFmt = moneyFormat;
  }

  private currencyColumn(
    sheet: ExcelJS.Worksheet,
    column: number,
    start: number,
    end: number,
  ): void {
    for (let row = start; row <= end; row++)
      sheet.getCell(row, column).numFmt = moneyFormat;
  }

  private sheetOptions() {
    return { properties: { defaultRowHeight: 18, showGridLines: false } };
  }

  private logoPath(): string | undefined {
    const source = join(
      process.cwd(),
      'src',
      'assets',
      'images',
      'ioe-logo-original.png',
    );
    const fallback = join(
      process.cwd(),
      'dist',
      'assets',
      'images',
      'ioe-logo-original.png',
    );
    return existsSync(source)
      ? source
      : existsSync(fallback)
        ? fallback
        : undefined;
  }

  private formatAnnualPeriod(value: unknown): string {
    const raw = String(value ?? '').trim();
    const match = /^(\d{4})-(\d{2})$/.exec(raw);
    if (!match) return raw;
    const months = [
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
    const month = Number(match[2]);
    return month >= 1 && month <= 12 ? `${match[1]}-${months[month - 1]}` : raw;
  }
}
