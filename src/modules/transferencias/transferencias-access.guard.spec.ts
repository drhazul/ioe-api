import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TransferenciasController } from './transferencias.controller';
import { TransferenciasAccessGuard } from './transferencias-access.guard';

describe('Alcance CRUD de transferencias', () => {
  const proto = TransferenciasController.prototype;
  const actor = { sub: 5, roleId: 2 };
  const ctx = (handler: Function, reportes?: string) => ({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user: actor, query: { reportes } }) }),
  } as unknown as ExecutionContext);
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new TransferenciasAccessGuard(access as never, new Reflector());
  const routes: Record<string, string[]> = {
    canRead: ['findAll', 'sucursales', 'sucursalesOrigen', 'motivos', 'prioridades', 'estatus',
      'articulos', 'notificaciones', 'findOne', 'envio'],
    report: ['reportes', 'reporteDetalle'],
    canCreate: ['create', 'addDetalle', 'addDetalleBulk', 'addEvidencia', 'addDocumentoEvidencia'],
    canDelete: ['removeDetalle'],
    canUpdate: ['update', 'updateDetalle', 'contabilizarTodoDetalle', 'enviar', 'liberar',
      'rechazar', 'preparar', 'transito', 'recibir', 'contabilizar'],
  };
  it('cubre exactamente los handlers publicados', () => {
    expect(Object.values(routes).flat().sort()).toEqual(
      Object.getOwnPropertyNames(proto).filter(k => k !== 'constructor').sort(),
    );
  });
  for (const [flag, names] of Object.entries(routes)) {
    it.each(names)('%s requiere lectura y ' + flag, async name => {
      const handler = proto[name as keyof TransferenciasController];
      access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
      await expect(guard.canActivate(ctx(handler))).rejects.toThrow('Sin permiso');
      access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true });
      if (!['canRead', 'report'].includes(flag)) {
        await expect(guard.canActivate(ctx(handler))).rejects.toThrow('Sin permiso');
      }
      access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, [flag]: true });
      await expect(guard.canActivate(ctx(handler))).resolves.toBe(true);
      expect(access.getEffectiveCrudPermissions).toHaveBeenLastCalledWith(
        actor, flag === 'report' ? 'DAT_REP_TRAN' : 'DAT_JAA_TRAN', 'transferencias', true);
    });
  }
  it('solo el selector comparte contexto de reportes', async () => {
    access.getEffectiveCrudPermissions.mockImplementation(async (_, code) => ({ canRead: code === 'DAT_REP_TRAN' }));
    await expect(guard.canActivate(ctx(proto.sucursales, '1'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx(proto.findOne, '1'))).rejects.toThrow();
    await expect(guard.canActivate(ctx(proto.sucursales))).rejects.toThrow();
    await expect(guard.canActivate(ctx(() => null))).rejects.toThrow();
  });
});
