import { ForbiddenException } from '@nestjs/common';
import { UsersCrudGuard } from './users-crud.guard';

describe('UsersCrudGuard', () => {
  it.each([['GET', 'canRead'], ['HEAD', 'canRead'], ['POST', 'canCreate'], ['PATCH', 'canUpdate'], ['DELETE', 'canDelete']] as const)(
    '%s exige %s del Front USUARIOS', async (method, flag) => {
      const access = { getEffectiveCrudAuthorization: jest.fn().mockResolvedValue({ accesoTotal: false, permissions: { [flag]: true } }) };
      const guard = new UsersCrudGuard(access as any);
      const user = { sub: 2, roleId: 0 };
      const ctx = { switchToHttp: () => ({ getRequest: () => ({ user, method }) }) } as any;
      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
      expect(access.getEffectiveCrudAuthorization).toHaveBeenCalledWith(user, 'USUARIOS', 'users');
      access.getEffectiveCrudAuthorization.mockResolvedValue({ accesoTotal: true, permissions: { [flag]: false } });
      await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
      access.getEffectiveCrudAuthorization.mockResolvedValue({ accesoTotal: true, permissions: { [flag]: true } });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    },
  );
});
