import { ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { CfdiAccessGuard } from './cfdi-access.guard';
import { CfdiController } from './cfdi.controller';
import { CfdiCorreoController } from './correo/cfdi-correo.controller';

const crud = jest.fn();
const authorization = jest.fn();
const guard = new CfdiAccessGuard({ getEffectiveCrudPermissions: crud, getEffectiveCrudAuthorization: authorization } as never);
const user = { sub: 123, roleId: 8002, username: 'TEST' };
const run = (handler: Function, method = 'GET', currentUser: object = user) => guard.canActivate({
  getHandler: () => handler,
  switchToHttp: () => ({ getRequest: () => ({ user: currentUser, method }) }),
} as ExecutionContext);
const fiscal = CfdiController.prototype;
const correo = CfdiCorreoController.prototype;
beforeEach(() => {
  crud.mockReset().mockResolvedValue({ canRead: true });
  authorization.mockReset().mockResolvedValue({ accesoTotal: true, permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true } });
});

it('protege las 36 rutas y deniega rutas sin clasificar', async () => {
  crud.mockResolvedValue({canRead: true, canCreate: true, canUpdate: true});
  let count = 0;
  for (const controller of [CfdiController, CfdiCorreoController]) {
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toContain(CfdiAccessGuard);
    for (const key of Object.getOwnPropertyNames(controller.prototype)) {
      const fn = controller.prototype[key];
      if (!Reflect.hasMetadata(METHOD_METADATA, fn)) continue;
      await expect(run(fn, 'GET', { sub: 1, roleId: 0 })).resolves.toBe(true);
      count++;
    }
  }
  expect(count).toBe(36);
  await expect(run(() => 1)).rejects.toThrow('configurado');
});

it('no otorga acceso por rol 8002 y separa correo', async () => {
  crud.mockResolvedValue({canRead: false, canUpdate: true});
  await expect(run(correo.envios)).rejects.toThrow('permiso');
  expect(crud).toHaveBeenCalledWith(user, 'FACTURA_QUADRUM', 'cfdi_correo', true);
  await expect(run(fiscal.estado)).rejects.toThrow('permiso');
  expect(crud).toHaveBeenCalledWith(user, 'FACTURA_QUADRUM', 'cfdi', true);
});

it('separa simulacion, timbrado, cancelacion y reintento', async () => {
  await expect(run(fiscal.probar)).resolves.toBe(true);
  for (const method of [fiscal.emitir, fiscal.emitirNotaCredito, fiscal.emitirComplementoPago, fiscal.timbrarPrueba]) {
    await expect(run(method)).rejects.toThrow('permiso');
  }
  crud.mockResolvedValue({canRead: true, canCreate: true});
  await expect(run(fiscal.emitir)).resolves.toBe(true);
  await expect(run(fiscal.cancelar)).rejects.toThrow('permiso');
  await expect(run(correo.reintentar)).rejects.toThrow('permiso');
  crud.mockResolvedValue({canRead: true, canUpdate: true});
  await expect(run(fiscal.cancelar)).resolves.toBe(true);
  await expect(run(correo.reintentar)).resolves.toBe(true);
  await expect(run(fiscal.emitir)).rejects.toThrow('permiso');
});

it('exige ACCESO_TOTAL incluso para capacidades CSD', async () => {
  authorization.mockResolvedValue({ accesoTotal: false, permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true } });
  await expect(run(fiscal.capacidadesCsd)).rejects.toThrow('ACCESO_TOTAL');
  expect(authorization).toHaveBeenCalledWith(user, 'FACTURA_CSD', 'cfdi');
  authorization.mockResolvedValue({ accesoTotal: true, permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true } });
  await expect(run(fiscal.capacidadesCsd)).resolves.toBe(true);
});

it('separa lectura de FACTURA_QUADRUM y restringe CSD a acceso total', async () => {
  authorization.mockResolvedValue({ accesoTotal: true, permissions: {canRead: true, canUpdate: true, canCreate: true, canDelete: false} });
  await expect(run(fiscal.listarCsd)).resolves.toBe(true);
  await expect(run(fiscal.guardarCsd, 'POST', {sub: 1, roleId: 0})).resolves.toBe(true);
  authorization.mockResolvedValueOnce({ accesoTotal: false, permissions: {canRead: true, canUpdate: true, canCreate: true, canDelete: false} });
  await expect(run(fiscal.actualizarCuentaQuadrum, 'PATCH', {sub: 1, roleId: 0})).rejects.toThrow('ACCESO_TOTAL');
  crud.mockResolvedValue({canRead: true});
  await expect(run(fiscal.estado)).resolves.toBe(true);
  expect(crud).toHaveBeenLastCalledWith(user, 'FACTURA_QUADRUM', 'cfdi', true);
});

it('no permite que identidad admin sustituya ACCESO_TOTAL para CSD', async () => {
  const admin = {sub: 1, roleId: 0, username: 'ADMIN'};
  authorization.mockResolvedValue({accesoTotal: false, permissions: {canRead: true, canCreate: true, canUpdate: true, canDelete: true}});
  await expect(run(fiscal.listarCsd, 'GET', admin)).rejects.toThrow('ACCESO_TOTAL');
  await expect(run(fiscal.guardarCsd, 'POST', admin)).rejects.toThrow('ACCESO_TOTAL');
});

it('permite consulta minima CSD desde QUADRUM solo con lectura del Front', async () => {
  authorization.mockResolvedValue({accesoTotal: false, permissions: {canRead: false}});
  crud.mockResolvedValue({canRead: true, canCreate: false, canUpdate: false, canDelete: false});
  await expect(run(fiscal.consultarEstadoCsdFolios, 'POST')).resolves.toBe(true);
  expect(crud).toHaveBeenCalledWith(user, 'FACTURA_QUADRUM', 'cfdi', true);

  crud.mockResolvedValue({canRead: false, canCreate: true, canUpdate: true, canDelete: true});
  await expect(run(fiscal.consultarEstadoCsdFolios, 'POST')).rejects.toThrow('QUADRUM');
});
