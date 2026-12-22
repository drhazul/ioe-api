import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Envío de órdenes CRUD y sucursales', () => {
  const user = { sub: 12018, roleId: 7002, username: 'test', suc: 'DF01' } as any;
  function create(read: boolean, update: boolean) {
    const service = Object.create(OrdenesTrabajoService.prototype) as OrdenesTrabajoService;
    const getEffectiveCrudPermissions = jest.fn().mockResolvedValue({ canRead: read, canUpdate: update });
    (service as any).access = { getEffectiveCrudPermissions };
    (service as any).assertActionPermission = jest.fn();
    (service as any).validateOrdByRequiredFlow = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeSimpleAction = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeLoteAction = jest.fn().mockResolvedValue({ ok: true });
    (service as any).resolveSucScope = jest.fn().mockResolvedValue({ allowedSucs: ['DF01'], isAdmin: false });
    (service as any).assertBatchOrdTypeAccess = jest.fn();
    (service as any).assertBatchLaboratorioAsignado = jest.fn();
    return { service, getEffectiveCrudPermissions };
  }
  it('sin R rechaza validación antes de roles y SQL', async () => {
    const { service, getEffectiveCrudPermissions } = create(false, true);
    await expect(service.validarEnviarOrd({ code: 'A' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_JAO_ORD_ENVIAR', 'ordenes-trabajo', true);
    expect((service as any).assertActionPermission).not.toHaveBeenCalled();
    expect((service as any).validateOrdByRequiredFlow).not.toHaveBeenCalled();
  });
  it('R permite validar con scope de envío pero no modificar', async () => {
    const { service } = create(true, false);
    await service.validarEnviarOrd({ code: 'A' } as any, user);
    expect((service as any).validateOrdByRequiredFlow.mock.calls[0][2].scopeFrontCode).toBe('DAT_JAO_ORD_ENVIAR');
    await expect(service.enviar('A', {} as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.enviarLote({ iords: ['A'] } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).executeSimpleAction).not.toHaveBeenCalled();
    expect((service as any).executeLoteAction).not.toHaveBeenCalled();
  });
  it('R+U conserva guard de rol y aplica scope en validaciones y ejecución', async () => {
    const { service } = create(true, true);
    await service.enviar('A', {} as any, user, null);
    await service.enviarLote({ iords: ['A'] } as any, user, null);
    expect((service as any).assertActionPermission).toHaveBeenCalledWith('ENVIAR', user);
    expect((service as any).executeSimpleAction.mock.calls[0][8]).toBe('DAT_JAO_ORD_ENVIAR');
    expect((service as any).resolveSucScope).toHaveBeenCalledWith(user, null, 'DAT_JAO_ORD_ENVIAR');
    expect((service as any).executeLoteAction.mock.calls[0][3].scopeFrontCode).toBe('DAT_JAO_ORD_ENVIAR');
  });
});
