import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('OrdenesTrabajoService Front CRUD', () => {
  const user = {
    sub: '501',
    username: 'prueba',
    roleId: 999,
    suc: 'DF01',
  } as any;

  function createService(flags: Record<string, boolean>) {
    const getEffectiveCrudPermissions = jest.fn().mockResolvedValue(flags);
    const dataSource = { query: jest.fn() };
    const service = new OrdenesTrabajoService(
      dataSource as any,
      {} as any,
      { get: jest.fn() } as any,
      { getEffectiveCrudPermissions } as any,
    );
    return { service, dataSource, getEffectiveCrudPermissions };
  }

  it('requires read plus every requested write flag on DAT_JAO_ORD', async () => {
    const { service, getEffectiveCrudPermissions } = createService({
      canRead: true,
      canCreate: true,
      canUpdate: false,
      canDelete: true,
    });

    await expect(
      (service as any).assertOrdenesTrabajoCrud(user, [
        'canCreate',
        'canUpdate',
      ]),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD',
      'ordenes-trabajo',
      true,
    );
  });

  it('keeps context read-only when no staging exists', async () => {
    const { service, getEffectiveCrudPermissions } = createService({
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    (service as any).assertCambioMermaContextPermission = jest.fn();
    (service as any).fetchCambioMermaStagingIfAny = jest
      .fn()
      .mockResolvedValue(null);
    (service as any).fetchCambioMermaOriginalContext = jest
      .fn()
      .mockResolvedValue({ row: { ESTSEGU: 9.1 } });
    (service as any).buildCambioMermaContextResponse = jest
      .fn()
      .mockResolvedValue({ ok: true });

    await expect(
      service.getCambioMermaContext('DF011234', { tipo: 1 } as any, user),
    ).resolves.toEqual({ ok: true });
    expect(getEffectiveCrudPermissions).toHaveBeenCalledTimes(1);
  });

  it('blocks GET context before staging mutation when only read is granted', async () => {
    const getEffectiveCrudPermissions = jest
      .fn()
      .mockResolvedValueOnce({ canRead: true })
      .mockResolvedValueOnce({ canRead: true, canUpdate: false });
    const service = new OrdenesTrabajoService(
      { query: jest.fn() } as any,
      {} as any,
      { get: jest.fn() } as any,
      { getEffectiveCrudPermissions } as any,
    );
    (service as any).assertCambioMermaContextPermission = jest.fn();
    (service as any).fetchCambioMermaStagingIfAny = jest
      .fn()
      .mockResolvedValue({ NVA_IORD: null });
    (service as any).fetchCambioMermaOriginalContext = jest
      .fn()
      .mockResolvedValue({ row: { ESTSEGU: 9.1 } });
    (service as any).auditActor = jest.fn().mockReturnValue('prueba');
    const resolveReserved = jest.fn();
    (service as any).resolveCambioMermaReservedIord = resolveReserved;

    await expect(
      service.getCambioMermaContext('DF011234', { tipo: 1 } as any, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(resolveReserved).not.toHaveBeenCalled();
  });

  it('checks update at reservation regeneration when ORD appears between reads', async () => {
    const getEffectiveCrudPermissions = jest
      .fn()
      .mockResolvedValueOnce({ canRead: true })
      .mockResolvedValueOnce({ canRead: true, canUpdate: false });
    const dataSource = { query: jest.fn() };
    const service = new OrdenesTrabajoService(
      dataSource as any,
      {} as any,
      { get: jest.fn() } as any,
      { getEffectiveCrudPermissions } as any,
    );
    (service as any).assertCambioMermaContextPermission = jest.fn();
    (service as any).fetchCambioMermaStagingIfAny = jest
      .fn()
      .mockResolvedValue({ NVA_IORD: 'DF019999' });
    (service as any).fetchCambioMermaOriginalContext = jest
      .fn()
      .mockResolvedValue({ row: { ESTSEGU: 9.1, SUC: 'DF01' } });
    (service as any).hasOrdHeader = jest
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    (service as any).reserveCambioMermaNvaIord = jest.fn();

    await expect(
      service.getCambioMermaContext('DF011234', { tipo: 1 } as any, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).reserveCambioMermaNvaIord).not.toHaveBeenCalled();
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('does not let CONDECAL use write route despite full group CRUD flags', async () => {
    const { service, getEffectiveCrudPermissions, dataSource } = createService({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    (service as any).isAdmin = jest.fn().mockReturnValue(false);
    (service as any).resolveRoleCode = jest.fn().mockResolvedValue('CONDECAL');

    await expect(
      service.prepararCambioMerma(
        'DF011234',
        { tipo: 1 } as any,
        user,
        null,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(getEffectiveCrudPermissions).not.toHaveBeenCalled();
    expect(dataSource.query).not.toHaveBeenCalled();
  });
});
