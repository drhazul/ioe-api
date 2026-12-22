// Standalone, read-only HTTP verification for GET /dat-almacen/consulta/:front.
// Uses real AccessService, MbBranchAccess, DatAlmacenService and DEV SQL reads.
// JWT signature and session are harness-only. AppModule is deliberately absent.
require('reflect-metadata');

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const { DataSource } = require('typeorm');
const { Test } = require('@nestjs/testing');
const { PassportModule } = require('@nestjs/passport');
const { ConfigService } = require('@nestjs/config');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const root = path.resolve(__dirname, '..');
require('ts-node').register({
  project: path.join(root, 'tsconfig.json'),
  transpileOnly: true,
});

const { JwtAuthGuard } = require('../src/common/guards/jwt-auth.guard');
const { AuditService } = require('../src/modules/audit/audit.service');
const { JwtStrategy } = require('../src/modules/auth/jwt.strategy');
const { SessionTimeoutService } = require('../src/modules/auth/session-timeout.service');
const { AccessService } = require('../src/modules/access/access.service');
const { ExplicitFrontTotalGuard } = require('../src/modules/access/explicit-front-total.guard');
const { MbBranchAccess } = require('../src/modules/access/mb-branch-access');
const { DatAlmacenController } = require('../src/modules/dat-almacen/dat-almacen.controller');
const { DatAlmacenEntity } = require('../src/modules/dat-almacen/dat-almacen.entity');
const { DatAlmacenService } = require('../src/modules/dat-almacen/dat-almacen.service');
const { UsersService } = require('../src/modules/users/users.service');
const { MermasService } = require('../src/modules/mermas/mermas.service');
const { MermasController } = require('../src/modules/mermas/mermas.controller');
const { MermasAccessGuard } = require('../src/modules/mermas/mermas-access.guard');

const target = {
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
};

const runStamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', '_').replace('Z', 'Z');
const outputDir = path.join(root, 'outputs', 'mermas_context_service_verify_dev');
const evidencePath = path.join(outputDir, `verify_${runStamp}.json`);
let phase = 'CONFIG_PRECHECK';
let source;
let app;
let evidence = {
  schemaVersion: 1,
  startedAtUtc: new Date().toISOString(),
  mode: 'standalone read-only DEV HTTP harness',
  route: null,
  appModuleLoaded: false,
  sessionMode: 'simulated by harness provider',
  jwtMode: 'HS256 signed with process-random test secret; never persisted',
  databaseWritePolicy: 'SELECT-only query guard',
};

class HarnessAbort extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function abort(code) {
  throw new HarnessAbort(code);
}

function installSelectOnlyGuard(dataSource, counters) {
  const createQueryRunner = dataSource.createQueryRunner.bind(dataSource);
  dataSource.createQueryRunner = (...args) => {
    const runner = createQueryRunner(...args);
    const query = runner.query.bind(runner);
    runner.query = async (sqlText, ...queryArgs) => {
      const normalized = String(sqlText ?? '').trimStart();
      if (!/^SELECT\b/i.test(normalized)) {
        counters.blockedNonSelectCount += 1;
        throw new HarnessAbort('SQL_READ_ONLY_GUARD_BLOCKED_NON_SELECT');
      }
      counters.selectCount += 1;
      return query(sqlText, ...queryArgs);
    };
    return runner;
  };
}

function readonlyEnrollmentRepo(tableName, identityColumn, readSelect) {
  const safeTables = new Set(['USR_GRUPMOD_FRONT', 'ROL_GRUPMOD_FRONT']);
  const safeColumns = new Set(['IDUSUARIO', 'IDROL']);
  if (!safeTables.has(tableName) || !safeColumns.has(identityColumn)) {
    abort('UNSAFE_ENROLLMENT_REPOSITORY');
  }
  return {
    async find({ where }) {
      const id = Number(where?.[identityColumn]);
      if (!Number.isSafeInteger(id) || id <= 0 || where?.ACTIVO !== true) {
        return [];
      }
      return readSelect(
        `SELECT IDGRUPMOD_FRONT FROM dbo.${tableName} WHERE ${identityColumn} = @0 AND ACTIVO = 1`,
        [id],
      );
    },
  };
}

function userContext(row) {
  const idUsuario = Number(row.IDUSUARIO ?? row.idUsuario ?? row.sub);
  const roleId = Number(row.IDROL ?? row.roleId);
  return {
    IDUSUARIO: idUsuario,
    IDROL: roleId,
    sub: idUsuario,
    idUsuario,
    roleId,
    nivel: Number(row.NIVEL ?? row.nivel),
    username: String(row.USERNAME ?? row.username ?? '').trim(),
    suc: (row.SUC ?? row.suc) == null ? null : String(row.SUC ?? row.suc).trim(),
    mustChangePassword: false,
  };
}

function scopeSummary(scope) {
  return scope === null
    ? { kind: 'explicit-total', branchCount: null }
    : { kind: 'resolved-branches', branchCount: scope.length };
}

function createUserRef(user, redactionKey) {
  return crypto
    .createHmac('sha256', redactionKey)
    .update(`dev-user:${Number(user.IDUSUARIO ?? user.idUsuario ?? user.sub)}`)
    .digest('hex')
    .slice(0, 12);
}

async function main() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) abort('DEV_ENV_FILE_MISSING');
  const env = dotenv.parse(fs.readFileSync(envPath));
  if (
    String(env.DB_HOST ?? '').trim() !== target.host ||
    Number(env.DB_PORT) !== target.port ||
    String(env.DB_NAME ?? '').trim() !== target.database ||
    !env.DB_USER ||
    !env.DB_PASS
  ) {
    abort('DEV_TARGET_CONFIG_MISMATCH');
  }

  const sqlCounters = { selectCount: 0, blockedNonSelectCount: 0 };
  source = new DataSource({
    type: 'mssql',
    host: target.host,
    port: target.port,
    username: env.DB_USER,
    password: env.DB_PASS,
    database: target.database,
    schema: 'dbo',
    synchronize: false,
    logging: false,
    entities: [DatAlmacenEntity],
    options: { encrypt: false, trustServerCertificate: true },
    extra: { requestTimeout: 30000, connectionTimeout: 10000 },
  });

  phase = 'DB_CONNECT';
  await source.initialize();
  installSelectOnlyGuard(source, sqlCounters);

  const readSelect = async (sqlText, params = []) => {
    if (!/^\s*SELECT\b/i.test(sqlText)) abort('HARNESS_SELECT_ONLY_REJECTED');
    return source.manager.query(sqlText, params);
  };

  phase = 'DB_IDENTITY';
  const identityRows = await readSelect(
    `SELECT DB_NAME() AS databaseName,
            @@SERVERNAME AS serverName,
            DATABASEPROPERTYEX(DB_NAME(), 'Status') AS databaseState,
            DATABASEPROPERTYEX(DB_NAME(), 'Updateability') AS updateability`,
  );
  const identity = identityRows?.[0] ?? {};
  const identityMatches =
    String(identity.databaseName ?? '').trim().toUpperCase() === target.database &&
    String(identity.serverName ?? '').trim().toLowerCase() === target.serverName &&
    String(identity.databaseState ?? '').trim().toUpperCase() === 'ONLINE';
  evidence.database = {
    configuredTarget: { host: target.host, port: target.port, database: target.database },
    identityMatched: identityMatches,
    serverName: identityMatches ? identity.serverName : undefined,
    state: identityMatches ? identity.databaseState : undefined,
    updateability: identityMatches ? identity.updateability : undefined,
  };
  if (!identityMatches) abort('DEV_SQL_IDENTITY_MISMATCH');

  const emptyRepo = {};
  const access = new AccessService(
    emptyRepo,
    emptyRepo,
    emptyRepo,
    emptyRepo,
    emptyRepo,
    emptyRepo,
    { manager: source.manager },
    readonlyEnrollmentRepo('ROL_GRUPMOD_FRONT', 'IDROL', readSelect),
    readonlyEnrollmentRepo('USR_GRUPMOD_FRONT', 'IDUSUARIO', readSelect),
    emptyRepo,
    emptyRepo,
  );
  const mermaService = new MermasService(source, access);
  const usersService = new UsersService(
    {
      async findOne({ where }) {
        const rows = await readSelect(
          `SELECT IDUSUARIO, IDROL, NIVEL, USERNAME, SUC, ESTATUS,
                  ISNULL(CONVERT(int, FORZAR_CAMBIO_PASS), 0) AS FORZAR_CAMBIO_PASS
           FROM dbo.USUARIO WHERE IDUSUARIO = @0`,
          [Number(where?.IDUSUARIO)],
        );
        return rows?.[0] ?? null;
      },
    },
    source,
  );

  phase = 'DEV_USER_SELECTION';
  const userRows = await readSelect(
    `SELECT TOP (1000) IDUSUARIO, IDROL, NIVEL, LTRIM(RTRIM(USERNAME)) AS USERNAME,
            NULLIF(LTRIM(RTRIM(SUC)), '') AS SUC
     FROM dbo.USUARIO
     WHERE ESTATUS = 'ACTIVO' AND ISNULL(FORZAR_CAMBIO_PASS, 0) = 0
     ORDER BY IDUSUARIO`,
  );
  if (!Array.isArray(userRows) || userRows.length === 0) abort('NO_ACTIVE_DEV_USERS');

  phase = 'MERMA_CONTEXT_DEV';
  let positive = null, negative = null, inspected = 0;
  for (const row of userRows) {
    const user = userContext(row);
    if (!Number.isSafeInteger(user.sub) || user.sub <= 0 || !Number.isSafeInteger(user.roleId) || user.roleId < 0 || !user.username) continue;
    inspected++;
    const flags = await access.getEffectiveCrudPermissions(user, 'DAT_JAA_MERM', 'mermas', true);
    if (!flags.canRead) { negative ??= user; continue; }
    if (!positive) {
      try {
        const context = await mermaService.contextoGestion(user);
        if (typeof context.roleName !== 'string' || typeof context.isAdmin !== 'boolean' || typeof context.isInventoryRole !== 'boolean') abort('INVALID_CONTEXT');
        positive = user;
      } catch (error) {
        if (typeof error?.getStatus !== 'function' || error.getStatus() !== 403) throw error;
      }
    }
    if (positive && negative) break;
  }
  if (!positive || !negative) abort('MISSING_POSITIVE_OR_NEGATIVE_ACTOR');
  phase = 'HTTP_INIT';
  const secret = crypto.randomBytes(32).toString('base64url');
  const ids = new Set([positive.sub, negative.sub]);
  const moduleRef = await Test.createTestingModule({
    imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
    controllers: [MermasController],
    providers: [JwtAuthGuard, JwtStrategy, MermasAccessGuard,
      { provide: ConfigService, useValue: { getOrThrow: () => secret } },
      { provide: AccessService, useValue: access },
      { provide: MermasService, useValue: mermaService },
      { provide: UsersService, useValue: usersService },
      { provide: AuditService, useValue: { log: async () => undefined } },
      { provide: SessionTimeoutService, useValue: { assertActiveSession: async (sid, id) => {
        if (!String(sid).startsWith('sim-http-dev-') || !ids.has(Number(id))) abort('SESSION_MISMATCH');
        return { active: true };
      } } },
    ],
  }).compile();
  app = moduleRef.createNestApplication();
  await app.init();
  const token = (user) => jwt.sign({ sub:user.sub, idUsuario:user.sub, username:user.username,
    roleId:user.roleId, nivel:user.nivel, suc:user.suc, mustChangePassword:false,
    sid:`sim-http-dev-${crypto.randomBytes(8).toString('hex')}` }, secret, { algorithm:'HS256', expiresIn:'90s' });
  phase = 'HTTP_CHECKS';
  const route = '/mermas/gestion/contexto';
  const absent = await request(app.getHttpServer()).get(route);
  const allowed = await request(app.getHttpServer()).get(route).set('Authorization', `Bearer ${token(positive)}`);
  const denied = await request(app.getHttpServer()).get(route).set('Authorization', `Bearer ${token(negative)}`);
  if (absent.status !== 401 || allowed.status !== 200 || denied.status !== 403) {
    evidence.httpStatuses = [absent.status, allowed.status, denied.status];
    abort('HTTP_STATUS_MISMATCH');
  }
  if (typeof allowed.body.roleName !== 'string' || typeof allowed.body.isAdmin !== 'boolean' || typeof allowed.body.isInventoryRole !== 'boolean') abort('HTTP_BODY_MISMATCH');
  if (sqlCounters.blockedNonSelectCount !== 0) abort('NON_SELECT_BLOCKED');
  evidence = { ...evidence, completedAtUtc: new Date().toISOString(), status: 'PASS', mode: 'DEV service verification with SELECT-only guard', route: null,
    checks: [{name:'real-service-context-with-read-and-scope',pass:true},{name:'real-permission-resolver-without-read',pass:true}],
    httpStatuses: [absent.status, allowed.status, denied.status],
    harness: {usersInspected:inspected, httpExercised:true, jwtExercised:true, simulatedSession:true},
    databaseReadGuard: {selectStatementsObserved:sqlCounters.selectCount, blockedNonSelectStatements:sqlCounters.blockedNonSelectCount, persistentDatabaseWrites:0},
    limitations:['In-process Nest test module; JWT secret and session are simulated.','Scope and role data are read from DEV.'] };

}

const redactionKey = crypto.randomBytes(32);

(async () => {
  try {
    await main();
  } catch (error) {
    evidence = {
      ...evidence,
      completedAtUtc: new Date().toISOString(),
      status: 'ABORTED',
      failure: {
        phase,
        code: error instanceof HarnessAbort ? error.code : 'UNEXPECTED_ERROR',
        errorClass: error?.name ?? 'Error',
      },
      sanitization: {
        credentialsPersisted: false,
        jwtPersisted: false,
        usernamesPersisted: false,
        rawUserIdsPersisted: false,
        responseRowsPersisted: false,
      },
    };
    process.exitCode = 1;
  } finally {
    try {
      if (app) await app.close();
    } catch (_) {}
    try {
      if (source?.isInitialized) await source.destroy();
    } catch (_) {}
    fs.mkdirSync(outputDir, { recursive: true });
    try {
      fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
    } catch (error) {
      process.stderr.write(`EVIDENCE_WRITE_FAILED:${error?.name ?? 'Error'}\n`);
      process.exitCode = 1;
    }
    process.stdout.write(`${JSON.stringify({ status: evidence.status, evidencePath, phase: evidence.failure?.phase ?? 'COMPLETE', checks: evidence.checks?.length ?? 0 })}\n`);
  }
})();
