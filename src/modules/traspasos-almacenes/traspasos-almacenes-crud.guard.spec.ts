import { ForbiddenException } from '@nestjs/common';
import { TraspasosAlmacenesCrudGuard } from './traspasos-almacenes-crud.guard';

describe('TraspasosAlmacenesCrudGuard', () => {
  const user = { sub: 42, roleId: 7, username: 'usuario' };
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new TraspasosAlmacenesCrudGuard(access as never);

  const context = (method: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ method, user }) }),
    }) as never;

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['GET', 'canRead'],
    ['POST', 'canCreate'],
    ['PATCH', 'canUpdate'],
    ['DELETE', 'canDelete'],
  ])('maps %s to %s for DAT_JAA_TRAS', async (method, permission) => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ [permission]: true });
    await expect(guard.canActivate(context(method))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAA_TRAS',
      'traspasos-almacenes',
      true,
    );
  });

  it.each(['GET', 'POST', 'PATCH', 'DELETE'])(
    'denies %s when matching CRUD flag is absent',
    async (method) => {
      access.getEffectiveCrudPermissions.mockResolvedValue({
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: true,
        [
          ({ GET: 'canRead', POST: 'canCreate', PATCH: 'canUpdate', DELETE: 'canDelete' } as const)[
            method as 'GET' | 'POST' | 'PATCH' | 'DELETE'
          ]
        ]: false,
      });
      await expect(guard.canActivate(context(method))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );

  it('denies methods without a CRUD mapping', async () => {
    await expect(guard.canActivate(context('PUT'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
  });
});
