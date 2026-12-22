import { ForbiddenException } from '@nestjs/common';
import { fechaEnZona } from '../../common/time/fecha-zona';
import { CajaGeneralService } from './caja-general.service';

const actor = {
  sub: 42,
  idUsuario: 42,
  roleId: 1,
  username: 'ADMIN',
  suc: 'DF01',
} as never;

it('no consulta operadores sin lectura de Caja', async () => {
  const { service, dataSource } = createService();
  await expect(service.getOperadores(actor)).rejects.toThrow(ForbiddenException);
  expect(dataSource.query).not.toHaveBeenCalled();
});

it('limita operadores a UMS y permite identificar al propio usuario', async () => {
  const { service, dataSource } = createService({
    permissions: { canRead: true },
    scope: { accesoTotal: false, sucursales: ['DF02', '000'] },
  });
  await service.getOperadores(actor);
  expect(dataSource.query).toHaveBeenCalledWith(
    expect.stringContaining('IN (@1)'), [42, 'DF02'],
  );
});

function createService(options?: {
  permissions?: Partial<{
    canRead: boolean;
    canCreate: boolean;
    canUpdate: boolean;
    canDelete: boolean;
  }>;
  scope?: { accesoTotal: boolean; sucursales: string[] };
}) {
  const dataSource = { query: jest.fn().mockResolvedValue([]) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const accessService = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      ...options?.permissions,
    }),
    getUserBranchScope: jest
      .fn()
      .mockResolvedValue(
        options?.scope ?? { accesoTotal: false, sucursales: ['DF01'] },
      ),
  };
  return {
    service: new CajaGeneralService(
      dataSource as never,
      audit as never,
      accessService as never,
    ),
    dataSource,
    audit,
    accessService,
  };
}

describe('Caja General: permisos CRUD y alcance de sucursal', () => {
  it('lee sucursales solo con R, filtra UMS exacto y quita 000', async () => {
    const { service, dataSource, accessService } = createService({
      permissions: { canRead: true },
      scope: { accesoTotal: false, sucursales: ['DF04', '000', 'DF04'] },
    });
    dataSource.query.mockResolvedValueOnce([
      { SUC: 'DF04', DESC: 'Sucursal 4' },
    ]);

    await expect(service.getSucursales(actor)).resolves.toEqual({
      ok: true,
      items: [{ SUC: 'DF04', DESC: 'Sucursal 4' }],
    });
    expect(accessService.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      actor,
      'PV_ENTREGA_CG',
      'caja-general',
      true,
    );
    expect(accessService.getUserBranchScope).toHaveBeenCalledWith(
      actor,
      'PV_ENTREGA_CG',
    );
    expect(dataSource.query.mock.calls[0][0]).toContain('IN (@0)');
    expect(dataSource.query.mock.calls[0][0]).toContain("<> '000'");
    expect(dataSource.query.mock.calls[0][1]).toEqual(['DF04']);
  });

  it('deniega la lista de sucursales sin R antes de consultar DAT_SUC', async () => {
    const { service, dataSource, accessService } = createService();

    await expect(service.getSucursales(actor)).rejects.toThrow(
      'Sin permiso CRUD',
    );
    expect(accessService.getUserBranchScope).not.toHaveBeenCalled();
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('permite todas las sucursales solo cuando AccessService marca total explícito', async () => {
    const { service, dataSource } = createService({
      permissions: { canRead: true },
      scope: { accesoTotal: true, sucursales: [] },
    });
    dataSource.query.mockResolvedValueOnce([
      { SUC: 'DF01', DESC: 'Sucursal 1' },
    ]);

    await service.getSucursales(actor);

    expect(dataSource.query.mock.calls[0][0]).not.toContain('IN (@');
    expect(dataSource.query.mock.calls[0][0]).toContain("<> '000'");
    expect(dataSource.query.mock.calls[0][1]).toEqual([]);
  });

  it('usa fallback solo para SUC propia válida cuando no hay UMS exacto', async () => {
    const { service, dataSource, accessService } = createService({
      permissions: { canRead: true },
      scope: { accesoTotal: false, sucursales: [] },
    });
    dataSource.query
      .mockResolvedValueOnce([{ SUC: 'DF01' }])
      .mockResolvedValueOnce([{ SUC: 'DF01' }]);

    await expect(
      service.getOpvPendientes(
        { suc: 'DF01', fcn: '2026-12-18' } as never,
        actor,
      ),
    ).resolves.toMatchObject({ ok: true, suc: 'DF01' });
    expect(accessService.getUserBranchScope).toHaveBeenCalledWith(
      actor,
      'PV_ENTREGA_CG',
    );
    expect(dataSource.query.mock.calls[0][0]).toContain('FROM dbo.DAT_SUC');
    expect(dataSource.query.mock.calls[0][1]).toEqual(['DF01']);
  });

  it('deniega fallback propio inexistente y no consulta OPV', async () => {
    const { service, dataSource } = createService({
      permissions: { canRead: true },
      scope: { accesoTotal: false, sucursales: [] },
    });
    dataSource.query.mockResolvedValueOnce([]);

    await expect(
      service.getOpvPendientes(
        { suc: 'DF99', fcn: '2026-12-18' } as never,
        { ...actor, suc: 'DF99' } as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.query).toHaveBeenCalledTimes(1);
    expect(dataSource.query.mock.calls[0][0]).toContain('FROM dbo.DAT_SUC');
  });

  it('no permite roleId 1, username ADMIN ni SUC propia saltarse UMS con otro módulo', async () => {
    const { service, dataSource, accessService } = createService({
      permissions: { canRead: true },
      scope: { accesoTotal: false, sucursales: ['DF04'] },
    });

    await expect(
      service.getOpvPendientes(
        { suc: 'DF01', fcn: '2026-12-18' } as never,
        actor,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(accessService.getUserBranchScope).toHaveBeenCalledWith(
      actor,
      'PV_ENTREGA_CG',
    );
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('no infiere CRUD por roleId 1 ni username ADMIN', async () => {
    const { service, dataSource, accessService } = createService();

    await expect(
      service.getOpvPendientes(
        { suc: 'DF01', fcn: '2026-12-18' } as never,
        actor,
      ),
    ).rejects.toThrow('Sin permiso CRUD');
    expect(accessService.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      actor,
      'PV_ENTREGA_CG',
      'caja-general',
      true,
    );
    expect(accessService.getUserBranchScope).not.toHaveBeenCalled();
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('GET requiere solo R', async () => {
    const { service, dataSource } = createService({
      permissions: { canRead: true, canCreate: false, canUpdate: false },
    });
    dataSource.query.mockResolvedValueOnce([{ total: 1 }]);

    await expect(
      service.getOpvPendientes(
        { suc: 'DF01', fcn: '2026-12-18' } as never,
        actor,
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });

  it.each([
    { canRead: true, canCreate: false, canUpdate: true },
    { canRead: true, canCreate: true, canUpdate: false },
  ])(
    'resumen OPV requiere R+C+U antes del SP sincronizador: %p',
    async (permissions) => {
      const { service, dataSource, accessService } = createService({
        permissions,
      });

      await expect(
        service.getResumenOpv(
          { suc: 'DF01', opv: '5001', fcn: '2026-12-18' } as never,
          actor,
        ),
      ).rejects.toThrow('Sin permiso CRUD');
      expect(accessService.getUserBranchScope).not.toHaveBeenCalled();
      expect(dataSource.query).not.toHaveBeenCalled();
    },
  );

  it('cierre requiere C, sin heredar R ni U', async () => {
    const { service, dataSource } = createService({
      permissions: { canRead: false, canCreate: true, canUpdate: false },
    });

    await expect(
      service.cerrarEntregaOpv(
        { suc: 'DF01', opv: '5001', fcn: '2026-12-18' } as never,
        actor,
        null,
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(dataSource.query).toHaveBeenCalledTimes(1);
    expect(dataSource.query.mock.calls[0][0]).toContain(
      'sp_cg_cerrar_entrega_opv',
    );
  });

  it('reactivación requiere U, sin heredar R ni C', async () => {
    const { service, dataSource } = createService({
      permissions: { canRead: false, canCreate: false, canUpdate: true },
    });
    const fcn = fechaEnZona(new Date());

    await expect(
      service.reactivarEntregaOpv(
        { suc: 'DF01', opv: '5001', fcn } as never,
        actor,
        null,
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(dataSource.query.mock.calls[0][0]).toContain(
      'sp_cg_reactivar_entrega_opv',
    );
  });

  it('deniega cierre sin C y reactivación sin U antes de tocar datos', async () => {
    const cierre = createService({
      permissions: { canRead: true, canCreate: false, canUpdate: true },
    });
    await expect(
      cierre.service.cerrarEntregaOpv(
        { suc: 'DF01', opv: '5001', fcn: '2026-12-18' } as never,
        actor,
        null,
      ),
    ).rejects.toThrow('Sin permiso CRUD');
    expect(cierre.accessService.getUserBranchScope).not.toHaveBeenCalled();
    expect(cierre.dataSource.query).not.toHaveBeenCalled();

    const reactivacion = createService({
      permissions: { canRead: true, canCreate: true, canUpdate: false },
    });
    await expect(
      reactivacion.service.reactivarEntregaOpv(
        { suc: 'DF01', opv: '5001', fcn: fechaEnZona(new Date()) } as never,
        actor,
        null,
      ),
    ).rejects.toThrow('Sin permiso CRUD');
    expect(
      reactivacion.accessService.getUserBranchScope,
    ).not.toHaveBeenCalled();
    expect(reactivacion.dataSource.query).not.toHaveBeenCalled();
  });
});
