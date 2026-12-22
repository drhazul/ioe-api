import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DevolucionesProveedorController } from './devoluciones-proveedor.controller';
import { DevolucionesProveedorAccessGuard } from './devoluciones-proveedor-access.guard';

describe('Permisos devoluciones-proveedor', () => {
  const proto = DevolucionesProveedorController.prototype;
  const actor = { sub: 20, roleId: 2 };
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new DevolucionesProveedorAccessGuard(access as never, new Reflector());
  const context = (handler: Function, ordenes?: string) => ({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user: actor, query: { ordenes } }) }),
  } as unknown as ExecutionContext);
  const routes = Object.getOwnPropertyNames(proto).filter(k => k !== 'constructor');
  it('cubre todas las rutas y deniega un handler nuevo sin metadata', async () => {
    expect(routes).toHaveLength(26);
    await expect(guard.canActivate(context(() => null))).rejects.toThrow();
  });
  it.each(routes)('%s requiere lectura y permite el conjunto completo', async name => {
    const handler = proto[name as keyof DevolucionesProveedorController];
    const flags = { canRead: false, canUpdate: true, canDelete: true, canCreate: true };
    access.getEffectiveCrudPermissions.mockResolvedValue(flags);
    await expect(guard.canActivate(context(handler))).rejects.toThrow();
    access.getEffectiveCrudPermissions.mockResolvedValue({ ...flags, canRead: true });
    await expect(guard.canActivate(context(handler))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenLastCalledWith(
      actor, expect.any(String), 'devoluciones-proveedor', true);
  });
  it('alta y detalle requieren C, editar requiere U', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canCreate: true });
    await expect(guard.canActivate(context(proto.create))).resolves.toBe(true);
    await expect(guard.canActivate(context(proto.addDetalle))).resolves.toBe(true);
    await expect(guard.canActivate(context(proto.update))).rejects.toThrow();
  });
  it('consolidar y reemplazar evidencia requieren alta y cambio', async () => {
    for (const handler of [proto.consolidar, proto.addEvidenciaDocumento]) {
      for (const canCreate of [true, false]) {
        access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canCreate, canUpdate: !canCreate });
        await expect(guard.canActivate(context(handler))).rejects.toThrow();
      }
    }
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canUpdate: true });
    await expect(guard.canActivate(context(proto.removeDetalle))).rejects.toThrow();
  });
});
