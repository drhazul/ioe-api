import { ForbiddenException } from '@nestjs/common';
import { DatArtAccess } from './datart-access';

describe('DatArtAccess', () => {
  const user = { sub: 5, roleId: 9, suc: 'DF01', username: 'test' } as any;
  const flags = {
    canRead: true,
    canCreate: false,
    canUpdate: true,
    canDelete: false,
  };
  it('exige la capacidad solicitada y sucursal asignada, sin acoplar R a C/U/D', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: false, sucursales: ['df04'] }),
    };
    const service = new DatArtAccess(access as any);
    const scope = await service.resolve(user, 'canUpdate');
    expect(scope).toEqual(['DF04']);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAA_CAT',
      'datart',
      true,
    );
    expect(() => service.assertBranch(scope, 'df04')).not.toThrow();
    expect(() => service.assertBranch(scope, 'DF01')).toThrow(
      ForbiddenException,
    );
    await expect(service.resolve(user, 'canCreate')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('permite baja y carga de ajuste por su bandera aun si R no está concedido', async () => {
    const permissions = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: false,
        canCreate: false,
        canUpdate: true,
        canDelete: true,
      }),
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const service = new DatArtAccess(permissions as any);

    await expect(
      service.resolveForFront(user, 'DAT_JAA_TRAS', 'canDelete'),
    ).resolves.toEqual(['DF04']);
    await expect(
      service.resolveForFront(user, 'DAT_JAA_TRAS', 'canUpdate'),
    ).resolves.toEqual(['DF04']);
    await expect(
      service.resolveForFront(user, 'DAT_JAA_TRAS', 'canRead'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('usa sucursal propia cuando no hay asignaciones, sin permitir 000', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: false, sucursales: [] }),
    };
    const service = new DatArtAccess(access as any);
    expect(await service.resolve(user, 'canRead')).toEqual(['DF01']);
    await expect(
      service.resolve({ ...user, suc: '000' }, 'canRead'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('respeta el CRUD efectivo de DAT_JAA_TRAS y usa sus propias asignaciones', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const service = new DatArtAccess(access as any);
    expect(
      await service.resolveForFront(user, 'DAT_JAA_TRAS', 'canRead'),
    ).toEqual(['DF04']);
    expect(
      await service.resolveForFront(user, 'DAT_JAA_TRAS', 'canUpdate'),
    ).toEqual(['DF04']);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAA_TRAS',
      'datart',
      true,
    );
    expect(access.getUserBranchScope).toHaveBeenCalledWith(
      user,
      'DAT_JAA_TRAS',
    );
  });
  it('usa CRUD y sucursales del Front Insumos solo para lectura de artículos', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const service = new DatArtAccess(access as any);
    await expect(
      service.resolveForFront(user, 'DAT_JAO_INSUMO_MAQUILADO', 'canRead'),
    ).resolves.toEqual(['DF04']);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_INSUMO_MAQUILADO',
      'traspasos-almacenes',
      true,
    );
    await expect(
      service.resolveForFront(user, 'DAT_JAO_INSUMO_MAQUILADO', 'canUpdate'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('respeta el CRUD efectivo de PV_CAJAS y usa sus propias asignaciones', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: false, sucursales: ['DF04'] }),
    };
    const service = new DatArtAccess(access as any);
    expect(await service.resolveForFront(user, 'PV_CAJAS', 'canRead')).toEqual([
      'DF04',
    ]);
    expect(
      await service.resolveForFront(user, 'PV_CAJAS', 'canUpdate'),
    ).toEqual(['DF04']);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledTimes(2);
    expect(access.getUserBranchScope).toHaveBeenCalledTimes(2);
  });
  it('deja que otros Front mapeados respeten su CRUD efectivo y sus sucursales', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: false, sucursales: ['DF04'] }),
    };
    const service = new DatArtAccess(access as any);
    expect(
      await service.resolveForFront(user, 'DAT_JAA_MB51', 'canUpdate'),
    ).toEqual(['DF04']);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAA_MB51',
      'datart',
      true,
    );
    expect(access.getUserBranchScope).toHaveBeenCalledWith(
      user,
      'DAT_JAA_MB51',
    );
  });
  it('deriva los Front permitidos desde el catálogo Backend y rechaza el contenedor sin relación', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: false, sucursales: ['DF01'] }),
    };
    const service = new DatArtAccess(access as any);
    await expect(
      service.resolveForFront(user, ' sys_dat_mae ', 'canRead'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.resolveForFront(user, 'catalogos', 'canRead'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
  });
  it('permite 000 únicamente como sucursal asignada, sin convertirla en acceso total', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: false, sucursales: ['000'] }),
    };
    const service = new DatArtAccess(access as any);
    const scope = await service.resolve(user, 'canUpdate');
    expect(scope).toEqual(['000']);
    expect(() => service.assertBranch(scope, '000')).not.toThrow();
    expect(() => service.assertBranch(scope, 'DF01')).toThrow(
      ForbiddenException,
    );
  });
  it('respeta alcance total explícito sin conceder permisos CRUD faltantes', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: true, sucursales: [] }),
    };
    const service = new DatArtAccess(access as any);
    expect(await service.resolve(user, 'canUpdate')).toBeNull();
    await expect(service.resolve(user, 'canDelete')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(() => service.assertBranch(null, '')).toThrow(ForbiddenException);
  });
  it('valida todas las sucursales del lote y conserva filas sin sucursal para el resultado INVALIDO_UK', () => {
    const service = new DatArtAccess({} as any);
    expect(() =>
      service.assertBatchBranches(
        ['DF01', 'DF04'],
        [{ SUC: ' df01 ' }, { SUC: null }, { SUC: '' }, { SUC: 'DF04' }],
      ),
    ).not.toThrow();
    expect(() =>
      service.assertBatchBranches(['DF01'], [{ SUC: 'DF01' }, { SUC: 'DF04' }]),
    ).toThrow(ForbiddenException);
    expect(() =>
      service.assertBatchBranches(null, [{ SUC: 'DF01,DF04' }]),
    ).toThrow(ForbiddenException);
    expect(() => service.assertBatchBranches(null, [{ SUC: 123 }])).toThrow(
      ForbiddenException,
    );
  });
});
