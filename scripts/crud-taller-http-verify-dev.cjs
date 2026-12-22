// Reproducible DEV-only HTTP/JWT check for Taller assignment authorization.
// Default SELECT-only. --session-rollback exercises disposable DEV sessions
// inside a transaction. No commercial ORD rows or write procedures are used.
require('reflect-metadata');

const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const { DataSource } = require('typeorm');
const { Test } = require('@nestjs/testing');
const { PassportModule } = require('@nestjs/passport');
const { ConfigService } = require('@nestjs/config');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const { JwtStrategy } = require('../dist/modules/auth/jwt.strategy');
const { UsersService } = require('../dist/modules/users/users.service');
const { AuditService } = require('../dist/modules/audit/audit.service');
const { SessionTimeoutService } = require('../dist/modules/auth/session-timeout.service');
const { AccessService } = require('../dist/modules/access/access.service');
const { AccessController } = require('../dist/modules/access/access.controller');
const { isAdminIdentity } = require('../dist/common/security/admin-identity');
const { OrdenesTrabajoService } = require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service');
const { OrdenesTrabajoController } = require('../dist/modules/ordenes-trabajo/ordenes-trabajo.controller');
const { MeService } = require('../dist/modules/me/me.service');
const { PvCtrFolAsvrController } = require('../dist/modules/pvctrfolasvr/pvctrfolasvr.controller');
const { PvCtrFolAsvrService } = require('../dist/modules/pvctrfolasvr/pvctrfolasvr.service');
const { PagosServiciosController } = require('../dist/modules/pagos-servicios/pagos-servicios.controller');
const { PagosServiciosService } = require('../dist/modules/pagos-servicios/pagos-servicios.service');
const { VentasController } = require('../dist/modules/ventas/ventas.controller');
const { VentasService } = require('../dist/modules/ventas/ventas.service');
const { VentasPdfService } = require('../dist/modules/ventas/ventas-pdf.service');
const { VentasExcelService } = require('../dist/modules/ventas/ventas-excel.service');
const frontEntities = ['mod-front','grupmod-front','grupmod-front-mod','rol-grupmod-front','usr-grupmod-front']
  .map(name => Object.values(require('../dist/modules/me/entities/' + name + '.entity'))[0]);

const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');
if (!fs.existsSync(envPath)) throw new Error('Falta .env local; no se imprime ni modifica.');
const env = dotenv.parse(fs.readFileSync(envPath));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO'
) {
  throw new Error('Guard detenido: .env no apunta exactamente a IOEDESARROLLO DEV.');
}
if (!env.JWT_SECRET) throw new Error('JWT_SECRET no disponible en .env local.');

const exportTests = process.argv.includes('--exports') ? require('./crud-exports-http-dev.cjs') : null;
const source = new DataSource({
  type: 'mssql',
  host: env.DB_HOST,
  port: Number(env.DB_PORT),
  username: env.DB_USER,
  password: env.DB_PASS,
  database: env.DB_NAME,
  schema: 'dbo',
  synchronize: false,
  entities: [...frontEntities,...(exportTests?.entities ?? [])],
  options: { encrypt: false, trustServerCertificate: true },
});

const FRONT = 'DAT_JAO_ORD_ASIGNAR';
const BACKEND = 'ordenes-trabajo';

async function main() {
  await source.initialize();
  const select = (sql, params = []) => {
    // Allow only the reviewed read-only DAT_LAB_ACCESO CTE in addition to SELECT.
    const labQuery = require('node:crypto').createHash('sha256')
      .update(sql.trim().replace(/\s+/g, ' ')).digest('hex') ===
      '96e7c29d2ddda5f5bb78bc5278196f3f7978d873886842c35ef010effbc243f2';
    if (!/^\s*SELECT\b/i.test(sql) && !labQuery) {
      throw new Error('Guard SQL bloqueó sentencia no SELECT.');
    }
    return source.query(sql, params);
  };

  const identity = (await select('SELECT DB_NAME() AS db, @@SERVERNAME AS server'))[0];
  if (identity?.db !== 'IOEDESARROLLO' || identity?.server !== 'dd7842d7ba7e') {
    throw new Error('Guard detenido: identidad real de SQL no coincide con IOEDESARROLLO esperado.');
  }

  const users = await select(
    `SELECT TOP (500) IDUSUARIO, IDROL, USERNAME, SUC, ESTATUS, NIVEL,
            FORZAR_CAMBIO_PASS
     FROM dbo.USUARIO
     WHERE ESTATUS = 'ACTIVO' AND ISNULL(FORZAR_CAMBIO_PASS, 0) = 0
     ORDER BY IDUSUARIO`,
  );
  if (!users.length) throw new Error('No hay usuarios DEV aptos para la comprobación.');
  // Use DEV schema evidence to identify a status field if one exists. Current
  // entity has none; when DB has a recognized active value, filter by it.
  const statusColumns = await select(
    `SELECT c.name AS columnName
     FROM sys.columns c
     WHERE c.object_id = OBJECT_ID(N'dbo.DAT_SUC')
       AND UPPER(c.name) IN ('ACTIVO', 'ACTIVA', 'ESTATUS', 'STATUS')
     ORDER BY CASE UPPER(c.name)
       WHEN 'ACTIVO' THEN 1 WHEN 'ACTIVA' THEN 2
       WHEN 'ESTATUS' THEN 3 ELSE 4 END`,
  );
  const activeTokens = new Set(['1', 'TRUE', 'S', 'SI', 'ACTIVO', 'ACTIVA', 'ACTIVE']);
  let activeStatus = null;
  for (const item of statusColumns) {
    const column = String(item.columnName);
    if (!['ACTIVO', 'ACTIVA', 'ESTATUS', 'STATUS'].includes(column.toUpperCase())) continue;
    const values = await select(
      `SELECT DISTINCT UPPER(LTRIM(RTRIM(CONVERT(nvarchar(50), [${column}])))) AS value
       FROM dbo.DAT_SUC WHERE [${column}] IS NOT NULL`,
    );
    const activeValues = values.map((row) => String(row.value).trim().toUpperCase())
      .filter((value) => activeTokens.has(value));
    if (activeValues.length) {
      activeStatus = { column, values: [...new Set(activeValues)] };
      break;
    }
  }
  if (statusColumns.length && !activeStatus) {
    throw new Error('DAT_SUC tiene columna de estado, pero valor activo no reconocible; guard detenido.');
  }
  const statusParams = activeStatus?.values ?? [];
  const statusClause = activeStatus
    ? `AND UPPER(LTRIM(RTRIM(CONVERT(nvarchar(50), [${activeStatus.column}])))) IN (${statusParams.map((_, index) => `@${index}`).join(', ')})`
    : '';
  const realBranches = (await select(
    `SELECT LTRIM(RTRIM(SUC)) AS SUC
     FROM dbo.DAT_SUC
     WHERE SUC IS NOT NULL AND LTRIM(RTRIM(SUC)) <> ''
       AND UPPER(LTRIM(RTRIM(SUC))) <> '000'
       ${statusClause}
     ORDER BY SUC`,
    statusParams,
  )).map((row) => String(row.SUC).trim().toUpperCase());
  if (realBranches.length < 2) throw new Error('DAT_SUC no contiene dos sucursales de operación para comparar alcance.');

  const roleFrontRepo = {
    find: ({ where }) => select(
      'SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL = @0 AND ACTIVO = 1',
      [where.IDROL],
    ),
  };
  const userFrontRepo = {
    find: ({ where }) => select(
      'SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO = @0 AND ACTIVO = 1',
      [where.IDUSUARIO],
    ),
  };
  const editing = process.argv.includes('--editor-rollback');
  if (editing && !process.argv.includes('--session-rollback')) throw Error('Editor requiere rollback de sesión');
  const runner = process.argv.includes('--session-rollback') ? source.createQueryRunner() : null;
  const access = new AccessService(
    {find: () => select('SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO')}, {}, {}, {},
    source.getRepository(frontEntities[0]), source.getRepository(frontEntities[1]),
    editing ? runner.manager.getRepository(frontEntities[2]) : { manager: { query: select } },
    roleFrontRepo,
    userFrontRepo,
    {}, {},
  );

  const config = {
    getOrThrow: (key) => {
      if (key !== 'JWT_SECRET') throw new Error(`Config no permitida: ${key}`);
      return env.JWT_SECRET;
    },
    get: () => undefined,
  };
  const audit = { log: async () => undefined };
  const dataSource = { query: async (sql,params) => {
    if (exportTests && (/^\s*WITH PageOrd AS/i.test(sql) ||
        /^\s*SELECT COUNT_BIG\(1\) AS total\s+FROM dbo.PV_CTR_ORDS o/i.test(sql))) return [];
    return select(sql,params);
  }};
  const service = new OrdenesTrabajoService(dataSource, audit, config, access);

  // Keep actual CRUD, role and branch checks. Replace only the final ORD lookup
  // so the HTTP route never queries commercial ORD rows or invokes SQL writes.
  service.validateOrdByRequiredFlow = async (_code, user, options, suc) => {
    if (options?.scopeFrontCode !== FRONT) {
      throw new Error('Ruta llegó con un módulo Front inesperado.');
    }
    await service.resolveSucScope(user, suc ?? null, options.scopeFrontCode);
    return { ok: true, dryRun: true };
  };

  const payloadFor = (u) => ({
    sub: Number(u.IDUSUARIO),
    idUsuario: Number(u.IDUSUARIO),
    username: String(u.USERNAME),
    roleId: Number(u.IDROL),
    nivel: Number(u.NIVEL ?? 0),
    suc: u.SUC ?? null,
    mustChangePassword: false,
    sid: 'codex-dev-simulated-session',
  });

  // Build candidate set from live DEV permission and branch assignment reads.
  // Require both positive and negative controls.
  let allowed = null;
  let denied = null;
  let inspected = 0;
  for (const user of users) {
    if (allowed && denied) break;
    inspected += 1;
    const principal = payloadFor(user);
    const [permissions, branch] = await Promise.all([
      access.getEffectiveCrudPermissions(principal, FRONT, BACKEND, true),
      access.getUserBranchScope(principal, FRONT),
    ]);
    if (!denied && !permissions.canRead) denied = { user, branch };
    if (allowed || !permissions.canRead || branch.accesoTotal || !branch.sucursales.length) continue;
    const assigned = new Set(branch.sucursales.map((value) => String(value).trim().toUpperCase()));
    const suc = realBranches.find((value) => assigned.has(value));
    const unassignedRealSuc = realBranches.find((value) => !assigned.has(value));
    if (!suc || !unassignedRealSuc) continue;
    try {
      // This calls real Taller CRUD/action checks and actual branch resolver;
      // its terminal ORD lookup is the explicitly simulated portion above.
      await service.validarAsignarOrd({ code: 'DRY-RUN-NO-ORD-LOOKUP', suc }, principal);
      allowed = { user, branch, suc, unassignedRealSuc };
    } catch (error) {
      const status = error?.getStatus?.() ?? error?.status ?? error?.statusCode;
      if (status !== 403) throw error;
    }
  }
  if (!allowed) {
    throw new Error('No se encontró usuario DEV con R efectivo, rol de asignación y sucursal asignada para DAT_JAO_ORD_ASIGNAR.');
  }

  // Select real DEV actors and scope for the operational panel independently
  // from the assignment submodule. The route stub below retains its actual
  // read permission and scope checks but does not call the panel stored proc.
  let panelAllowed = null;
  let panelDenied = null;
  let panelCandidatesInspected = 0;
  for (const user of users) {
    if (panelAllowed && panelDenied) break;
    panelCandidatesInspected += 1;
    const principal = payloadFor(user);
    const [permissions, branch] = await Promise.all([
      access.getEffectiveCrudPermissions(principal, 'DAT_JAO_ORD', BACKEND, true),
      access.getUserBranchScope(principal, 'DAT_JAO_ORD'),
    ]);
    if (!panelDenied && !permissions.canRead) panelDenied = { user, branch };
    if (panelAllowed || !permissions.canRead || branch.accesoTotal || !branch.sucursales.length) continue;
    const assigned = new Set(branch.sucursales.map((value) => String(value).trim().toUpperCase()));
    const suc = realBranches.find((value) => assigned.has(value));
    const unassignedRealSuc = realBranches.find((value) => !assigned.has(value));
    if (!suc || !unassignedRealSuc) continue;
    try {
      await service.assertOrdenesTrabajoRead(principal);
      await service.resolveSucScope(principal, suc, 'DAT_JAO_ORD');
      panelAllowed = { user, branch, suc, unassignedRealSuc };
    } catch (error) {
      const status = error?.getStatus?.() ?? error?.status ?? error?.statusCode;
      if (status !== 403) throw error;
    }
  }
  if (!panelAllowed) {
    throw new Error('No se encontró usuario DEV con R efectivo y sucursal permitida para DAT_JAO_ORD operativo.');
  }

  const quality = users.find((user) => Number(user.IDROL) === 15008);
  if (!denied || !panelDenied) throw new Error('Faltan controles negativos de lectura en DEV.');
  if (!quality) throw new Error('Sin actor de Calidad activo en DEV.');
  const stateFront = 'DAT_JAO_ORD_ESTADO';
  const stateActor = payloadFor(quality);
  const stateCrud = await access.getEffectiveCrudPermissions(stateActor, stateFront, BACKEND, true);
  if (!stateCrud.canRead || stateCrud.canCreate || stateCrud.canUpdate || stateCrud.canDelete) {
    throw new Error('Consulta Estado de Calidad debe tener solo lectura.');
  }
  const stateScope = await access.getUserBranchScope(stateActor, stateFront);
  const assigned = new Set(stateScope.sucursales.map(s => s.trim().toUpperCase()));
  const home = String(quality.SUC ?? '').trim().toUpperCase();
  if (!assigned.size && home && home !== '000') assigned.add(home);
  const inside = realBranches.find(s => assigned.has(s));
  const outside = realBranches.find(s => !assigned.has(s));
  if (stateScope.accesoTotal || !inside || !outside) throw new Error('Alcance de Calidad no permite probar ambas sucursales.');
  let stateDenied;
  for (const candidate of users) {
    const principal = payloadFor(candidate);
    const homeBranch = String(principal.suc ?? '').trim().toUpperCase();
    if (!realBranches.includes(homeBranch) || homeBranch === '000') continue;
    const crud = await access.getEffectiveCrudPermissions(principal, stateFront, BACKEND, true);
    if (crud.canRead) continue;
    const scope = await access.getUserBranchScope(principal, stateFront);
    if (scope.sucursales.length && !scope.sucursales.includes(homeBranch)) continue;
    await service.resolveSucScope(principal, homeBranch, stateFront);
    stateDenied = { candidate, homeBranch };
    break;
  }
  if (!stateDenied) throw new Error('Falta control con sucursal válida y sin lectura de Estado.');
  const realList = service.list.bind(service);
  service.list = async (query, user) => {
    if (query.panelMode === 'estado' && query.deferResults === true) return realList(query, user);
    if (query.panelMode !== 'operativo') throw new Error('Modo de ensayo inesperado.');
    await service.assertOrdenesTrabajoRead(user);
    const scope = await service.resolveSucScope(user, query?.suc ?? null, 'DAT_JAO_ORD');
    return {
      ok: true,
      dryRun: true, items: [], laboratorios: [],
      panelMode: 'operativo',
      allowedBranchCount: scope.allowedSucs.length,
      requestedBranch: scope.requestedSuc,
    };
  };

  const userRepository = {
    findOne: async ({ where }) => {
      const rows = await select(
        `SELECT IDUSUARIO, IDROL, USERNAME, SUC, ESTATUS, NIVEL,
                FORZAR_CAMBIO_PASS
         FROM dbo.USUARIO WHERE IDUSUARIO = @0`,
        [where.IDUSUARIO],
      );
      return rows[0] ?? null;
    },
  };
  const usersService = new UsersService(userRepository, dataSource);
  const [mods, , links, roles, individual] = frontEntities.map(e => source.getRepository(e));
  const me = new MeService(links, roles, null, null, mods, individual);
  const sales = new VentasService(dataSource, access);
  const salesActors = [];
  const psActors = [];
  if (process.argv.includes('--ps')) {
    for (const actor of users) {
      const principal = payloadFor(actor);
      const own = String(actor.SUC ?? '').trim().toUpperCase();
      if (!own || own === '000') continue;
      const perm = await access.getEffectiveCrudPermissions(principal, 'PV_CAJAS', 'factclientshp', true);
      if (!perm.canRead) continue;
      const scope = await access.getUserBranchScope(principal, 'PV_CAJAS');
      const psPerm = await access.getEffectiveCrudPermissions(principal, 'PV_CAJAS', 'pagos-servicios', true);
      require('node:assert/strict').deepEqual(psPerm, perm);
      if (scope.accesoTotal || scope.sucursales.length) continue;
      const other = realBranches.find(x => x !== own);
      if (!other) continue;
      psActors.push({ actor, own, other, canDelete: psPerm.canDelete });
      break;
    }
    if (!psActors.length) throw Error('Falta operador PS de sucursal propia');
  }
  if (process.argv.includes('--ventas')) {
    const managers = users.filter(u => Number(u.IDROL) === 13008)
      .map(u => String(u.USERNAME).trim().toLowerCase());
    for (const name of ['5001', 'freddymh06', ...managers]) {
      const actor = users.find(u => String(u.USERNAME).trim().toLowerCase() === name);
      if (!actor) throw new Error('Falta actor activo de Ventas.');
      const principal = payloadFor(actor);
      const perm = await access.getEffectiveCrudPermissions(principal, 'MOD_VENTAS', 'MOD_VENTAS', true);
      const edit = name === 'freddymh06';
      if (!perm.canRead || perm.canCreate !== edit || perm.canUpdate !== edit || (!edit && perm.canDelete))
        throw new Error('Permisos efectivos de Ventas distintos al perfil esperado.');
      const scope = await access.getUserBranchScope(principal, 'MOD_VENTAS');
      const manager = Number(actor.IDROL) === 13008;
      if (scope.accesoTotal || (!manager && !scope.sucursales.length)) throw new Error('Falta asignación explícita de Ventas.');
      const assigned = new Set(scope.sucursales.map(s => s.trim().toUpperCase()));
      if (!assigned.size && manager) assigned.add(String(actor.SUC ?? '').trim().toUpperCase());
      const eligible = realBranches.filter(s => !['DF10','OM01','DM01','001','DF03','0','DF011962025504418','DF02'].includes(s));
      const expected = eligible.filter(s => assigned.has(s));
      if (['DF04','DF14','DF24'].every(s => assigned.has(s))) expected.push('CORDOBA');
      const outside = eligible.find(s => !assigned.has(s));
      if (manager && (!expected.length || !outside)) continue;
      if (!expected.length) throw new Error('Sin sucursales operables en Ventas.');
      salesActors.push({actor, expected, edit, outside});
      if (manager) break;
    }
    if (salesActors.length !== 3) throw new Error('Falta encargado con alcance parcial en Ventas.');
  }
  if (editing) {
    for (const key of ['ADMIN_ROLE_IDS','ADMIN_ROLE_ID','ADMIN_NIVELES','ADMIN_NIVEL']) {
      if (env[key] !== undefined) process.env[key] = env[key];
    }
  }
  const admin = editing && users.find(u => isAdminIdentity(payloadFor(u)));
  if (editing && (!admin || isAdminIdentity(stateActor))) throw Error('Faltan perfiles distintos del editor.');
  const sessions = runner
    ? new SessionTimeoutService(runner.manager, audit)
    : { assertActiveSession: async () => undefined };
  const ids = new Map();
  const checkSessions = async () => {
    const params = [...ids.values()];
    const rows = await select(
      'SELECT COUNT(*) AS remaining FROM dbo.USUARIO_SESION WHERE IDSESION IN (' +
        params.map((_, i) => '@' + i).join(',') + ')', params);
    if (Number(rows[0].remaining) !== 0) throw new Error('Sesiones de ensayo presentes fuera de la transacción.');
  };
  const exportsSuite = await exportTests?.prepare({source,users,access,payloadFor,audit,select,realBranches});
  const moduleRef = await Test.createTestingModule({
    imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
    controllers: [...(exportsSuite?.controllers ?? []), PvCtrFolAsvrController, PagosServiciosController, OrdenesTrabajoController, VentasController, AccessController],
    providers: [
      ...(exportsSuite?.providers ?? []),
      { provide: PvCtrFolAsvrService, useFactory: ps => new PvCtrFolAsvrService({},dataSource,config,ps), inject: [PagosServiciosService] },
      { provide: PagosServiciosService, useValue: new PagosServiciosService(dataSource, audit, config, access) },
      { provide: MeService, useValue: me },
      { provide: VentasService, useValue: sales },
      { provide: VentasPdfService, useValue: new VentasPdfService(sales) },
      { provide: VentasExcelService, useValue: new VentasExcelService(sales) },
      JwtStrategy,
      { provide: AccessService, useValue: access },
      { provide: OrdenesTrabajoService, useValue: service },
      { provide: ConfigService, useValue: config },
      { provide: UsersService, useValue: usersService },
      { provide: SessionTimeoutService, useValue: sessions },
      // Audit persistence is not part of this check; keep it inert.
      { provide: AuditService, useValue: audit },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new (require('@nestjs/common').ValidationPipe)({
    whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true },
    forbidNonWhitelisted: true,
  }));
  await app.init();
  try {
    const server = app.getHttpServer();
    if (runner) {
      const tables = await select(`SELECT t.name,
        (SELECT COUNT(*) FROM sys.triggers tr WHERE tr.parent_id=t.object_id AND tr.is_disabled=0) triggers
        FROM sys.tables t WHERE t.object_id IN (OBJECT_ID('dbo.USUARIO_SESION'),OBJECT_ID('dbo.USUARIO_TOKEN'))`);
      if (tables.length !== 2 || tables.some(t => t.triggers)) throw new Error('Revisar tablas y triggers de sesión.');
      for (const u of [allowed.user, denied.user, panelAllowed.user, panelDenied.user, quality, stateDenied.candidate, ...(exportsSuite?.actors ?? []), ...psActors.map(x => x.actor), ...salesActors.map(x => x.actor)]) {
        ids.set(u.IDUSUARIO, require('node:crypto').randomUUID());
      }
      if (editing) ids.set(admin.IDUSUARIO, require('node:crypto').randomUUID());
      await checkSessions();
      await runner.connect();
      await runner.startTransaction();
      const [db] = await runner.query('SELECT DB_NAME() db, @@SERVERNAME servidor');
      if (db.db !== identity.db || db.servidor !== identity.server) throw new Error('Destino transaccional incorrecto.');
      for (const [id, sid] of ids) await sessions.createSession(sid, id, 1);
    }
    const tokenFor = (user) => jwt.sign({
      ...payloadFor(user), ...(runner ? { sid: ids.get(user.IDUSUARIO) } : {}),
    }, env.JWT_SECRET, { expiresIn: '2m' });
    const allowedToken = tokenFor(allowed.user);

    await request(server).post('/ordenes-trabajo/asignar/validar')
      .send({ code: 'DRY-RUN-NO-ORD-LOOKUP', suc: allowed.suc }).expect(401);
    await request(server).post('/ordenes-trabajo/asignar/validar')
      .set('Authorization', 'Bearer invalid-token')
      .send({ code: 'DRY-RUN-NO-ORD-LOOKUP', suc: allowed.suc }).expect(401);
    const authorized = await request(server).post('/ordenes-trabajo/asignar/validar')
      .set('Authorization', `Bearer ${allowedToken}`)
      .send({ code: 'DRY-RUN-NO-ORD-LOOKUP', suc: allowed.suc }).expect(201);
    if (authorized.body?.dryRun !== true) throw new Error('La validación HTTP no llegó al stub documentado.');
    await request(server).post('/ordenes-trabajo/asignar/validar')
      .set('Authorization', `Bearer ${allowedToken}`)
      .send({ code: 'DRY-RUN-NO-ORD-LOOKUP', suc: allowed.unassignedRealSuc }).expect(403);

    let deniedCrudStatus = null;
    if (denied) {
      deniedCrudStatus = (await request(server).post('/ordenes-trabajo/asignar/validar')
        .set('Authorization', `Bearer ${tokenFor(denied.user)}`)
        .send({ code: 'DRY-RUN-NO-ORD-LOOKUP', suc: denied.branch.sucursales[0] ?? 'DF01' }))
        .status;
      if (deniedCrudStatus !== 403) {
        throw new Error(`Usuario sin R efectivo obtuvo HTTP ${deniedCrudStatus}, esperado 403.`);
      }
    }

    const panelAllowedToken = tokenFor(panelAllowed.user);
    const panelOk = await request(server).get('/ordenes-trabajo')
      .query({ panelMode: 'operativo', suc: panelAllowed.suc })
      .set('Authorization', `Bearer ${panelAllowedToken}`).expect(200);
    if (panelOk.body?.dryRun !== true || panelOk.body?.panelMode !== 'operativo') {
      throw new Error('La ruta GET operativa no llegó al stub seguro documentado.');
    }
    await request(server).get('/ordenes-trabajo')
      .query({ panelMode: 'operativo', suc: panelAllowed.unassignedRealSuc })
      .set('Authorization', `Bearer ${panelAllowedToken}`).expect(403);

    let panelDeniedCrudStatus = null;
    if (panelDenied) {
      const deniedBranch = panelDenied.branch.sucursales.find((value) =>
        realBranches.includes(String(value).trim().toUpperCase()),
      ) ?? panelAllowed.suc;
      panelDeniedCrudStatus = (await request(server).get('/ordenes-trabajo')
        .query({ panelMode: 'operativo', suc: deniedBranch })
        .set('Authorization', `Bearer ${tokenFor(panelDenied.user)}`)).status;
      if (panelDeniedCrudStatus !== 403) {
        throw new Error(`Panel user without effective R got HTTP ${panelDeniedCrudStatus}; expected 403.`);
      }
    }

    const readState = (suc, actor = quality) => request(server).get('/ordenes-trabajo')
      .query({ panelMode: 'estado', deferResults: 'true', suc })
      .set('Authorization', 'Bearer ' + tokenFor(actor));
    const state = (await readState(inside).expect(200)).body;
    if (state.roleCode !== 'CONTROL_CALIDAD' || state.panelMode !== 'estado' ||
        JSON.stringify(state.allowedActions) !== '["VER_DETALLE"]' ||
        !state.allowedSucs.includes(inside) || state.allowedSucs.some(s => !assigned.has(s)) ||
        !state.flowStatusOptions.length || state.items.length !== 0) {
      throw new Error('Estado de Calidad no conserva lectura, flujos o sucursales.');
    }
    await readState(outside).expect(403);
    await readState(stateDenied.homeBranch, stateDenied.candidate).expect(403);
    const exportChecks = await exportsSuite?.verify({server,request,tokenFor,panelAllowed,panelDenied});
    const psChecks = [];
    for (const { actor, own, other, canDelete } of psActors) {
      const header = 'Bearer ' + tokenFor(actor);
      await request(server).get('/ps/sucursales').expect(401);
      const { body } = await request(server).get('/ps/sucursales').set('Authorization',header).expect(200);
      require('node:assert/strict').deepEqual(body, {
        accesoTotal:false, sucursales:[own], suc:own, opv:String(actor.USERNAME).trim()
      });
      await request(server).get('/ps/folios').query({suc:other}).set('Authorization',header).expect(403);
      const deleted = await request(server).delete('/ps/folios/PS-SIN-FOLIO/formas-pago/1').set('Authorization',header).expect(canDelete ? 404 : 403);
      if (canDelete) require('node:assert/strict').equal(deleted.body.message, 'Folio PS PS-SIN-FOLIO no existe');
      const print = () => request(server).get('/pvctrfolasvr/reimpresion').set('Authorization',header);
      await print().query({suc:other,search:'PS-SIN-FOLIO'}).expect(403);
      const sample = await print().query({fcnm:'2026-01-02',pageSize:1}).expect(200);
      if (sample.body.data.some(x => String(x.SUC).trim().toUpperCase() !== own)) throw Error('Fila ajena en reimpresion');
      psChecks.push({ reprint:200, reprintOutside:403, anonymous:401, own:200, outside:403, deleteForma:canDelete ? 404 : 403 });
    }
    const salesChecks = [];
    for (const { actor, expected, edit, outside } of salesActors) {
      const header = 'Bearer ' + tokenFor(actor);
      const response = await request(server).get('/ventas/sucursales').set('Authorization', header).expect(200);
      require('node:assert/strict').deepEqual(response.body.map(x => x.suc).sort(), expected.sort());
      if (outside) {
        await request(server).get('/ventas/resumen')
          .query({ desde: '2026-01-01', hasta: '2026-01-01', suc: outside })
          .set('Authorization', header).expect(403);
      }
      const exportsDenied = [];
      if (outside) {
        for (const format of ['excel','pdf']) {
          for (const tipo of ['general','clientes','productos','proyeccion']) {
            const projection = tipo === 'proyeccion';
            const url = '/ventas/' + (projection ? 'proyeccion/' : '') + 'export/' + format;
            const query = projection ? {suc:outside, anioObjetivo:2027}
              : {suc:outside, desde:'2026-01-01', hasta:'2026-01-01', tipo};
            await request(server).get(url).query(query).set('Authorization',header).expect(403);
            exportsDenied.push(tipo + '/' + format);
          }
        }
      }
      salesChecks.push({ exportsDenied, edit, branches: expected.length, catalog: 200, outside: outside ? 403 : null });
    }
    let editorChecks;
    if (runner) {
      if (editing) {
        editorChecks = await require('./crud-editor-http-rollback.cjs')({
          runner, request, server, adminToken:tokenFor(admin), otherToken:tokenFor(quality),
        });
      }
      await sessions.revokeSession(ids.get(quality.IDUSUARIO), quality.IDUSUARIO);
      const revoked = await readState(inside).expect(401);
      if (revoked.body.code !== 'SESSION_REVOKED') throw new Error('Revocación sin código esperado.');
      await runner.rollbackTransaction();
      await checkSessions();
      if (editing) editorChecks = await editorChecks(select);
    }
    const result = {
      editorChecks,
      exportChecks,
      psChecks,
      salesChecks,
      sessionRollback: runner ? { created: ids.size, revokedHttp: 401, remaining: 0 } : null,
      consultaEstado: { assigned: 200, outside: 403, validBranchWithoutRead: 403, actions: state.allowedActions,
        scopeSource: stateScope.sucursales.length ? 'USR_MOD_SUC' : 'USUARIO.SUC',
        flows: state.flowStatusOptions.length, branches: state.allowedSucs.length,
        realDeferredList: true },
      checkedAtUtc: new Date().toISOString(),
      database: identity.db,
      sqlServer: identity.server,
      dbHost: '172.16.100.40',
      dbPort: 1434,
      sqlMode: editing ? 'DEV sessions and editor changes rolled back' : runner ? 'DEV session transaction rolled back; business queries read-only' : 'SELECT-only',
      endpoint: 'POST /ordenes-trabajo/asignar/validar',
      module: { front: FRONT, backend: BACKEND },
      checks: {
        missingJwt: 401,
        invalidJwt: 401,
        userWithEffectiveReadAndRoleOnAssignedBranch: 201,
        sameUserOnUnassignedBranch: 403,
        userWithoutEffectiveRead: deniedCrudStatus,
      },
      selectedScope: {
        assignedBranchCount: allowed.branch.sucursales.length,
        usedBranch: allowed.suc,
        unassignedExistingBranch: allowed.unassignedRealSuc,
        branchCatalog: activeStatus
          ? `DAT_SUC; active status verified from ${activeStatus.column}=${activeStatus.values.join('|')}`
          : 'DAT_SUC; entity and live schema expose no active-status column, so catalog row existence is the only available current signal',
        globalAccess: false,
      },
      operationalPanel: {
        endpoint: 'GET /ordenes-trabajo?panelMode=operativo',
        front: 'DAT_JAO_ORD',
        backend: BACKEND,
        checks: {
          effectiveReadOnAssignedExistingBranch: 200,
          sameUserOnUnassignedExistingBranch: 403,
          userWithoutEffectiveRead: panelDeniedCrudStatus,
        },
        selectedScope: {
          assignedBranchCount: panelAllowed.branch.sucursales.length,
          usedBranch: panelAllowed.suc,
          unassignedExistingBranch: panelAllowed.unassignedRealSuc,
          branchCatalog: activeStatus
            ? `DAT_SUC; active status verified from ${activeStatus.column}=${activeStatus.values.join('|')}`
            : 'DAT_SUC; entity and live schema expose no active-status column, so catalog row existence is the only available current signal',
          globalAccess: false,
        },
        candidatesInspected: panelCandidatesInspected,
        serviceBehavior: 'real assertOrdenesTrabajoRead + real resolveSucScope; list result synthetic; sp_ordenes_trabajo_panel not called',
      },
      candidatesInspected: inspected,
      runtime: {
        nestHttp: 'in-process Supertest; no listening socket or external API server',
        jwtSignature: 'actual development JWT_SECRET used in memory; tokens not persisted or printed',
        userStatusLookup: 'real UsersService.findAuthById backed by guarded SELECT on IOEDESARROLLO',
        crudPermission: 'real AccessService and live DEV group/role tables',
        branchScope: 'real AccessService and live DEV USR_MOD_SUC rows',
        session: runner ? 'real SessionTimeoutService inside rolled-back DEV transaction' : 'simulated',
        audit: 'stubbed; no audit row written',
        ordLookup: 'stubbed after actual CRUD, role and branch guards; no commercial ORD queried',
        operationalPanel: 'only permission/scope gates run; list response synthetic; no panel stored procedure or commercial ORD query',
      },
      limitations: [
        'Validates authentication signature, active DEV user lookup, CRUD and branch authorization through actual HTTP controller/guard.',
        'Does not test password login or existing user sessions.',
        'Does not validate actual ORD existence or workflow business rules.',
        'Operational GET test checks route/JWT/CRUD/scope; it does not exercise panel filters or panel SQL.',
        'No UAT visual or production validation performed.',
      ],
    };

    const outDir = path.join(root, 'outputs', 'crud_taller_http_verify_dev');
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `verify_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
    process.stdout.write(`${JSON.stringify({ ...result, evidenceFile: path.relative(root, outPath) })}\n`);
  } finally {
    try {
      if (runner?.isTransactionActive) await runner.rollbackTransaction();
    } finally {
      await runner?.release();
      await app.close();
    }
  }
}

main()
  .catch((error) => {
    // Avoid printing error objects, connection configuration, user rows, JWTs or SQL parameters.
    process.stderr.write(`${String(error?.message ?? 'Fallo de validación').replace(/\s+/g, ' ').slice(0, 600)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (source.isInitialized) await source.destroy();
  });
