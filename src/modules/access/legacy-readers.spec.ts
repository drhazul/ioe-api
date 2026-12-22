import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Logger, RequestMethod } from '@nestjs/common';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { AdminController } from '../admin/admin.controller';
import { MeController } from '../me/me.controller';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';

describe('compatibilidad de permisos históricos', () => {
  it('registra solo la ruta estática al consultar lectores legacy', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const staticLog = jest.spyOn(Logger, 'log').mockImplementation(() => undefined);
    try {
      const me = new MeController({ getBackendPerms: jest.fn().mockResolvedValue([]) } as any);
      const admin = new AdminController({ getBackendPerms: jest.fn().mockResolvedValue([]) } as any);
      const access = new AccessController({ getBackendPerms: jest.fn().mockResolvedValue([]) } as any);
      await me.getBackendPerms({ roleId: 123 });
      await admin.getBackend('123');
      await access.getBackendPerms('123');
      expect(log.mock.calls).toEqual([
        ['GET /me/backend-perms'],
        ['GET /admin/roles/:id/backend-perms'],
      ]);
      expect(staticLog).toHaveBeenCalledWith('GET /access/roles/:id/permisos-backend', 'LegacyPermissionsReader');
    } finally {
      log.mockRestore();
      staticLog.mockRestore();
    }
  });
  it.each([
    [AdminController, 'roles/:id/backend-perms'],
    [MeController, 'backend-perms'],
    [AccessController, 'roles/:id/permisos-backend'],
  ] as const)('conserva un único GET obsoleto por contrato %s', (controller, path) => {
    const methods = Object.getOwnPropertyNames(controller.prototype)
      .map(name => (controller.prototype as any)[name])
      .filter(fn => Reflect.getMetadata(PATH_METADATA,fn) === path);
    expect(methods).toHaveLength(1);
    expect(Reflect.getMetadata(METHOD_METADATA,methods[0])).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(DECORATORS.API_OPERATION,methods[0])).toMatchObject({deprecated:true});
  });

  it('ignora un total histórico y respeta asignación individual sobre rol Front total',async()=>{
    const legacy = {find:jest.fn().mockResolvedValue([{IDGRUP_MODULO:0, ACTIVO:true}])};
    const roles = {find:jest.fn().mockResolvedValue([{IDGRUPMOD_FRONT:0}])};
    const users = {find:jest.fn().mockResolvedValue([{IDGRUPMOD_FRONT:7}])};
    const query = jest.fn().mockResolvedValue([{canRead:1,canCreate:0,canUpdate:0,canDelete:0}]);
    const stub = {} as any;
    const service = new AccessService(stub,stub,stub,legacy as any,stub,stub,
      {manager:{query}} as any,roles as any,users as any,stub,stub);
    const flags=await service.getEffectiveCrudPermissions({sub:3,roleId:9},'PV_CAJAS','pagos-servicios');
    expect(flags).toEqual({canRead:true,canCreate:false,canUpdate:false,canDelete:false});
    expect(await service.hasExplicitFrontTotal(3,9)).toBe(false);
    expect(legacy.find).not.toHaveBeenCalled();
    expect(roles.find).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(expect.stringContaining('dbo.GRUPMOD_FRONT_PERM'),['PV_CAJAS',7,'factclientshp','datart','pagos-servicios','dat-form','datcatreg','datcatuso','jrq','pv-devoluciones', 'formas-pago-cambios', 'pvctrfolasvr', 'pvticketlog', 'pvctrords', 'pvctrordsdet', 'pvctrfolform', 'retiros', 'refdetalle']);
    expect(query.mock.calls[0][0]).not.toContain('ROL_GRUP_MODULO_PERM');
  });
});
