import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RecepcionesController } from './recepciones.controller';
import { RecepcionesAccessGuard } from './recepciones-access.guard';

describe('CRUD DAT_REC', () => {
  const user = { sub: 11, roleId: 2 };
  const context = (handler: Function) => ({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext);
  const handlers = Object.getOwnPropertyNames(RecepcionesController.prototype)
    .filter(name => name !== 'constructor')
    .map(name => RecepcionesController.prototype[name as keyof RecepcionesController]);
  it('19 rutas requieren lectura y el par activo de Recepciones', async () => {
    expect(handlers).toHaveLength(19);
    const access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: false, canCreate: true, canUpdate: true }) };
    const guard = new RecepcionesAccessGuard(access as never, new Reflector());
    for (const handler of handlers) await expect(guard.canActivate(context(handler))).rejects.toThrow('Sin permiso');
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_REC', 'recepciones', true);
    await expect(guard.canActivate(context(() => null))).rejects.toThrow('sin permiso definido');
  });
  it.each([[false, false, 10], [true, false, 12], [false, true, 16], [true, true, 19]] as const)(
    'C=%s U=%s permite %s rutas', async (canCreate, canUpdate, expected) => {
      const access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true, canCreate, canUpdate }) };
      const guard = new RecepcionesAccessGuard(access as never, new Reflector());
      const results = await Promise.allSettled(handlers.map(handler => guard.canActivate(context(handler))));
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(expected);
      const draft = guard.canActivate(context(RecepcionesController.prototype.guardarBorrador));
      if (canCreate && canUpdate) await expect(draft).resolves.toBe(true);
      else await expect(draft).rejects.toThrow('Sin permiso');
    },
  );
});
