import { ForbiddenException } from '@nestjs/common';
import { CapturasAccessGuard } from './capturas-access.guard';

describe('CapturasAccessGuard', () => {
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new CapturasAccessGuard(access as never);
  const context = (method: string) => ({ switchToHttp: () => ({ getRequest: () => ({ method, user: { sub: 1, roleId: 0 } }) }) }) as never;
  beforeEach(() => access.getEffectiveCrudPermissions.mockReset());
  it('requiere lectura para GET y creación para POST', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canCreate: false });
    await expect(guard.canActivate(context('GET'))).resolves.toBe(true);
    await expect(guard.canActivate(context('POST'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith({ sub: 1, roleId: 0 }, 'DAT_CONT_CAPTURA', 'capturas', true);
  });
  it('permite POST con creación y rechaza métodos no definidos', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false, canCreate: true });
    await expect(guard.canActivate(context('POST'))).resolves.toBe(true);
    await expect(guard.canActivate(context('DELETE'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
