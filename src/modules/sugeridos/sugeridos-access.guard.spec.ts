import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SugeridosController } from './sugeridos.controller';
import { SugeridosAccessGuard } from './sugeridos-access.guard';

describe('Permisos sugeridos', () => {
  const proto = SugeridosController.prototype;
  const actor = { sub: 20, roleId: 2 };
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new SugeridosAccessGuard(access as never, new Reflector());
  const context = (handler: Function, ordenes?: string) => ({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user: actor, query: { ordenes } }) }),
  } as unknown as ExecutionContext);
  const routes = Object.getOwnPropertyNames(proto).filter(k => k !== 'constructor');
  it('cubre todas las rutas y deniega un handler nuevo sin metadata', async () => {
    expect(routes).toHaveLength(20);
    await expect(guard.canActivate(context(() => null))).rejects.toThrow();
  });
  it('entrega exige lectura de órdenes y no basta la de sugeridos', async () => {
    access.getEffectiveCrudPermissions.mockImplementation(async (_, front) => ({canRead: front === 'DAT_JAA_SUG'}));
    await expect(guard.canActivate(context(proto.delivery))).rejects.toThrow();
    expect(access.getEffectiveCrudPermissions).toHaveBeenLastCalledWith(actor, 'DAT_ORD_COMP', 'sugeridos', true);
    access.getEffectiveCrudPermissions.mockResolvedValue({canRead:true});
    await expect(guard.canActivate(context(proto.delivery))).resolves.toBe(true);
  });
  it.each(routes)('%s requiere lectura y permite el conjunto completo', async name => {
    const handler = proto[name as keyof SugeridosController];
    const flags = { canRead: false, canUpdate: true, canDelete: true, canCreate: true };
    access.getEffectiveCrudPermissions.mockResolvedValue(flags);
    await expect(guard.canActivate(context(handler))).rejects.toThrow();
    access.getEffectiveCrudPermissions.mockResolvedValue({ ...flags, canRead: true });
    await expect(guard.canActivate(context(handler))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenLastCalledWith(
      actor, expect.any(String), 'sugeridos', true);
  });
  it('separa calculo, proveedores y selector de ordenes', async () => {
    access.getEffectiveCrudPermissions.mockImplementation(async (_, code) => ({ canRead: code === 'DAT_JAA_SUG' }));
    await expect(guard.canActivate(context(proto.calcular))).resolves.toBe(true);
    await expect(guard.canActivate(context(proto.sucursales, '1'))).rejects.toThrow();
    await expect(guard.canActivate(context(proto.findOne))).rejects.toThrow();
    await expect(guard.canActivate(context(proto.proveedores))).resolves.toBe(true);
    access.getEffectiveCrudPermissions.mockImplementation(async (_, code) => ({ canRead: code === 'DAT_ORD_COMP' }));
    await expect(guard.canActivate(context(proto.proveedores))).resolves.toBe(true);
    await expect(guard.canActivate(context(proto.sucursales))).rejects.toThrow();
    await expect(guard.canActivate(context(proto.create))).rejects.toThrow();
  });
});
