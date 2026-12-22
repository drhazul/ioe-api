import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Órdenes entregadas CRUD y sucursal', () => {
  const user = { sub: 16024, username: 'test', suc: 'DF01', roleId: 2 } as any;
  function serviceWith(canRead: boolean) {
    const service = Object.create(OrdenesTrabajoService.prototype) as OrdenesTrabajoService;
    const getEffectiveCrudPermissions = jest.fn().mockResolvedValue({ canRead });
    (service as any).access = { getEffectiveCrudPermissions };
    (service as any).dataSource = { query: jest.fn() };
    return { service, getEffectiveCrudPermissions };
  }
  it('rechaza listado y exportación sin R antes de acceder a SQL', async () => {
    const { service, getEffectiveCrudPermissions } = serviceWith(false);
    await expect(service.list({ panelMode: 'entregadas' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.exportExcel({ panelMode: 'entregadas' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_JAO_ORD_ENTREGADAS', 'ordenes-trabajo', true);
    expect((service as any).dataSource.query).not.toHaveBeenCalled();
  });
  it('detalle usa permiso y alcance propios', async () => {
    const { service, getEffectiveCrudPermissions } = serviceWith(true);
    const scope = { isAdmin: false, allowedSucs: ['DF01'] };
    (service as any).resolveSucScope = jest.fn().mockResolvedValue(scope);
    (service as any).loadDetailWithScope = jest.fn().mockResolvedValue({ ok: true });
    await expect(service.getEntregadasDetail('A', user)).resolves.toEqual({ ok: true });
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_JAO_ORD_ENTREGADAS', 'ordenes-trabajo', true);
    expect((service as any).resolveSucScope).toHaveBeenCalledWith(user, null, 'DAT_JAO_ORD_ENTREGADAS');
    expect((service as any).loadDetailWithScope).toHaveBeenCalledWith('A', user, scope);
  });
  it('detalle sin R rechaza antes de resolver sucursal', async () => {
    const { service } = serviceWith(false);
    (service as any).resolveSucScope = jest.fn();
    await expect(service.getEntregadasDetail('A', user)).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).resolveSucScope).not.toHaveBeenCalled();
  });
  it('garantía exige R+U antes de rol, validación de flujo y escritura', async () => {
    const { service, getEffectiveCrudPermissions } = serviceWith(true);
    (service as any).assertActionPermission = jest.fn();
    (service as any).validateOrdByRequiredFlow = jest.fn();
    (service as any).executeSimpleAction = jest.fn();
    await expect(service.garantia('A', {} as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).assertActionPermission).not.toHaveBeenCalled();
    expect((service as any).validateOrdByRequiredFlow).not.toHaveBeenCalled();
    expect((service as any).executeSimpleAction).not.toHaveBeenCalled();
    getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canUpdate: true });
    (service as any).executeSimpleAction.mockResolvedValue({ ok: true });
    await expect(service.garantia('A', {} as any, user, null)).resolves.toEqual({ ok: true });
    expect((service as any).assertActionPermission).toHaveBeenCalledWith('GARANTIA', user);
    expect((service as any).validateOrdByRequiredFlow).toHaveBeenCalledTimes(1);
    expect((service as any).executeSimpleAction).toHaveBeenCalledTimes(1);
    expect((service as any).validateOrdByRequiredFlow.mock.calls[0][2].scopeFrontCode).toBe('DAT_JAO_ORD_ENTREGADAS');
    expect((service as any).executeSimpleAction.mock.calls[0][8]).toBe('DAT_JAO_ORD_ENTREGADAS');
  });
  it('la ejecución de garantía usa alcance de entregadas en el SP', async () => {
    const { service } = serviceWith(true);
    const scope = { isAdmin: false, allowedSucsCsv: 'DF01,DF04', requestedSuc: null };
    (service as any).resolveSucScope = jest.fn().mockResolvedValue(scope);
    (service as any).assertOrdTypeAccessByIord = jest.fn();
    (service as any).auditActor = jest.fn().mockReturnValue('test');
    (service as any).auditMutation = jest.fn();
    (service as any).dataSource.query.mockResolvedValue([{ IORD: 'A' }]);
    await (service as any).executeSimpleAction('sp_test', 'A', [], user, null, 'ok', 'AUDIT', '', 'DAT_JAO_ORD_ENTREGADAS');
    expect((service as any).resolveSucScope).toHaveBeenCalledWith(user, null, 'DAT_JAO_ORD_ENTREGADAS');
    expect((service as any).dataSource.query.mock.calls[0][1]).toEqual(['A', 'test', null, 0, 'DF01,DF04', null]);
  });
});
