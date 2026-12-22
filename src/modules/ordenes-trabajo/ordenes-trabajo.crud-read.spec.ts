import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('OrdenesTrabajoService CRUD lectura de operaciones', () => {
  const user = { sub: 12018, username: 'test', suc: 'DF01' } as any;

  function createService(canRead: boolean) {
    const query = jest.fn();
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead }),
    };
    const service = Object.create(
      OrdenesTrabajoService.prototype,
    ) as OrdenesTrabajoService;
    (service as any).access = access;
    (service as any).dataSource = { query };
    return { service, access, query };
  }

  it('denies operational list before reading database without R', async () => {
    const { service, access, query } = createService(false);

    await expect(service.list({}, user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD',
      'ordenes-trabajo',
      true,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('denies generic detail before reading database without R', async () => {
    const { service, access, query } = createService(false);

    await expect(service.getDetail('DF01001', user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD',
      'ordenes-trabajo',
      true,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('denies cancelled list before resolving scope without ORD read', async () => {
    const { service, access, query } = createService(false);
    await expect(service.list({ panelMode: 'anulados' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_JAO_ORD', 'ordenes-trabajo', true);
    expect(query).not.toHaveBeenCalled();
  });

  it('cancelled list with ORD read reaches ORD branch scope', async () => {
    const { service } = createService(true);
    const sentinel = new Error('scope checked');
    (service as any).resolveRoleCode = jest.fn().mockResolvedValue('');
    (service as any).isAdmin = jest.fn().mockReturnValue(false);
    (service as any).resolveAllowedStatusCodes = jest.fn().mockResolvedValue([]);
    (service as any).resolveSucScope = jest.fn().mockRejectedValue(sentinel);
    await expect(service.list({ panelMode: 'anulados' } as any, user)).rejects.toBe(sentinel);
    expect((service as any).resolveSucScope).toHaveBeenCalledWith(user, null, 'DAT_JAO_ORD');
  });

  it('allows read when Front/Backend grant includes R', async () => {
    const { service } = createService(true);

    await expect(
      (service as any).assertOrdenesTrabajoRead(user),
    ).resolves.toBeUndefined();
  });
});
