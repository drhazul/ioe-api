import { ExplicitFrontTotalGuard } from './explicit-front-total.guard';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessController } from './access.controller';

type RouteContract = {
  handler: string;
  method: RequestMethod;
  path: string;
  guards: unknown[];
};

function getRoutes(): RouteContract[] {
  return Object.getOwnPropertyNames(AccessController.prototype)
    .filter((handler) => handler !== 'constructor')
    .flatMap((handler) => {
      const method =
        AccessController.prototype[handler as keyof AccessController];
      if (typeof method !== 'function') return [];

      const routeMethod = Reflect.getMetadata(METHOD_METADATA, method);
      const path = Reflect.getMetadata(PATH_METADATA, method);
      if (routeMethod === undefined || path === undefined) return [];

      return [
        {
          handler,
          method: routeMethod as RequestMethod,
          path: String(path),
          guards: Reflect.getMetadata(GUARDS_METADATA, method) ?? [],
        },
      ];
    });
}

describe('AccessController route security contract', () => {
  const routes = getRoutes();

  it('requires JWT authentication for controller routes', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AccessController)).toContain(
      JwtAuthGuard,
    );
    expect(routes.length).toBeGreaterThan(0);
  });

  it('reserva las consultas administrativas a total y conserva las consultas personales', () => {
    const reads = routes.filter(r => r.method === RequestMethod.GET);
    const personal = reads.filter(r => r.path.startsWith('me/'));
    expect(personal).toHaveLength(2);
    for (const route of personal) expect(route.guards).not.toContain(ExplicitFrontTotalGuard);
    const config = reads.filter(r => !r.path.startsWith('me/') && r.path !== 'roles/:id/permisos-backend');
    expect(config).toHaveLength(13);
    for (const route of config) expect(route.guards).toContain(ExplicitFrontTotalGuard);
  });

  it('requires AdminOnlyGuard on every mutating route', () => {
    const mutatingRoutes = routes.filter(({ method }) =>
      [
        RequestMethod.POST,
        RequestMethod.PUT,
        RequestMethod.PATCH,
        RequestMethod.DELETE,
      ].includes(method),
    );

    expect(mutatingRoutes.length).toBeGreaterThan(0);
    for (const route of mutatingRoutes) {
      expect(route.guards).toContain(AdminOnlyGuard);
    }
  });

  it('keeps legacy role backend permissions read-only', () => {
    const legacyRoutes = routes.filter(
      ({ path }) => path === 'roles/:id/permisos-backend',
    );

    expect(legacyRoutes).toHaveLength(1);
    expect(legacyRoutes[0].method).toBe(RequestMethod.GET);
    expect(legacyRoutes[0].guards).toContain(AdminOnlyGuard);
    expect(
      legacyRoutes.some(({ method }) =>
        [
          RequestMethod.POST,
          RequestMethod.PUT,
          RequestMethod.PATCH,
          RequestMethod.DELETE,
        ].includes(method),
      ),
    ).toBe(false);
  });
});
