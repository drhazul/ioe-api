require('reflect-metadata');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const sql = require('mssql');
const { AccessService } = require('../dist/modules/access/access.service');
const {
  FacturacionService,
} = require('../dist/modules/facturacion/facturacion.service');
const {
  CfdiCorreoService,
} = require('../dist/modules/cfdi/correo/cfdi-correo.service');
const views = new Map([
  ['FACTURA', undefined],
  ['FACTURA_VIEW', 'consulta'],
  ['FACTURA_QUADRUM', 'quadrum'],
]);
const fiscalOnly = process.argv[3] === '--fiscal';
const psOnly = process.argv[3] === '--ps';
const inventoryOnly = process.argv[3] === '--inventory';
const {
  TransferenciasService,
} = require('../dist/modules/transferencias/transferencias.service');
const {
  TransferenciasController,
} = require('../dist/modules/transferencias/transferencias.controller');
const {
  TransferenciasAccessGuard,
} = require('../dist/modules/transferencias/transferencias-access.guard');
const {
  SugeridosService,
} = require('../dist/modules/sugeridos/sugeridos.service');
const {
  SugeridosController,
} = require('../dist/modules/sugeridos/sugeridos.controller');
const {
  SugeridosAccessGuard,
} = require('../dist/modules/sugeridos/sugeridos-access.guard');
const { Reflector } = require('@nestjs/core');
const {
  GUARDS_METADATA,
  METHOD_METADATA,
} = require('@nestjs/common/constants');
const {
  RetirosController,
} = require('../dist/modules/retiros/retiros.controller');
const { RetirosGuard } = require('../dist/modules/retiros/retiros.guard');
const {
  ExplicitFrontTotalGuard,
} = require('../dist/modules/access/explicit-front-total.guard');
const { JwtAuthGuard } = require('../dist/common/guards/jwt-auth.guard');
const {
  PagosServiciosService,
} = require('../dist/modules/pagos-servicios/pagos-servicios.service');
const {
  PagosServiciosController,
  PsCrudGuard,
} = require('../dist/modules/pagos-servicios/pagos-servicios.controller');
const env = require('dotenv').parse(fs.readFileSync('.env'));
assert.equal(env.DB_HOST, '172.16.100.40');
assert.equal(Number(env.DB_PORT), 1434);
assert.equal(env.DB_NAME, 'IOEDESARROLLO');
const data = JSON.parse(fs.readFileSync(process.argv[2]));
const pool = new sql.ConnectionPool({
  server: env.DB_HOST,
  port: 1434,
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  pool: { max: 5 },
});
const cache = new Map();
function query(text, params = []) {
  assert(/^\s*SELECT\b/i.test(text));
  const key = JSON.stringify([text, params]);
  if (!cache.has(key)) {
    const req = pool.request();
    params.forEach((v, i) => req.input(String(i), v));
    cache.set(
      key,
      req.query(text).then((r) => r.recordset),
    );
  }
  return cache.get(key);
}
async function main() {
  await pool.connect();
  const [identity] = await query(
    'SELECT DB_NAME() AS db, @@SERVERNAME AS servidor',
  );
  assert.deepEqual(identity, { db: 'IOEDESARROLLO', servidor: 'dd7842d7ba7e' });
  assert.deepEqual(data.identity, identity);
  const users = await query(
    "SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO' AND IDUSUARIO>0 AND IDROL>=0",
  );
  const service = Object.assign(Object.create(AccessService.prototype), {
    ugfRepo: {
      find: ({ where }) =>
        query(
          'SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',
          [where.IDUSUARIO],
        ),
    },
    rgfRepo: {
      find: ({ where }) =>
        query(
          'SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',
          [where.IDROL],
        ),
    },
    gfmRepo: { manager: { query } },
  });
  // Solo resolución de permisos. Sin repositorios de escritura, correo ni PAC.
  const invoices = Object.assign(Object.create(FacturacionService.prototype), {
    access: service,
  });
  const mail = Object.assign(Object.create(CfdiCorreoService.prototype), {
    access: service,
  });
  for (const front of views.keys()) assert(data.mapa[front]?.length, front);
  const result = {
    psOnly,
    psAllowed: 0,
    psDenied: 0,
    psScopes: 0,
    withdrawalsAllowed: 0,
    withdrawalsDenied: 0,
    directRoutes: 0,
    directUsers: 0,
    fiscalOnly,
    fiscalAllowed: 0,
    fiscalDenied: 0,
    mailScopes: 0,
    utc: new Date().toISOString(),
    snapshot: data.utc,
    users: users.length,
    crud: 0,
    scope: 0,
    allowed: 0,
  };
  assert.equal(
    users.length,
    new Set(data.asignaciones.map((a) => a.IDUSUARIO)).size,
  );
  const queue = users.slice();
  const ps = new PagosServiciosService(null, null, null, service);
  const guard = new PsCrudGuard(service);
  const withdrawals = new RetirosGuard(service, new Reflector());
  const direct = new ExplicitFrontTotalGuard(service);
  function guardedRoutes(controller, check) {
    const guards = Reflect.getMetadata(GUARDS_METADATA, controller);
    assert(guards.includes(JwtAuthGuard) && guards.includes(check));
    return Object.getOwnPropertyNames(controller.prototype).filter((name) =>
      Reflect.hasMetadata(METHOD_METADATA, controller.prototype[name]),
    );
  }
  const withdrawalFlags = {
    create: 'CREATE',
    listToday: 'READ',
    getById: 'READ',
    addDetalle: 'UPDATE',
    setEfectivo: 'UPDATE',
    deleteDetalle: 'DELETE',
    finalize: 'UPDATE',
    cancel: 'UPDATE',
  };
  const transfers = new TransferenciasService({ query }, service);
  const suggestions = new SugeridosService({ query }, service);
  const transferGuard = new TransferenciasAccessGuard(service, new Reflector());
  const suggestionGuard = new SugeridosAccessGuard(service, new Reflector());
  const selectors = new Map([
    ['DAT_JAA_TRAN', [transferGuard, TransferenciasController, transfers, {}]],
    [
      'DAT_REP_TRAN',
      [transferGuard, TransferenciasController, transfers, { reportes: '1' }],
    ],
    ['DAT_JAA_SUG', [suggestionGuard, SugeridosController, suggestions, {}]],
    [
      'DAT_ORD_COMP',
      [suggestionGuard, SugeridosController, suggestions, { ordenes: '1' }],
    ],
  ]);
  result.selectors = {};
  if (!fiscalOnly && !psOnly) {
    for (const [code, [, controller]] of selectors) {
      assert(data.mapa[code]?.length);
      assert(
        guardedRoutes(
          controller,
          controller === TransferenciasController
            ? TransferenciasAccessGuard
            : SugeridosAccessGuard,
        ).includes('sucursales'),
      );
      result.selectors[code] = { read: 0, denied: 0, restricted: 0 };
    }
  }
  if (!fiscalOnly && !inventoryOnly) {
    assert.deepEqual(
      guardedRoutes(RetirosController, RetirosGuard).sort(),
      Object.keys(withdrawalFlags).sort(),
    );
    for (const name of ['DatRetCtrSvr', 'DatRetDetSvr', 'DatRetDetEfecSvr']) {
      const dir = name.toLowerCase();
      const controller = require(`../dist/modules/${dir}/${dir}.controller`)[
        name + 'Controller'
      ];
      const routes = guardedRoutes(controller, ExplicitFrontTotalGuard);
      assert.equal(routes.length, 5);
      result.directRoutes += routes.length;
    }
  }
  const operations = {
    READ: [
      'sucursales',
      'listFolios',
      'getPanel',
      'getCreditosContexto',
      'getAdeudosCliente',
      'getAdeudosFolioDetalle',
      'summaryFormaPago',
    ],
    CREATE: ['operadoresAlta', 'createFolio'],
    UPDATE: [
      'updateFolioCliente',
      'addTicketService',
      'setTicketReferenceFolio',
      'setTicketReferenceGasto',
      'updateTicketPvta',
      'deleteTicketLine',
      'procesar',
      'addFormaPago',
      'finalizarPago',
    ],
    DELETE: ['deleteFormaPago'],
  };
  assert.deepEqual(
    Object.values(operations).flat().sort(),
    Object.getOwnPropertyNames(PagosServiciosController.prototype)
      .filter((k) => !['constructor', 'requestIp'].includes(k))
      .sort(),
  );
  assert(data.mapa.PV_CAJAS.includes('pagos-servicios'));
  async function worker() {
    while (queue.length) {
      const {
        IDUSUARIO: sub,
        IDROL: roleId,
        USERNAME: username,
        SUC: suc,
      } = queue.shift();
      const user = { sub, roleId, username, suc };
      const ids = data.asignaciones
        .filter((a) => a.IDUSUARIO === sub)
        .map((a) => a.grupo);
      assert(ids.length);
      const total = ids.includes(0);
      const active = data.grupos
        .filter((g) => g.ACTIVO && ids.includes(g.IDGRUPMOD_FRONT))
        .map((g) => g.IDGRUPMOD_FRONT);
      const ums = data.sucursales.filter((r) => r.IDUSUARIO === sub);
      for (const [front, backends] of Object.entries(data.mapa)) {
        if (fiscalOnly && !views.has(front)) continue;
        if (psOnly && front !== 'PV_CAJAS') continue;
        if (inventoryOnly && !selectors.has(front)) continue;
        if (!backends.length && !ums.some((r) => r.modulo === front)) continue;
        const expected = total
          ? []
          : ums
              .filter((r) => r.modulo === front)
              .map((r) => r.suc)
              .sort();
        const scope = await service.getUserBranchScope(user, front);
        assert.equal(scope.accesoTotal, total);
        assert.deepEqual(
          scope.sucursales.map((s) => s.toUpperCase()).sort(),
          expected,
          front + ' sucursales ID ' + sub,
        );
        result.scope++;
        const f = data.front.find((f) => f.CODIGO === front && f.ACTIVO);
        const rows = data.permisos.filter(
          (p) =>
            p.ACTIVO &&
            p.front === front &&
            active.includes(p.IDGRUPMOD_FRONT) &&
            data.grupos_front.some(
              (l) =>
                l.IDGRUPMOD_FRONT === p.IDGRUPMOD_FRONT &&
                l.IDMOD_FRONT === f?.IDMOD_FRONT,
            ) &&
            backends.includes(p.backend) &&
            data.backend.some((b) => b.ACTIVO && b.CODIGO === p.backend),
        );
        if (front === 'DAT_ORD_COMP') {
          const actions = {
            CREATE: ['create', 'addDetalle'],
            UPDATE: [
              'updateDetalle', 'enviar', 'autorizar', 'rechazar', 'anular',
              'devolverSucursal', 'recepcionParcial', 'recepcionTotal',
              'recepcionDiferencias',
            ],
            DELETE: ['removeDetalle'],
          };
          result.orderGuards ??= {};
          for (const [flag, methods] of Object.entries(actions)) {
            const allowed = total ||
              (rows.some((p) => p.CAN_READ) && rows.some((p) => p['CAN_' + flag]));
            for (const method of methods) {
              const handler = SugeridosController.prototype[method];
              assert.equal(typeof handler, 'function', method);
              const decision = suggestionGuard.canActivate({
                getHandler: () => handler,
                switchToHttp: () => ({ getRequest: () => ({ user }) }),
              });
              const stats = result.orderGuards[method] ??= { allowed: 0, denied: 0 };
              if (allowed) {
                assert.equal(await decision, true);
                stats.allowed++;
              } else {
                await assert.rejects(decision, (e) => e.getStatus?.() === 403);
                stats.denied++;
              }
            }
          }
        }
        if (selectors.has(front)) {
          const [gate, Controller, svc, params] = selectors.get(front);
          const stats = result.selectors[front];
          const decision = gate.canActivate({
            getHandler: () => Controller.prototype.sucursales,
            switchToHttp: () => ({
              getRequest: () => ({ user, query: params }),
            }),
          });
          if (!total && !rows.some((p) => p.CAN_READ)) {
            await assert.rejects(decision, (e) => e.getStatus?.() === 403);
            stats.denied++;
          } else {
            assert.equal(await decision, true);
            const home = ums[0].propia;
            const branches = total
              ? (
                  await query(
                    "SELECT SUC FROM dbo.DAT_SUC WHERE LTRIM(RTRIM(SUC)) NOT IN ('','000')",
                  )
                )
                  .map((r) => r.SUC.trim())
                  .sort()
              : expected.length
                ? expected
                : home && home !== '000'
                  ? [home]
                  : [];
            try {
              const list = await svc.catalogSucursales(
                user,
                !!(params.reportes || params.ordenes),
              );
              assert.deepEqual(list.sort(), branches);
              stats.read++;
            } catch (e) {
              if (
                e.getStatus?.() !== 403 ||
                total ||
                front !== 'DAT_REP_TRAN' ||
                e.message !== 'Accion reservada a jefe de inventarios.'
              )
                throw e;
              stats.restricted++;
            }
          }
        }
        if (front === 'PV_CAJAS') {
          const can = (flag) => total || rows.some((p) => p['CAN_' + flag]);
          for (const [flag, names] of Object.entries(operations)) {
            for (const name of names) {
              const permitted = await guard.canActivate({
                getHandler: () => PagosServiciosController.prototype[name],
                switchToHttp: () => ({ getRequest: () => ({ user }) }),
              });
              assert.equal(permitted, can('READ') && can(flag), name);
              if (permitted) result.psAllowed++;
              else result.psDenied++;
            }
          }
          const own = ums[0].propia;
          const allowed =
            total || expected.length
              ? expected
              : own && own !== '000'
                ? [own]
                : [];
          if (!total && !allowed.length) {
            await assert.rejects(
              ps.branchOptions(user),
              (e) => e.getStatus?.() === 403,
            );
          } else {
            const options = await ps.branchOptions(user);
            assert.equal(options.accesoTotal, total);
            assert.deepEqual(options.sucursales.sort(), allowed);
            if (!total) assert(allowed.includes(options.suc));
          }
          result.psScopes++;
          const switchToHttp = () => ({ getRequest: () => ({ user }) });
          const directAccess = direct.canActivate({ switchToHttp });
          if (total) {
            assert.equal(await directAccess, true);
            result.directUsers++;
          } else
            await assert.rejects(directAccess, (e) => e.getStatus?.() === 403);
          for (const [name, flag] of Object.entries(withdrawalFlags)) {
            const decision = withdrawals.canActivate({
              switchToHttp,
              getHandler: () => RetirosController.prototype[name],
            });
            const branchAllowed =
              total || (own && own !== '000' && allowed.includes(own));
            if (branchAllowed && can('READ') && can(flag)) {
              assert.equal(await decision, true);
              result.withdrawalsAllowed++;
            } else {
              await assert.rejects(decision, (e) => e.getStatus?.() === 403);
              result.withdrawalsDenied++;
            }
          }
        }
        if (views.has(front)) {
          const own = ums[0].propia;
          const branches = total
            ? null
            : expected.length
              ? expected
              : own && own !== '000'
                ? [own]
                : [];
          const can = (flag) => total || rows.some((p) => p[flag]);
          const read = can('CAN_READ') && (total || branches.length > 0);
          for (const action of [undefined, 'create', 'update']) {
            const permitted =
              read &&
              (!action ||
                (front === 'FACTURA' &&
                  can('CAN_UPDATE') &&
                  (action !== 'create' || can('CAN_CREATE'))));
            const resolution = invoices.invoiceScope(
              user,
              views.get(front),
              action,
            );
            if (permitted) {
              assert.deepEqual(await resolution, branches);
              result.fiscalAllowed++;
            } else {
              await assert.rejects(resolution, (e) => e.getStatus?.() === 403);
              result.fiscalDenied++;
            }
          }
          if (front === 'FACTURA_QUADRUM') {
            assert.deepEqual(await mail.alcanceEnvios(user), branches);
            result.mailScopes++;
          }
        }
        for (const backend of backends) {
          const actual = await service.getEffectiveCrudPermissions(
            user,
            front,
            backend,
          );
          for (const op of ['Read', 'Create', 'Update', 'Delete']) {
            const granted =
              total || rows.some((p) => p['CAN_' + op.toUpperCase()]);
            assert.equal(
              actual['can' + op],
              granted,
              [sub, front, backend, op].join('/'),
            );
            if (granted && !total) result.allowed++;
          }
          result.crud++;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  console.log(JSON.stringify(result));
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
