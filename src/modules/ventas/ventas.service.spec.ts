import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { VentasService } from './ventas.service';

describe('VentasService', () => {
  const dataSource = { query: jest.fn() } as unknown as DataSource;
  const service = new VentasService(dataSource);
  const admin = {
    roleId: 1,
    username: 'admin',
    suc: null,
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    (dataSource.query as jest.Mock).mockImplementation((sql: string) => {
      if (sql.includes('ventaBruta')) {
        return Promise.resolve([
          {
            ventaBruta: 1000,
            devoluciones: 100,
            ventaNeta: 900,
            tickets: 4,
            clientes: 3,
          },
        ]);
      }
      if (sql.includes('AS unidades'))
        return Promise.resolve([{ unidades: 7 }]);
      if (sql.includes('SELECT TOP 10') && sql.includes('AS art')) {
        return Promise.resolve([
          {
            art: 'A1',
            upc: 'U1',
            descripcion: 'Producto 1',
            unidades: 7,
            ventaNeta: 900,
          },
        ]);
      }
      return Promise.resolve([
        {
          suc: 'DF01',
          nombre: 'Sucursal 1',
          ventaBruta: 1000,
          ventaNeta: 900,
          tickets: 4,
        },
      ]);
    });
  });

  it('aplica la consulta fuente de ventas por formas de pago y cancelaciones', async () => {
    const result = await service.getResumen(
      { desde: '2026-12-01', hasta: '2026-12-04' } as any,
      admin,
    );

    expect(result.resumen).toMatchObject({
      ventaBruta: 1000,
      devoluciones: 100,
      ventaNeta: 900,
      tickets: 4,
      unidades: 7,
      ticketPromedio: 225,
    });
    expect(result.reglas).toMatchObject({
      fuenteImporte: 'PV_CTR_FOL_FORM.IMPD',
      fechaVenta: 'PV_CTR_FOL_FORM.FCN',
      formasPago: ['EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE'],
      estadosExcluidos: ['ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA'],
      creditoPendienteExcluido: true,
    });

    const sql = (dataSource.query as jest.Mock).mock.calls
      .map(([statement]) => String(statement))
      .join('\n');
    expect(sql).toContain(
      "IN ('EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO 3RO', 'CHEQUE')",
    );
    expect(sql).toContain(
      "IN ('ANULADO', 'ANULADA', 'CANCELADO', 'CANCELADA')",
    );
    expect(sql).toContain('PV_CTR_FOL_FORM pf');
    expect(sql).toContain('pf.IMPD');
  });

  it('rechaza periodos mayores a 366 días', async () => {
    await expect(
      service.getResumen(
        { desde: '2025-01-01', hasta: '2026-12-31' } as any,
        admin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('permite al jefe de ventas consultar todas las sucursales', async () => {
    const result = await service.getResumen(
      { desde: '2026-12-01', hasta: '2026-12-04' } as any,
      { roleId: 15011, username: 'jefe.ventas', suc: 'DF01' } as any,
    );

    expect(result.filtros.suc).toBeNull();
    const sql = (dataSource.query as jest.Mock).mock.calls
      .map(([statement]) => String(statement))
      .join('\n');
    expect(sql).not.toContain('FROM dbo.USR_MOD_SUC');
  });
});
