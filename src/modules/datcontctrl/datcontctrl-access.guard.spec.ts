import { ForbiddenException } from '@nestjs/common';
import { DatContCtrlAccessGuard } from './datcontctrl-access.guard';

const context = (method: string) => ({
  switchToHttp: () => ({ getRequest: () => ({ method, user: { sub: 8, roleId: 2 } }) }),
}) as any;

describe('DatContCtrlAccessGuard', () => {
  it.each([
    ['GET', 'canRead'], ['POST', 'canCreate'], ['PATCH', 'canUpdate'], ['DELETE', 'canDelete'],
  ])('mapea %s a %s', async (method, flag) => {
    const access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ [flag]: true }) };
    const guard = new DatContCtrlAccessGuard(access as never);
    await expect(guard.canActivate(context(method))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 8, roleId: 2 }, 'DAT_JAA_ALM', 'datcontctrl', true,
    );
  });

  it('deniega si bandera está apagada', async () => {
    const guard = new DatContCtrlAccessGuard({
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: false }),
    } as never);
    await expect(guard.canActivate(context('GET'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
