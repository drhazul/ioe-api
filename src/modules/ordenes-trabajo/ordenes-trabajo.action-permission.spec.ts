import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('OrdenesTrabajoService action authorization', () => {
  function createService(roleCode: string, admin = false) {
    const service = Object.create(
      OrdenesTrabajoService.prototype,
    ) as OrdenesTrabajoService;
    (service as any).resolveRoleCode = jest
      .fn()
      .mockResolvedValue(roleCode);
    (service as any).isAdmin = jest.fn().mockReturnValue(admin);
    return service;
  }

  it('denies action when authenticated user has no resolved role code', async () => {
    const service = createService('');

    await expect(
      (service as any).assertActionPermission('ENVIAR', { sub: 123 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies an action missing from the authorization matrix', async () => {
    const service = createService('JEF_TALLER');

    await expect(
      (service as any).assertActionPermission('ACCION_NO_MAPEADA', {
        sub: 123,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows a role explicitly assigned to the requested action', async () => {
    const service = createService('JEF_TALLER');

    await expect(
      (service as any).assertActionPermission('ENVIAR', { sub: 123 }),
    ).resolves.toBeUndefined();
  });

  it('preserves existing admin override when role code is absent', async () => {
    const service = createService('', true);

    await expect(
      (service as any).assertActionPermission('ENVIAR', { sub: 1 }),
    ).resolves.toBeUndefined();
  });
});
