import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { RetirosController } from './retiros.controller';
import { RetirosCatalogosController } from './retiros-catalogos.controller';
import { RetirosGuard, RetiroAction } from './retiros.guard';

const reflector = new Reflector();
const actions = {
  listToday: 'canRead', getById: 'canRead', listFormasRetiro: 'canRead',
  create: 'canCreate', addDetalle: 'canUpdate', setEfectivo: 'canUpdate',
  deleteDetalle: 'canDelete', finalize: 'canUpdate', cancel: 'canUpdate',
};
const actor = { sub: 7, roleId: 3, username: 'opv', suc: 'DF01' };
const run = (handler: Function, flags: object, sucursales: string[] = [], accesoTotal = false) => {
  const guard = new RetirosGuard({
    getEffectiveCrudPermissions: jest.fn(async (user, front, back) => {
      expect([user, front, back]).toEqual([actor, 'PV_CAJAS', 'retiros']);
      return flags;
    }),
    getUserBranchScope: jest.fn(async () => ({ accesoTotal, sucursales })),
  } as unknown as AccessService, reflector);
  return guard.canActivate({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user: actor }) }),
  } as unknown as ExecutionContext);
};

describe('Retiro parcial', () => {
  it.each([RetirosController, RetirosCatalogosController])('protege %p', controller => {
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([JwtAuthGuard, RetirosGuard]);
  });
  it.each(Object.entries(actions))('%s exige %s', async (name, action) => {
    const handler = Reflect.get(RetirosController.prototype, name) ??
      Reflect.get(RetirosCatalogosController.prototype, name);
    expect(reflector.get(RetiroAction, handler)).toBe(action);
    await expect(run(handler, {canRead: true, [action]: true})).resolves.toBe(true);
    await expect(run(handler, {canRead: true, [action]: false})).rejects.toThrow(ForbiddenException);
  });
  it('no sustituye la sucursal de OPV por otra asignada', async () => {
    const handler = RetirosController.prototype.listToday;
    await expect(run(handler, {canRead: true}, ['DF02'])).rejects.toThrow(ForbiddenException);
    await expect(run(handler, {canRead: true}, ['DF02'], true)).resolves.toBe(true);
    await expect(run(handler, {canRead: true}, ['DF01'])).resolves.toBe(true);
  });
  it('deniega una ruta sin política', async () => {
    await expect(run(() => null, {canRead: true})).rejects.toThrow(ForbiddenException);
  });
});
