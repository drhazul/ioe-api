import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Consulta Estado CRUD y sucursal', () => {
  const user = { sub: 16024, username: 'udf01auxjef', suc: 'DF01' } as any;

  function createService(canRead: boolean) {
    const service = Object.create(
      OrdenesTrabajoService.prototype,
    ) as OrdenesTrabajoService;
    const getEffectiveCrudPermissions = jest.fn().mockResolvedValue({
      canRead,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    (service as any).access = { getEffectiveCrudPermissions };
    (service as any).dataSource = { query: jest.fn() };
    return { service, getEffectiveCrudPermissions };
  }

  it('rechaza lista de estado sin R antes de resolver rol, sucursal o SQL', async () => {
    const { service, getEffectiveCrudPermissions } = createService(false);
    (service as any).resolveRoleCode = jest.fn();
    (service as any).resolveSucScope = jest.fn();

    await expect(
      service.list({ panelMode: 'estado' } as any, user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD_ESTADO',
      'ordenes-trabajo',
      true,
    );
    expect((service as any).resolveRoleCode).not.toHaveBeenCalled();
    expect((service as any).resolveSucScope).not.toHaveBeenCalled();
    expect((service as any).dataSource.query).not.toHaveBeenCalled();
  });

  it('protege detalle y usa exclusivamente scope DAT_JAO_ORD_ESTADO', async () => {
    const { service, getEffectiveCrudPermissions } = createService(true);
    const scope = { allowedSucs: ['DF01'], isAdmin: false };
    const detail = { ok: true, header: { IORD: 'DF01-0001' }, details: [] };
    (service as any).requireIord = jest.fn().mockReturnValue('DF01-0001');
    (service as any).resolveSucScope = jest.fn().mockResolvedValue(scope);
    (service as any).loadDetailWithScope = jest.fn().mockResolvedValue(detail);

    await expect(
      service.getConsultaEstadoDetail('DF01-0001', user),
    ).resolves.toBe(detail);

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD_ESTADO',
      'ordenes-trabajo',
      true,
    );
    expect((service as any).resolveSucScope).toHaveBeenCalledWith(
      user,
      null,
      'DAT_JAO_ORD_ESTADO',
    );
    expect((service as any).loadDetailWithScope).toHaveBeenCalledWith(
      'DF01-0001',
      user,
      scope,
    );
  });

  it('rechaza detalle sin R antes de resolver sucursal', async () => {
    const { service } = createService(false);
    (service as any).resolveSucScope = jest.fn();

    await expect(
      service.getConsultaEstadoDetail('DF01-0001', user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect((service as any).resolveSucScope).not.toHaveBeenCalled();
  });
});
