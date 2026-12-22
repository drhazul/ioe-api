import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  const context = (roleId?: unknown) => ({
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user: { roleId } }) }),
  }) as unknown as ExecutionContext;

  it.each([undefined, null, '', ' ', 'x', 1.5])('no convierte %s a rol cero', (roleId) => {
    const guard = new RolesGuard({ getAllAndOverride: () => [0] } as unknown as Reflector);
    expect(guard.canActivate(context(roleId))).toBe(false);
  });

  it('conserva rol cero explícito y deja pasar rutas sin roles', () => {
    const restricted = new RolesGuard({ getAllAndOverride: () => [0] } as unknown as Reflector);
    const unrestricted = new RolesGuard({ getAllAndOverride: () => undefined } as unknown as Reflector);
    expect(restricted.canActivate(context(0))).toBe(true);
    expect(unrestricted.canActivate(context())).toBe(true);
  });
});
