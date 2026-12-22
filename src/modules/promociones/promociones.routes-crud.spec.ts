import { ForbiddenException, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PromocionesController } from './promociones.controller';
import { PromocionesService } from './promociones.service';

type CrudFlag = 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete';
type RouteContract = {
  handler: string;
  method: RequestMethod;
  path: string;
  serviceMethod: string;
  permissions: CrudFlag[] | null;
};

const read: CrudFlag[] = ['canRead'];
const create: CrudFlag[] = ['canRead', 'canCreate'];
const update: CrudFlag[] = ['canRead', 'canUpdate'];
const remove: CrudFlag[] = ['canDelete'];
const upsert: CrudFlag[] = ['canRead', 'canCreate', 'canUpdate'];

const routeContracts: RouteContract[] = [
  {
    method: RequestMethod.GET,
    path: '/',
    handler: 'findAll',
    serviceMethod: 'findAll',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/sucursales',
    handler: 'sucursales',
    serviceMethod: 'listSucursales',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/clientes',
    handler: 'clientes',
    serviceMethod: 'listClientes',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/t-prom',
    handler: 'tPromCatalog',
    serviceMethod: 'listCatalog',
    permissions: read,
  },
  {
    method: RequestMethod.POST,
    path: 'catalogos/t-prom',
    handler: 'createTPromCatalog',
    serviceMethod: 'createCatalogOption',
    permissions: create,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/tipo-desc',
    handler: 'tipoDescCatalog',
    serviceMethod: 'listCatalog',
    permissions: read,
  },
  {
    method: RequestMethod.POST,
    path: 'catalogos/tipo-desc',
    handler: 'createTipoDescCatalog',
    serviceMethod: 'createCatalogOption',
    permissions: create,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/t-beneficio',
    handler: 'tBeneficioCatalog',
    serviceMethod: 'listCatalog',
    permissions: read,
  },
  {
    method: RequestMethod.POST,
    path: 'catalogos/t-beneficio',
    handler: 'createTBeneficioCatalog',
    serviceMethod: 'createCatalogOption',
    permissions: create,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/depa',
    handler: 'depaCatalog',
    serviceMethod: 'listDepa',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/subd',
    handler: 'subdCatalog',
    serviceMethod: 'listSubd',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/clas',
    handler: 'clasCatalog',
    serviceMethod: 'listClas',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/scla',
    handler: 'sclaCatalog',
    serviceMethod: 'listScla',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/scla2',
    handler: 'scla2Catalog',
    serviceMethod: 'listScla2',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/guia',
    handler: 'guiaCatalog',
    serviceMethod: 'listGuia',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: 'catalogos/articulos',
    handler: 'articulosCatalog',
    serviceMethod: 'listArticulos',
    permissions: read,
  },
  {
    method: RequestMethod.GET,
    path: ':idProm',
    handler: 'findOne',
    serviceMethod: 'findOne',
    permissions: read,
  },
  {
    method: RequestMethod.POST,
    path: '/',
    handler: 'create',
    serviceMethod: 'create',
    permissions: create,
  },
  {
    method: RequestMethod.PATCH,
    path: ':idProm',
    handler: 'update',
    serviceMethod: 'update',
    permissions: update,
  },
  {
    method: RequestMethod.DELETE,
    path: ':idProm/hard',
    handler: 'removeHard',
    serviceMethod: 'removeHard',
    permissions: remove,
  },
  {
    method: RequestMethod.DELETE,
    path: ':idProm',
    handler: 'remove',
    serviceMethod: 'remove',
    permissions: remove,
  },
  {
    method: RequestMethod.GET,
    path: ':idProm/rifa/configuracion',
    handler: 'getRifaConfig',
    serviceMethod: 'getRifaConfig',
    permissions: read,
  },
  {
    method: RequestMethod.PUT,
    path: ':idProm/rifa/configuracion',
    handler: 'saveRifaConfig',
    serviceMethod: 'saveRifaConfig',
    permissions: upsert,
  },
  {
    method: RequestMethod.GET,
    path: ':idProm/configuracion',
    handler: 'getConfig',
    serviceMethod: 'getConfig',
    permissions: read,
  },
  {
    method: RequestMethod.PUT,
    path: ':idProm/configuracion',
    handler: 'saveConfig',
    serviceMethod: 'saveConfig',
    permissions: upsert,
  },
  {
    method: RequestMethod.POST,
    path: ':idProm/reordenar-prioridad',
    handler: 'reordenarPrioridad',
    serviceMethod: 'reordenarPrioridad',
    permissions: update,
  },
  {
    method: RequestMethod.GET,
    path: ':idProm/criterios',
    handler: 'listCriterios',
    serviceMethod: 'listCriterios',
    permissions: read,
  },
  {
    method: RequestMethod.POST,
    path: ':idProm/criterios',
    handler: 'createCriterio',
    serviceMethod: 'createCriterio',
    permissions: create,
  },
  {
    method: RequestMethod.PATCH,
    path: 'criterios/:idCriterio',
    handler: 'updateCriterio',
    serviceMethod: 'updateCriterio',
    permissions: update,
  },
  {
    method: RequestMethod.DELETE,
    path: 'criterios/:idCriterio',
    handler: 'removeCriterio',
    serviceMethod: 'removeCriterio',
    permissions: remove,
  },
  {
    method: RequestMethod.GET,
    path: ':idProm/beneficios',
    handler: 'listBeneficios',
    serviceMethod: 'listBeneficios',
    permissions: read,
  },
  {
    method: RequestMethod.POST,
    path: ':idProm/beneficios',
    handler: 'createBeneficio',
    serviceMethod: 'createBeneficio',
    permissions: create,
  },
  {
    method: RequestMethod.PATCH,
    path: 'beneficios/:idBeneficio',
    handler: 'updateBeneficio',
    serviceMethod: 'updateBeneficio',
    permissions: update,
  },
  {
    method: RequestMethod.DELETE,
    path: 'beneficios/:idBeneficio',
    handler: 'removeBeneficio',
    serviceMethod: 'removeBeneficio',
    permissions: remove,
  },
  {
    method: RequestMethod.POST,
    path: 'evaluar/:idfol',
    handler: 'evaluar',
    serviceMethod: 'evaluarFolio',
    permissions: null,
  },
  {
    method: RequestMethod.POST,
    path: 'aplicar/:idfol',
    handler: 'aplicar',
    serviceMethod: 'aplicarFolio',
    permissions: null,
  },
  {
    method: RequestMethod.GET,
    path: 'aplicadas/:idfol',
    handler: 'aplicadas',
    serviceMethod: 'aplicadasPorFolio',
    permissions: null,
  },
];

const user = {
  sub: 5003,
  roleId: 12008,
  username: 'promo-test',
  suc: 'DF01',
} as never;

function getControllerRoutes() {
  return Object.getOwnPropertyNames(PromocionesController.prototype)
    .filter((handler) => handler !== 'constructor')
    .flatMap((handler) => {
      const method =
        PromocionesController.prototype[handler as keyof PromocionesController];
      if (typeof method !== 'function') return [];
      const requestMethod = Reflect.getMetadata(METHOD_METADATA, method);
      const path = Reflect.getMetadata(PATH_METADATA, method);
      return requestMethod === undefined || path === undefined
        ? []
        : [
            {
              handler,
              method: requestMethod as RequestMethod,
              path: String(path),
            },
          ];
    });
}

const serviceInvocations: Record<
  string,
  (service: PromocionesService) => Promise<unknown>
> = {
  findAll: (service) => service.findAll({}, user),
  listSucursales: (service) => service.listSucursales(user),
  listClientes: (service) => service.listClientes(undefined, undefined, user),
  listCatalog: (service) => service.listCatalog('T_PROM', user),
  createCatalogOption: (service) =>
    service.createCatalogOption('T_PROM', {} as never, user),
  listDepa: (service) => service.listDepa(undefined, user),
  listSubd: (service) => service.listSubd(undefined, user),
  listClas: (service) => service.listClas(undefined, user),
  listScla: (service) => service.listScla(undefined, user),
  listScla2: (service) => service.listScla2(undefined, user),
  listGuia: (service) => service.listGuia(undefined, user),
  listArticulos: (service) => service.listArticulos({}, user),
  findOne: (service) => service.findOne('1', user),
  create: (service) => service.create({} as never, user),
  update: (service) => service.update('1', {} as never, user),
  remove: (service) => service.remove('1', user),
  removeHard: (service) => service.removeHard('1', user),
  getRifaConfig: (service) => service.getRifaConfig('1', user),
  saveRifaConfig: (service) => service.saveRifaConfig('1', {} as never, user),
  getConfig: (service) => service.getConfig('1', user),
  saveConfig: (service) => service.saveConfig('1', {} as never, user),
  reordenarPrioridad: (service) =>
    service.reordenarPrioridad('1', {} as never, user),
  listCriterios: (service) => service.listCriterios('1', user),
  createCriterio: (service) => service.createCriterio('1', {} as never, user),
  updateCriterio: (service) => service.updateCriterio('1', {} as never, user),
  removeCriterio: (service) => service.removeCriterio('1', user),
  listBeneficios: (service) => service.listBeneficios('1', user),
  createBeneficio: (service) => service.createBeneficio('1', {} as never, user),
  updateBeneficio: (service) => service.updateBeneficio('1', {} as never, user),
  removeBeneficio: (service) => service.removeBeneficio('1', user),
};

describe('PromocionesController CRUD route contract', () => {
  it('maps every route to its declared HTTP path and service operation', async () => {
    const actualRoutes = getControllerRoutes();
    expect(actualRoutes).toHaveLength(routeContracts.length);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, PromocionesController),
    ).toContain(JwtAuthGuard);

    const calls: string[] = [];
    const service = new Proxy(
      {},
      {
        get:
          (_target, property) =>
          (..._args: unknown[]) => {
            calls.push(String(property));
          },
      },
    );
    const controller = new PromocionesController(service as never);

    for (const expected of routeContracts) {
      const route = actualRoutes.find(
        ({ handler }) => handler === expected.handler,
      );
      expect(route).toEqual({
        handler: expected.handler,
        method: expected.method,
        path: expected.path,
      });
      calls.length = 0;
      await (controller as unknown as Record<string, () => unknown>)[
        expected.handler
      ]();
      expect(calls).toEqual([expected.serviceMethod]);
    }
  });

  it('assigns expected CRUD flags to each administrative service operation', async () => {
    const adminRoutes = routeContracts.filter(
      ({ permissions }) => permissions !== null,
    );
    const permissionsByMethod = new Map<string, CrudFlag[]>();
    for (const route of adminRoutes) {
      const existing = permissionsByMethod.get(route.serviceMethod);
      if (existing) {
        expect(existing).toEqual(route.permissions);
      } else {
        permissionsByMethod.set(route.serviceMethod, route.permissions!);
      }
    }

    for (const [method, permissions] of permissionsByMethod) {
      const service = new PromocionesService(
        { query: jest.fn() } as never,
        undefined,
        {} as never,
      );
      const stopAfterAuthorization = new ForbiddenException(
        'CRUD contract interception',
      );
      const assertCrudAccess = jest
        .spyOn(service as never, 'assertCrudAccess')
        .mockRejectedValue(stopAfterAuthorization);

      await expect(serviceInvocations[method](service)).rejects.toBe(
        stopAfterAuthorization,
      );
      expect(assertCrudAccess).toHaveBeenCalledWith(user, permissions);
    }
  });

  it('separates dual Front folio authorization from promotion administration', () => {
    const excluded = routeContracts
      .filter(({ permissions }) => permissions === null)
      .map(({ method, path, serviceMethod }) => ({
        method,
        path,
        serviceMethod,
      }));

    expect(excluded).toEqual([
      {
        method: RequestMethod.POST,
        path: 'evaluar/:idfol',
        serviceMethod: 'evaluarFolio',
      },
      {
        method: RequestMethod.POST,
        path: 'aplicar/:idfol',
        serviceMethod: 'aplicarFolio',
      },
      {
        method: RequestMethod.GET,
        path: 'aplicadas/:idfol',
        serviceMethod: 'aplicadasPorFolio',
      },
    ]);
  });
});
