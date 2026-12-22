import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { VentasService } from './ventas.service';

describe('VentasService', () => {
  const dataSource = { query: jest.fn() } as unknown as DataSource;
  const access = { getEffectiveCrudPermissions: jest.fn(), hasExplicitFrontTotal: jest.fn(async (id: number) => id === 101) };
  const service = new VentasService(dataSource, access as any);
  const admin = {
    sub: 101,
    roleId: 0,
    username: 'admin',
    suc: null,
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
    });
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

  it('no concede alcance global por rol o usuario fijo', async () => {
    expect(await (service as any).canViewAllBranches({ sub: 101, roleId: 2 })).toBe(true);
    expect(await (service as any).canViewAllBranches({ roleId: 15011, username: 'freddymh06' })).toBe(false);
    expect(await (service as any).canViewAllBranches({ roleId: 4002, username: '5001' })).toBe(false);
    expect(await (service as any).canViewAllBranches({ sub: 102, roleId: 0, username: 'admin' })).toBe(false);
  });
  it('rechaza escritura de proyección fuera de asignaciones o sin sucursal', async () => {
    (dataSource.query as jest.Mock).mockResolvedValue([{ SUC: 'DF01' }]);
    const user = { roleId: 15011, username: 'freddymh06', suc: 'DF01' } as any;
    await expect(service.saveProyeccionConfig({ anioObjetivo: 2027, suc: 'DF04' } as any, user)).rejects.toThrow('No autorizado');
    await expect(service.saveProyeccionConfig({ anioObjetivo: 2027, suc: '' } as any, user)).rejects.toThrow('No autorizado');
  });
  it('respeta sucursales asignadas sin ampliar Córdoba y reconoce MOD_VENTAS', async () => {
    (dataSource.query as jest.Mock).mockResolvedValueOnce([{ SUC: 'DF04' }]);
    const allowed = await (service as any).resolveAuthorizedSucs({ username: 'encargado', roleId: 13008, suc: 'DF01' });
    expect(allowed).toEqual(['DF04']);
    expect((service as any).canAccessSucursal('CORDOBA', allowed)).toBe(false);
    expect((dataSource.query as jest.Mock).mock.calls[0][0]).toContain('MOD_VENTAS');
  });
  it('bloquea búsquedas sin sucursal autorizada', async () => {
    (dataSource.query as jest.Mock).mockResolvedValueOnce([]);
    await expect(service.searchClientes('ab', '', { username: 'usuario', roleId: 13008, suc: null } as any)).rejects.toThrow('sin sucursales autorizadas');
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });
  it('no concede alcance global solo por rol 1', async () => {
    expect(await (service as any).canViewAllBranches({ sub: 101, roleId: 2 })).toBe(true);
    expect(await (service as any).canViewAllBranches({ roleId: 1, username: 'usuario' })).toBe(false);
    expect(await (service as any).canViewAllBranches({ sub: 102, roleId: 0, username: 'admin' })).toBe(false);
  });
  it('no presenta agregado Córdoba cuando falta una sucursal autorizada', async () => {
    (dataSource.query as jest.Mock)
      .mockResolvedValueOnce([{ suc: 'DF04', anio: 2025, mes: 1, ventaNeta: 100 }])
      .mockResolvedValueOnce([{ suc: 'DF04', nombre: 'Sucursal' }]);
    const rows = await (service as any).getProjectionBranchPerformance(2026, '', false, ['DF04', 'DF14'], { base: 0.1 });
    expect(rows.map((row: any) => row.suc)).toEqual(['DF04']);
  });
  it('limita 5001 y jefe de ventas a vínculos activos del módulo', async () => {
    (dataSource.query as jest.Mock).mockResolvedValueOnce([{ SUC: 'DF01' }, { SUC: 'DF04' }]).mockResolvedValueOnce([{ SUC: 'DF05' }]);
    expect(await (service as any).resolveAuthorizedSucs({ username: '5001', roleId: 4002, suc: 'DF01' })).toEqual(['DF01', 'DF04']);
    expect(await (service as any).resolveAuthorizedSucs({ username: 'freddymh06', roleId: 15011, suc: 'DF01' })).toEqual(['DF05']);
    expect((service as any).canAccessSucursal('DF14', ['DF01', 'DF04'])).toBe(false);
  });
  it('usa sucursal propia solo cuando no hay vínculos y rechaza ausencia', async () => {
    (dataSource.query as jest.Mock).mockResolvedValue([]);
    await expect((service as any).resolveAuthorizedSucs({ username: 'u', suc: 'DF06' })).resolves.toEqual(['DF06']);
    await expect((service as any).resolveAuthorizedSucs({ username: 'u', suc: null })).rejects.toThrow('sin sucursales autorizadas');
  });
  it('niega guardar proyección sin banderas CRUD del módulo', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValueOnce({
      canRead: true,
      canCreate: true,
      canUpdate: false,
      canDelete: false,
    });
    await expect(service.saveProyeccionConfig({ anioObjetivo: 2027, suc: 'DF01' } as any,
      { roleId: 15011, username: 'freddymh06', suc: 'DF01' } as any)).rejects.toThrow('permisos de creación y actualización');
    expect(dataSource.query).not.toHaveBeenCalled();
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'freddymh06' }),
      'MOD_VENTAS',
      'MOD_VENTAS',
      true,
    );
  });
  it('usa los permisos C y U efectivos del par Front/Backend', async () => {
    (dataSource.query as jest.Mock).mockResolvedValueOnce([{ SUC: 'DF01' }]);
    await expect(service.saveProyeccionConfig({ anioObjetivo: 2027, suc: 'DF01' } as any,
      { roleId: 4002, username: 'freddymh06', suc: 'DF01' } as any)).resolves.toMatchObject({
        ok: true,
        suc: 'DF01',
      });
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'freddymh06' }),
      'MOD_VENTAS',
      'MOD_VENTAS',
      true,
    );
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('MERGE dbo.VENTAS_PROYECCION_CONFIG'),
      expect.any(Array),
    );
  });
  it('no guarda proyección con CRUD concedido si falta asignación de sucursal', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValueOnce({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: false,
    });
    (dataSource.query as jest.Mock).mockResolvedValueOnce([]);
    const user = {
      sub: 202,
      roleId: 15011,
      username: 'freddymh06',
      suc: null,
    } as any;

    await expect(
      service.saveProyeccionConfig(
        { anioObjetivo: 2027, suc: 'DF04' } as any,
        user,
      ),
    ).rejects.toThrow('sin sucursales autorizadas');

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'MOD_VENTAS',
      'MOD_VENTAS',
      true,
    );
    expect(dataSource.query).toHaveBeenCalledTimes(1);
    expect((dataSource.query as jest.Mock).mock.calls[0][0]).toContain(
      'FROM dbo.USR_MOD_SUC',
    );
    expect((dataSource.query as jest.Mock).mock.calls.some(([sql]) =>
      String(sql).includes('MERGE dbo.VENTAS_PROYECCION_CONFIG') ||
      String(sql).includes("OBJECT_ID('dbo.VENTAS_PROYECCION_CONFIG'"),
    )).toBe(false);
  });
  it('aplica sucursal asignada aun con permiso de edición', async () => {
    (dataSource.query as jest.Mock).mockResolvedValueOnce([{ SUC: 'DF01' }]);
    await expect(service.saveProyeccionConfig({ anioObjetivo: 2027, suc: 'DF04' } as any,
      { roleId: 15011, username: 'freddymh06', suc: 'DF01' } as any)).rejects.toThrow('No autorizado');
    expect(dataSource.query).toHaveBeenCalledTimes(1);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'freddymh06' }),
      'MOD_VENTAS',
      'MOD_VENTAS',
      true,
    );
  });
});
