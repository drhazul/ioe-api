import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Regresar a tienda: CRUD y alcance', () => {
  const user = { sub: 12018, roleId: 7002, username: 'test', suc: 'DF01' } as any;
  function create(read: boolean, update: boolean) {
    const service = Object.create(OrdenesTrabajoService.prototype) as OrdenesTrabajoService;
    (service as any).access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: read, canUpdate: update }) };
    (service as any).assertActionPermission = jest.fn();
    (service as any).validateOrdByRequiredFlow = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeLoteAction = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeLoteActionWithParams = jest.fn().mockResolvedValue({ ok: true });
    return service;
  }
  it('sin lectura rechaza validación', async () => {
    const service = create(false, true);
    await expect(service.validarRegresarTiendaOrd({ code: 'A' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).assertActionPermission).not.toHaveBeenCalled();
  });
  it('lectura sin actualización valida pero no recibe ni rechaza', async () => {
    const service = create(true, false);
    await service.validarRegresarTiendaOrd({ code: 'A' } as any, user);
    expect((service as any).validateOrdByRequiredFlow.mock.calls[0][2].scopeFrontCode).toBe('DAT_JAO_ORD_REGRESAR_TIENDA');
    await expect(service.regresarTiendaLote({ iords: ['A'] } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.rechazarRegresarTiendaLote({ iords: ['A'], motivo: 'motivo' } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('R+U conserva rol y scope para ambas acciones', async () => {
    const service = create(true, true);
    await service.regresarTiendaLote({ iords: ['A'] } as any, user, null);
    await service.rechazarRegresarTiendaLote({ iords: ['A'], motivo: 'motivo' } as any, user, null);
    expect((service as any).assertActionPermission).toHaveBeenCalledWith('REGRESAR_TIENDA', user);
    expect((service as any).executeLoteAction.mock.calls[0][3].scopeFrontCode).toBe('DAT_JAO_ORD_REGRESAR_TIENDA');
    expect((service as any).executeLoteActionWithParams.mock.calls[0][3].scopeFrontCode).toBe('DAT_JAO_ORD_REGRESAR_TIENDA');
  });
});
