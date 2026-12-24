import { ForbiddenException } from '@nestjs/common';
import { TraspasosAlmacenesCrudGuard } from './traspasos-almacenes-crud.guard';

describe('TraspasosAlmacenesCrudGuard', () => {
  const user = { sub: 42, roleId: 7, username: 'usuario' };
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new TraspasosAlmacenesCrudGuard(access as never);

  const context = (method: string, routePath = '/', front?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          method,
          user,
          route: { path: routePath },
          query: { front },
        }),
      }),
    }) as never;

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['GET', 'canRead'],
    ['POST', 'canCreate'],
    ['PATCH', 'canUpdate'],
    ['DELETE', 'canDelete'],
  ])('maps %s to %s for DAT_JAA_TRAS', async (method, permission) => {
    access.getEffectiveCrudPermissions.mockResolvedValue({
      [permission]: true,
    });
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
        [(
          {
            GET: 'canRead',
            POST: 'canCreate',
            PATCH: 'canUpdate',
            DELETE: 'canDelete',
          } as const
        )[method as 'GET' | 'POST' | 'PATCH' | 'DELETE']]: false,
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

  it('uses parent CRUD read grant for the named Insumos history Front', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true });
    await expect(
      guard.canActivate(context('GET', '/insumos-historial', 'DAT_JAO_INSUMO')),
    ).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_INSUMO',
      'traspasos-almacenes',
      true,
    );
  });

  it('uses create only for Insumos download endpoint', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canCreate: true });
    await expect(
      guard.canActivate(
        context('POST', '/insumos-descargar', 'DAT_JAO_INSUMO_MAQUILADO'),
      ),
    ).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_INSUMO_MAQUILADO',
      'traspasos-almacenes',
      true,
    );
  });

  it('does not let Insumos Front grant writes on generic transfer routes', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canCreate: false });
    await expect(
      guard.canActivate(context('POST', '/', 'DAT_JAO_INSUMO_MAQUILADO')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAA_TRAS',
      'traspasos-almacenes',
      true,
    );
  });
});
