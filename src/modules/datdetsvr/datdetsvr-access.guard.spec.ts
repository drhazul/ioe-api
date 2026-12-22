import { ForbiddenException } from '@nestjs/common';
import { DatDetSvrAccessGuard } from './datdetsvr-access.guard';

const context = (method: string) => ({
  switchToHttp: () => ({ getRequest: () => ({ method, user: { sub: 8, roleId: 2 } }) }),
}) as any;

describe('DatDetSvrAccessGuard', () => {
  it.each([
    ['GET', 'canRead'], ['POST', 'canCreate'], ['PATCH', 'canUpdate'], ['DELETE', 'canDelete'],
  ])('mapea %s a %s', async (method, flag) => {
    const access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ [flag]: true }) };
    const guard = new DatDetSvrAccessGuard(access as never);
    await expect(guard.canActivate(context(method))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 8, roleId: 2 }, 'DAT_JAA_ALM', 'datdetsvr', true,
    );
  });

  it('deniega si bandera está apagada', async () => {
    const guard = new DatDetSvrAccessGuard({
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canUpdate: false }),
    } as never);
    await expect(guard.canActivate(context('PATCH'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
