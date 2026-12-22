import { ForbiddenException } from '@nestjs/common';
import { DeptosCrudGuard } from './deptos-crud.guard';

describe('DeptosCrudGuard', () => {
  const user = { sub: 29, roleId: 2 };
  const contextFor = (method: string) => ({
    switchToHttp: () => ({ getRequest: () => ({ method, user }) }),
  }) as any;

  it.each([
    ['GET', 'canRead'],
    ['POST', 'canCreate'],
    ['PATCH', 'canUpdate'],
    ['DELETE', 'canDelete'],
  ] as const)('mapea %s al permiso %s del Front dedicado', async (method, operation) => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: false,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
        [operation]: true,
      }),
    };
    const guard = new DeptosCrudGuard(access as any);

    await expect(guard.canActivate(contextFor(method))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DEPARTAMENTOS',
      'deptos',
      true,
    );
  });

  it('deniega sin bandera efectiva', async () => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: true,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      }),
    };
    const guard = new DeptosCrudGuard(access as any);

    await expect(guard.canActivate(contextFor('POST'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rechaza métodos sin operación CRUD definida', async () => {
    const access = { getEffectiveCrudPermissions: jest.fn() };
    const guard = new DeptosCrudGuard(access as any);

    await expect(guard.canActivate(contextFor('OPTIONS'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
  });
});
