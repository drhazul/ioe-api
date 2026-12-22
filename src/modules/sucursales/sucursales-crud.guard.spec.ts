import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { SucursalesController } from './sucursales.controller';
import { SucursalesCrudGuard } from './sucursales-crud.guard';

describe('SucursalesCrudGuard', () => {
  it.each([['GET', 'canRead'], ['POST', 'canCreate'], ['PATCH', 'canUpdate'], ['DELETE', 'canDelete']] as const)(
    '%s requiere ACCESO_TOTAL y %s', async (method, flag) => {
      const access = { getEffectiveCrudAuthorization: jest.fn().mockResolvedValue({ accesoTotal: false, permissions: { [flag]: true } }) };
      const guard = new SucursalesCrudGuard(access as any), user = { sub: 2, roleId: 0 };
      const ctx = { switchToHttp: () => ({ getRequest: () => ({ user, method }) }) } as any;
      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
      expect(access.getEffectiveCrudAuthorization).toHaveBeenCalledWith(user, 'SUCURSALES', 'sucursales');
      access.getEffectiveCrudAuthorization.mockResolvedValue({ accesoTotal: true, permissions: { [flag]: false } });
      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
      access.getEffectiveCrudAuthorization.mockResolvedValue({ accesoTotal: true, permissions: { [flag]: true } });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    },
  );
  it('aplica solo a CRUD humano, no a rutas de dispositivo', () => {
    for (const name of ['findAll', 'findAdministrativeList', 'create', 'update', 'remove'] as const) {
      expect(Reflect.getMetadata(GUARDS_METADATA, SucursalesController.prototype[name])).toContain(SucursalesCrudGuard);
    }
    expect(Object.getOwnPropertyNames(SucursalesController.prototype).sort()).toEqual(
      ['constructor','create','findAdministrativeList','findAll','remove','update'].sort(),
    );
  });
});
