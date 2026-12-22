import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Reportes de Taller CRUD y sucursal', () => {
  const user = { sub: 29037, username: 'udf01CALIDAD', suc: 'DF01' } as any;

  function createService(canRead: boolean) {
    const service = Object.create(
      OrdenesTrabajoService.prototype,
    ) as OrdenesTrabajoService;
    const getEffectiveCrudPermissions = jest
      .fn()
      .mockResolvedValue({ canRead, canCreate: false, canUpdate: false, canDelete: false });
    (service as any).access = { getEffectiveCrudPermissions };
    (service as any).dataSource = { query: jest.fn() };
    return { service, getEffectiveCrudPermissions };
  }

  it('rechaza el listado de reportes sin R antes de consultar datos', async () => {
    const { service, getEffectiveCrudPermissions } = createService(false);

    await expect(
      service.list({ reportMode: true } as any, user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_REP',
      'ordenes-trabajo',
      true,
    );
    expect((service as any).dataSource.query).not.toHaveBeenCalled();
  });

  it('protege detalle de reporte y resuelve solo sucursal del Front DAT_JAO_REP', async () => {
    const { service, getEffectiveCrudPermissions } = createService(true);
    const scope = { allowedSucs: ['DF01'], isAdmin: false };
    const detail = { ok: true, header: { IORD: 'DF01-0001' }, details: [] };
    (service as any).requireIord = jest.fn().mockReturnValue('DF01-0001');
    (service as any).resolveSucScope = jest.fn().mockResolvedValue(scope);
    (service as any).loadDetailWithScope = jest.fn().mockResolvedValue(detail);

    await expect(
      service.getReportDetail('DF01-0001', user),
    ).resolves.toBe(detail);

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_REP',
      'ordenes-trabajo',
      true,
    );
    expect((service as any).resolveSucScope).toHaveBeenCalledWith(
      user,
      null,
      'DAT_JAO_REP',
    );
    expect((service as any).loadDetailWithScope).toHaveBeenCalledWith(
      'DF01-0001',
      user,
      scope,
    );
  });

  it('rechaza el detalle de reporte sin R antes de resolver sucursal', async () => {
    const { service } = createService(false);
    (service as any).resolveSucScope = jest.fn();

    await expect(
      service.getReportDetail('DF01-0001', user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect((service as any).resolveSucScope).not.toHaveBeenCalled();
  });
});
