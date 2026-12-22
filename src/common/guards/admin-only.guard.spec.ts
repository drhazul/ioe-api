import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { AdminOnlyGuard } from './admin-only.guard';

describe('AdminOnlyGuard', () => {
  const guard = new AdminOnlyGuard();
  const context = (user: unknown) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;
  it('rechaza falta de identidad y rol booleano', () => {
    expect(() => guard.canActivate(context(undefined))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context({ roleId: false }))).toThrow(ForbiddenException);
  });
  it('acepta el rol configurado', () => {
    const old = process.env.ADMIN_ROLE_IDS;
    process.env.ADMIN_ROLE_IDS = '17';
    try { expect(guard.canActivate(context({ roleId: 17 }))).toBe(true); }
    finally { if (old === undefined) delete process.env.ADMIN_ROLE_IDS; else process.env.ADMIN_ROLE_IDS = old; }
  });
});
