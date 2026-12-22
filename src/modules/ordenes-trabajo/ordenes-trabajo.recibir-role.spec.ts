import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Recepción: reglas existentes de rol y flujo', () => {
  const user = { sub: 123, roleId: 9002, username: 'test', suc: 'DF01' } as any;

  function serviceFor(role: string) {
    const service = Object.create(OrdenesTrabajoService.prototype) as OrdenesTrabajoService;
    (service as any).resolveRoleCode = jest.fn().mockResolvedValue(role);
    (service as any).isAdmin = jest.fn().mockReturnValue(false);
    (service as any).access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true, canUpdate: true }),
    };
    (service as any).validateOrdByRequiredFlow = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeSimpleAction = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeLoteAction = jest.fn().mockResolvedValue({ ok: true });
    (service as any).resolveSucScope = jest.fn().mockResolvedValue({ isAdmin: false, allowedSucs: ['DF01'] });
    (service as any).assertBatchExternalLaboratorioForAnalyst = jest.fn();
    return service;
  }

  it('analista valida recepción externa en flujo 9, pero no recepción individual', async () => {
    const service = serviceFor('ANALISTA_ORD');
    await service.validarRecibirOrd({ code: 'ORD' } as any, user);
    expect((service as any).validateOrdByRequiredFlow).toHaveBeenCalledWith(
      'ORD', user,
      expect.objectContaining({ requiredFlow: 9, requireExternalLaboratorioForAnalyst: true, scopeFrontCode: 'DAT_JAO_ORD_RECIBIR' }),
      null,
    );
    await expect(service.recibir('ORD', {} as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).executeSimpleAction).not.toHaveBeenCalled();
    await service.recibirLote({ iords: ['ORD'] } as any, user, null);
    expect((service as any).assertBatchExternalLaboratorioForAnalyst).toHaveBeenCalledWith(
      ['ORD'], expect.anything(), 'ANALISTA_ORD',
    );
    expect((service as any).executeLoteAction).toHaveBeenCalled();
    expect((service as any).resolveSucScope).toHaveBeenCalledWith(user, null, 'DAT_JAO_ORD_RECIBIR');
    expect((service as any).executeLoteAction.mock.calls[0][3].scopeFrontCode).toBe('DAT_JAO_ORD_RECIBIR');
  });

  it('encargado valida recepción interna en flujo 5', async () => {
    const service = serviceFor('ENC_BISEL');
    await service.validarRecibirOrd({ code: 'ORD' } as any, user);
    expect((service as any).validateOrdByRequiredFlow).toHaveBeenCalledWith(
      'ORD', user,
      expect.objectContaining({ requiredFlow: 5, requireExternalLaboratorioForAnalyst: false }),
      null,
    );
  });

  it('control de calidad no recibe por la regla de rol', async () => {
    const service = serviceFor('CONDECAL');
    await expect(service.validarRecibirOrd({ code: 'ORD' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.recibir('ORD', {} as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.recibirLote({ iords: ['ORD'] } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.scanRecibir({ code: 'ORD' } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).validateOrdByRequiredFlow).not.toHaveBeenCalled();
    expect((service as any).executeSimpleAction).not.toHaveBeenCalled();
    expect((service as any).executeLoteAction).not.toHaveBeenCalled();
  });

  it('lectura sin actualización permite validar y rechaza tres escrituras', async () => {
    const service = serviceFor('JEF_TALLER');
    (service as any).access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canUpdate: false });
    await expect(service.validarRecibirOrd({ code: 'ORD' } as any, user)).resolves.toEqual({ ok: true });
    await expect(service.recibir('ORD', {} as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.recibirLote({ iords: ['ORD'] } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.scanRecibir({ code: 'ORD' } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sin lectura no permite validar, incluso con actualización', async () => {
    const service = serviceFor('JEF_TALLER');
    (service as any).access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false, canUpdate: true });
    await expect(service.validarRecibirOrd({ code: 'ORD' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect((service as any).validateOrdByRequiredFlow).not.toHaveBeenCalled();
  });
});
