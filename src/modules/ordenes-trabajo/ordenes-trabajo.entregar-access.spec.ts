import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Entrega de órdenes CRUD y sucursales', () => {
  const user = { sub: 12018, roleId: 7002, username: 'test', suc: 'DF01' } as any;
  function create(read: boolean, update: boolean) {
    const service = Object.create(OrdenesTrabajoService.prototype) as OrdenesTrabajoService;
    (service as any).access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: read, canUpdate: update }) };
    (service as any).assertActionPermission = jest.fn();
    (service as any).validateOrdByRequiredFlow = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeSimpleAction = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeLoteActionWithParams = jest.fn().mockResolvedValue({ ok: true });
    return service;
  }
  it('sin R rechaza validación', async () => {
    const s = create(false, true);
    await expect(s.validarEntregarOrd({ code: 'A' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect((s as any).assertActionPermission).not.toHaveBeenCalled();
  });
  it('R permite validar pero rechaza lote, individual y scan sin U', async () => {
    const s = create(true, false);
    await s.validarEntregarOrd({ code: 'A' } as any, user);
    expect((s as any).validateOrdByRequiredFlow.mock.calls[0][2].scopeFrontCode).toBe('DAT_JAO_ORD_ENTREGAR');
    await expect(s.entregar('A', {} as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(s.entregarLote({ iords: ['A'] } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(s.scanEntregar({ code: 'A' } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('R+U conserva roles y scope en lote e individual', async () => {
    const s = create(true, true);
    await s.entregar('A', {} as any, user, null);
    await s.entregarLote({ iords: ['A'] } as any, user, null);
    expect((s as any).assertActionPermission).toHaveBeenCalledWith('ENTREGAR', user);
    expect((s as any).assertActionPermission).toHaveBeenCalledWith('SCAN_ENTREGAR', user);
    expect((s as any).executeSimpleAction.mock.calls[0][8]).toBe('DAT_JAO_ORD_ENTREGAR');
    expect((s as any).executeLoteActionWithParams.mock.calls[0][3].scopeFrontCode).toBe('DAT_JAO_ORD_ENTREGAR');
  });
});
