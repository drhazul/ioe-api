import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import { VentasService } from './ventas.service';
import type { JwtPayload } from '../auth/jwt.strategy';

interface PdfStream extends NodeJS.ReadableStream {
  end(): void;
}

interface PrinterLike {
  createPdfKitDocument(definition: TDocumentDefinitions): Promise<PdfStream>;
}

/* eslint-disable @typescript-eslint/no-require-imports */
const Printer = (
  require('pdfmake/js/Printer') as {
    default: new (
      fonts: unknown,
      vfs: unknown,
      resolver: unknown,
    ) => PrinterLike;
  }
).default;
const virtualfs = (require('pdfmake/js/virtual-fs') as { default: unknown })
  .default;
const URLResolver = (
  require('pdfmake/js/URLResolver') as {
    default: new (vfs: unknown) => unknown;
  }
).default;
/* eslint-enable @typescript-eslint/no-require-imports */

@Injectable()
export class VentasPdfService {
  private readonly printer = new Printer(
    {
      Roboto: {
        normal: this.font('Roboto-Regular.ttf'),
        bold: this.font('Roboto-Medium.ttf'),
        italics: this.font('Roboto-Italic.ttf'),
        bolditalics: this.font('Roboto-MediumItalic.ttf'),
      },
    },
    virtualfs,
    new URLResolver(virtualfs),
  );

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

    const definition =
      normalized === 'general'
        ? this.generalDefinition(data, query)
        : normalized === 'productos'
          ? this.matrixDefinition(
              'Ventas por producto',
              data,
              query,
              'productos',
            )
          : this.matrixDefinition(
              'Ventas por cliente',
              data,
              query,
              'clientes',
            );

    const document = await this.printer.createPdfKitDocument(definition);
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document.on('error', reject);
      document.end();
    });
  }

  async generateProyeccion(query: any, user: JwtPayload): Promise<Buffer> {
    const data = await this.ventas.getProyeccion(query, user);
    const monthly = (data.meses ?? []).map((row: any) => [
      row.etiqueta,
      money(row.base),
      money(row.ventaReal),
      money(row.diferenciaBase),
      `${Number(row.cumplimientoBaseAcumulado ?? 0).toFixed(2)}%`,
    ]);
    const branches = (data.desempenoSucursales ?? []).map((row: any) => [
      row.suc ?? '',
      row.nombre ?? '',
      money(row.metaBase),
      money(row.ventaReal),
      money(row.diferencia),
      `${Number(row.cumplimiento ?? 0).toFixed(2)}%`,
      Number(row.cumplimiento ?? 0) >= 100 ? 'Cumple' : 'Atención',
    ]);
    return this.render(
      this.baseDefinition('Metas y proyección de ventas', query, [
        this.table(
          'Resumen',
          ['INDICADOR', 'VALOR'],
          [
            ['Meta conservadora', money(data.escenarios?.conservador)],
            ['Meta base', money(data.escenarios?.base)],
            ['Meta optimista', money(data.escenarios?.optimista)],
            ['Venta real', money(data.ventaRealObjetivo)],
            [
              'Cumplimiento meta base',
              `${Number(data.cumplimientoBase ?? 0).toFixed(2)}%`,
            ],
            ['Diferencia', money(data.diferenciaBase)],
          ],
        ),
        this.table(
          'Seguimiento mensual',
          [
            'MES',
            'META BASE',
            'VENTA REAL',
            'DIFERENCIA',
            'CUMPLIMIENTO ACUMULADO',
          ],
          monthly,
        ),
        this.table(
          'Comparativo por sucursal',
          [
            'SUCURSAL',
            'NOMBRE',
            'META BASE',
            'VENTA REAL',
            'DIFERENCIA',
            'CUMPLIMIENTO',
            'ESTADO',
          ],
          branches,
        ),
      ]),
    );
  }

  private async render(definition: TDocumentDefinitions): Promise<Buffer> {
    const document = await this.printer.createPdfKitDocument(definition);
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document.on('error', reject);
      document.end();
    });
  }

  private generalDefinition(data: any, query: any): TDocumentDefinitions {
    const summary = data.resumen ?? {};
    const branches = (data.sucursales ?? []).map((row: any) => [
      row.suc ?? '',
      row.nombre ?? '',
      money(row.ventaNeta),
      String(row.tickets ?? 0),
    ]);
    const products = (data.productos ?? []).map((row: any) => [
      row.art ?? row.upc ?? '',
      row.descripcion ?? 'Sin descripción',
      number(row.unidades),
      money(row.ventaNeta),
    ]);
    return this.baseDefinition('Reporte general de ventas', query, [
      this.table(
        'Indicadores',
        ['INDICADOR', 'VALOR'],
        [
          ['Venta bruta', money(summary.ventaBruta)],
          ['Devoluciones', money(summary.devoluciones)],
          ['Venta neta', money(summary.ventaNeta)],
          ['Tickets', String(summary.tickets ?? 0)],
          ['Unidades', number(summary.unidades)],
          ['Clientes', String(summary.clientes ?? 0)],
          ['Ticket promedio', money(summary.ticketPromedio)],
        ],
      ),
      this.table(
        'Resumen por sucursal',
        ['SUCURSAL', 'NOMBRE', 'VENTA NETA', 'TICKETS'],
        branches,
      ),
      this.table(
        'Productos estrella',
        ['ARTÍCULO', 'PRODUCTO', 'UNIDADES', 'VENTA NETA'],
        products,
      ),
    ]);
  }

  private matrixDefinition(
    title: string,
    data: any,
    query: any,
    kind: 'clientes' | 'productos',
  ): TDocumentDefinitions {
    const columns = (data.columnas ?? []).map((column: any) =>
      String(column.label ?? ''),
    );
    const clientesPorProducto =
      kind === 'clientes' &&
      Boolean(query.producto?.trim() || query.productoId?.trim());
    const unidades = query.vista === 'unidades';
    const totalValue = (row: any) =>
      Number(
        unidades
          ? (row.totalUnidades ?? 0)
          : kind === 'productos'
            ? (row.totalVenta ?? 0)
            : (row.total ?? 0),
      );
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
      const values = columns.map((_: string, index: number) => {
        const key = data.columnas[index]?.key;
        return unidades
          ? number(row.unidades?.[key])
          : money(row.valores?.[key]);
      });
      return kind === 'productos'
        ? [
            row.art ?? row.upc ?? '',
            row.producto ?? '',
            row.suc ?? '',
            ...values,
            unidades ? number(row.totalUnidades) : money(row.totalVenta),
          ]
        : clientesPorProducto
          ? [
              row.idc ?? '',
              row.cliente ?? '',
              row.suc ?? '',
              ...values,
              unidades ? number(row.totalUnidades) : money(row.total),
              participationTotal === 0
                ? '0.00%'
                : `${(((unidades ? Number(row.totalUnidades ?? 0) : Number(row.total ?? 0)) / participationTotal) * 100).toFixed(2)}%`,
            ]
          : [
              row.idc ?? '',
              row.cliente ?? '',
              row.suc ?? '',
              ...values,
              unidades ? number(row.totalUnidades) : money(row.total),
            ];
    });
    const totals =
      kind === 'productos'
        ? [
            '',
            'TOTAL PRODUCTOS',
            '',
            ...columns.map((_: string, index: number) =>
              unidades
                ? number(
                    (data.filas ?? []).reduce(
                      (sum: number, row: any) =>
                        sum +
                        Number(row.unidades?.[data.columnas[index]?.key] ?? 0),
                      0,
                    ),
                  )
                : money(
                    (data.filas ?? []).reduce(
                      (sum: number, row: any) =>
                        sum +
                        Number(row.valores?.[data.columnas[index]?.key] ?? 0),
                      0,
                    ),
                  ),
            ),
            unidades
              ? number(
                  (data.filas ?? []).reduce(
                    (sum: number, row: any) =>
                      sum + Number(row.totalUnidades ?? 0),
                    0,
                  ),
                )
              : money(
                  (data.filas ?? []).reduce(
                    (sum: number, row: any) =>
                      sum + Number(row.totalVenta ?? 0),
                    0,
                  ),
                ),
          ]
        : clientesPorProducto
          ? [
              '',
              'TOTAL PRODUCTO',
              '',
              ...columns.map((_: string, index: number) =>
                unidades
                  ? number(
                      (data.filas ?? []).reduce(
                        (sum: number, row: any) =>
                          sum +
                          Number(
                            row.unidades?.[data.columnas[index]?.key] ?? 0,
                          ),
                        0,
                      ),
                    )
                  : money(
                      (data.filas ?? []).reduce(
                        (sum: number, row: any) =>
                          sum +
                          Number(row.valores?.[data.columnas[index]?.key] ?? 0),
                        0,
                      ),
                    ),
              ),
              unidades
                ? number(
                    (data.filas ?? []).reduce(
                      (sum: number, row: any) =>
                        sum + Number(row.totalUnidades ?? 0),
                      0,
                    ),
                  )
                : money(grandTotal),
              '100.00%',
            ]
          : [
              '',
              'TOTAL MES',
              '',
              ...columns.map((_: string, index: number) =>
                unidades
                  ? number(
                      (data.filas ?? []).reduce(
                        (sum: number, row: any) =>
                          sum +
                          Number(
                            row.unidades?.[data.columnas[index]?.key] ?? 0,
                          ),
                        0,
                      ),
                    )
                  : money(
                      (data.filas ?? []).reduce(
                        (sum: number, row: any) =>
                          sum +
                          Number(row.valores?.[data.columnas[index]?.key] ?? 0),
                        0,
                      ),
                    ),
              ),
              unidades
                ? number(
                    (data.filas ?? []).reduce(
                      (sum: number, row: any) =>
                        sum + Number(row.totalUnidades ?? 0),
                      0,
                    ),
                  )
                : money(grandTotal),
            ];
    const metric = unidades ? 'UNIDADES' : '$';
    const headers =
      kind === 'productos'
        ? [
            'ARTÍCULO',
            'PRODUCTO',
            'SUCURSAL',
            ...columns.map((column) => `${column} ${metric}`),
            `TOTAL ${metric}`,
          ]
        : clientesPorProducto
          ? [
              'CLIENT ID',
              'CLIENTE',
              'SUCURSAL',
              ...columns.map((column) => `${column} ${metric}`),
              `TOTAL ${metric}`,
              '% PARTICIPACIÓN',
            ]
          : [
              'CLIENT ID',
              'CLIENTE',
              'SUCURSAL',
              ...columns.map((column) => `${column} ${metric}`),
              `TOTAL ${metric}`,
            ];
    return this.baseDefinition(title, query, [
      this.table(
        kind === 'productos'
          ? 'Matriz de ventas por producto'
          : 'Matriz de ventas por cliente',
        headers,
        [...rows, totals],
      ),
    ]);
  }

  private table(title: string, headers: string[], rows: any[][]): any[] {
    return [
      { text: title, style: 'section' },
      {
        table: {
          headerRows: 1,
          widths: headers.map(() => '*'),
          body: [headers, ...(rows.length ? rows : [headers.map(() => '-')])],
        },
        layout: 'lightHorizontalLines',
      },
    ];
  }

  private baseDefinition(
    title: string,
    query: any,
    content: any[],
  ): TDocumentDefinitions {
    const logo = this.logoData();
    return {
      pageSize: 'A3',
      pageOrientation: 'landscape',
      pageMargins: [24, 88, 24, 30],
      defaultStyle: { font: 'Roboto', fontSize: 7 },
      styles: {
        title: { fontSize: 16, bold: true, color: '#0B3D78' },
        section: { fontSize: 10, bold: true, margin: [0, 8, 0, 4] },
        tableHeader: { bold: true, color: '#FFFFFF', fillColor: '#0B3D78' },
      },
      header: {
        margin: [24, 12, 24, 0],
        columns: [
          logo
            ? { image: logo, width: 78, height: 41, margin: [0, 0, 14, 0] }
            : { text: 'IOE BUSINESS', style: 'title', width: 110 },
          {
            stack: [
              { text: title, bold: true, fontSize: 11 },
              {
                text: `Periodo: ${query.desde ?? ''} a ${query.hasta ?? ''} | Sucursal: ${query.suc || 'Todas'}`,
                fontSize: 8,
              },
            ],
          },
        ],
      },
      footer: (page: number, pages: number) => ({
        text: `Página ${page} de ${pages}`,
        alignment: 'right',
        margin: [24, 0, 24, 12],
        fontSize: 7,
        color: '#666666',
      }),
      content: content.flat(),
    };
  }

  private font(file: string): string {
    const source = join(process.cwd(), 'src', 'assets', 'fonts', file);
    return existsSync(source)
      ? source
      : join(process.cwd(), 'dist', 'assets', 'fonts', file);
  }

  private logoData(): string | undefined {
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
    const path = existsSync(source) ? source : fallback;
    return existsSync(path)
      ? `data:image/png;base64,${readFileSync(path).toString('base64')}`
      : undefined;
  }
}

function number(value: unknown): string {
  return Number(value ?? 0).toFixed(2);
}
function money(value: unknown): string {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value ?? 0));
}
