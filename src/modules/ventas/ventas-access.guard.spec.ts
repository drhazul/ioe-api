import { ForbiddenException } from '@nestjs/common';
import { VentasAccessGuard } from './ventas-access.guard';

describe('VentasAccessGuard CRUD', () => {
  const user = { sub: 500, idUsuario: 500, roleId: 15011 };
  const me = {
    getRoleDatmodulos: jest.fn().mockResolvedValue({
      accesoTotal: false,
      modulos: [{ codigo: 'MOD_VENTAS', activo: true }],
    }),
  };
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new VentasAccessGuard(me as any, access as any);
  const context = (method: string) => ({
    switchToHttp: () => ({ getRequest: () => ({ method, user }) }),
  }) as any;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each(['GET','HEAD'])('denies direct %s without READ even when Front menu is visible', async method => {
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    await expect(guard.canActivate(context(method))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'MOD_VENTAS',
      'MOD_VENTAS',
      true,
    );
  });

  it.each(['GET','HEAD'])('allows %s only when Front and CRUD both allow', async method => {
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    await expect(guard.canActivate(context(method))).resolves.toBe(true);
  });

  it('leaves write CRUD validation to the operation service', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    await expect(guard.canActivate(context('PUT'))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
  });
  it('un administrador sin grupo ni permiso de lectura no obtiene acceso directo', async () => {
    const actor = { sub: 100, roleId: 0, username: 'ADMIN' };
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
    me.getRoleDatmodulos.mockResolvedValueOnce({ accesoTotal: true, modulos: [] });
    await expect(guard.canActivate({
      switchToHttp: () => ({ getRequest: () => ({ method: 'GET', user: actor }) }),
    } as any)).rejects.toThrow('lectura');
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(actor, 'MOD_VENTAS', 'MOD_VENTAS', true);
  });
});
