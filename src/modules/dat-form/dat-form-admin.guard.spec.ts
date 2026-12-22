import { ForbiddenException } from '@nestjs/common';
import { DatFormAdminGuard } from './dat-form-admin.guard';

describe('DatFormAdminGuard', () => {
  const access = {
    getEffectiveCrudAuthorization: jest.fn(),
  };
  const guard = new DatFormAdminGuard(access as any);
  let user = { sub: 7, roleId: 0 };
  const context = (method: string) => ({ switchToHttp: () => ({ getRequest: () => ({ method, user }) }) }) as any;
  beforeEach(() => {
    jest.clearAllMocks();
    user = { sub: 7, roleId: 0 };
  });

  it.each([['GET', 'canRead'], ['POST', 'canCreate'], ['PATCH', 'canUpdate'], ['DELETE', 'canDelete']] as const)(
    'exige %s por su bandera', async (method, flag) => {
      const denied = { canRead: false, canCreate: false, canUpdate: false, canDelete: false };
      access.getEffectiveCrudAuthorization
        .mockResolvedValueOnce({ accesoTotal: true, permissions: denied })
        .mockResolvedValueOnce({ accesoTotal: true, permissions: { ...denied, [flag]: true } });
      await expect(guard.canActivate(context(method))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(guard.canActivate(context(method))).resolves.toBe(true);
      expect(access.getEffectiveCrudAuthorization).toHaveBeenCalledWith(user, 'ADMIN_DAT_FORM', 'dat-form');
    },
  );

  it('bloquea grupos ordinarios aunque reciban banderas CRUD de ADMIN_DAT_FORM', async () => {
    user = { sub: 8, roleId: 2 };
    access.getEffectiveCrudAuthorization.mockResolvedValue({
      accesoTotal: false,
      permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    });
    await expect(guard.canActivate(context('POST'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudAuthorization).toHaveBeenCalledTimes(1);
  });

  it('bloquea una identidad Admin sin ACCESO_TOTAL explícito', async () => {
    user = { sub: 1, roleId: 1 };
    access.getEffectiveCrudAuthorization.mockResolvedValue({
      accesoTotal: false,
      permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    });
    await expect(guard.canActivate(context('POST'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('conserva CRUD de ACCESO_TOTAL aunque el rol no sea identidad Admin', async () => {
    user = { sub: 9, roleId: 2 };
    access.getEffectiveCrudAuthorization.mockResolvedValue({
      accesoTotal: true,
      permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true },
    });
    await expect(guard.canActivate(context('DELETE'))).resolves.toBe(true);
    expect(access.getEffectiveCrudAuthorization).toHaveBeenCalledWith(user, 'ADMIN_DAT_FORM', 'dat-form');
  });

  it('rechaza métodos desconocidos sin consultar permisos', async () => {
    await expect(guard.canActivate(context('PUT'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudAuthorization).not.toHaveBeenCalled();
  });
});
