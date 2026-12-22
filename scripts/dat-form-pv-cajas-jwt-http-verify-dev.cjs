// Standalone read-only HTTP verification for GET /dat-form/consulta/PV_CAJAS.
// Uses a test-only JWT, real JwtStrategy/JwtAuthGuard, real AccessService,
// real DatFormService and a SELECT-only SQL guard. AppModule is not loaded.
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
const { DatFormController } = require('../src/modules/dat-form/dat-form.controller');
const { DatFormService } = require('../src/modules/dat-form/dat-form.service');
const { UsersService } = require('../src/modules/users/users.service');

const target = {
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
};

const runStamp = new Date()
  .toISOString()
  .replace(/[-:.]/g, '')
  .replace('T', '_');
const outputDir = path.join(root, 'outputs', 'dat_form_pv_cajas_http_verify_dev');
const evidencePath = path.join(outputDir, `verify_${runStamp}.json`);
const redactionKey = crypto.randomBytes(32);
let phase = 'CONFIG_PRECHECK';
let source;
let app;
let evidence = {
  schemaVersion: 1,
  startedAtUtc: new Date().toISOString(),
  mode: 'standalone read-only DEV HTTP harness',
  route: 'GET /dat-form/consulta/PV_CAJAS',
  appModuleLoaded: false,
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
        abort('SQL_READ_ONLY_GUARD_BLOCKED_NON_SELECT');
      }
      counters.selectCount += 1;
      return query(sqlText, ...queryArgs);
    };
    return runner;
  };
}

function readOnlyEnrollmentRepo(tableName, identityColumn, readSelect) {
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

function userRef(user) {
  return crypto
    .createHmac('sha256', redactionKey)
    .update(`dev-user:${Number(user.IDUSUARIO ?? user.sub)}`)
    .digest('hex')
    .slice(0, 12);
}

function writeEvidence() {
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, {
    flag: 'wx',
  });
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
    entities: [],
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
  const identity = (
    await readSelect(
      `SELECT DB_NAME() AS databaseName,
              @@SERVERNAME AS serverName,
              DATABASEPROPERTYEX(DB_NAME(), 'Status') AS databaseState,
              DATABASEPROPERTYEX(DB_NAME(), 'Updateability') AS updateability`,
    )
  )?.[0] ?? {};
  const identityMatches =
    String(identity.databaseName ?? '').trim().toUpperCase() === target.database &&
    String(identity.serverName ?? '').trim().toLowerCase() === target.serverName &&
    String(identity.databaseState ?? '').trim().toUpperCase() === 'ONLINE';
  evidence.database = {
    configuredTarget: {
      host: target.host,
      port: target.port,
      database: target.database,
    },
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
    readOnlyEnrollmentRepo('ROL_GRUPMOD_FRONT', 'IDROL', readSelect),
    readOnlyEnrollmentRepo('USR_GRUPMOD_FRONT', 'IDUSUARIO', readSelect),
    emptyRepo,
    emptyRepo,
  );

  phase = 'DEV_USER_SELECTION';
  const users = await readSelect(
    `SELECT TOP (1000) IDUSUARIO, IDROL, NIVEL,
            LTRIM(RTRIM(USERNAME)) AS USERNAME,
            NULLIF(LTRIM(RTRIM(SUC)), '') AS SUC
     FROM dbo.USUARIO
     WHERE ESTATUS = 'ACTIVO'
       AND ISNULL(FORZAR_CAMBIO_PASS, 0) = 0
       AND IDROL IS NOT NULL
     ORDER BY IDUSUARIO`,
  );
  if (!Array.isArray(users) || users.length === 0) abort('NO_ACTIVE_DEV_USERS');

  let positive;
  let negative;
  let usersInspected = 0;
  for (const row of users) {
    const user = userContext(row);
    if (
      !Number.isSafeInteger(user.sub) || user.sub <= 0 ||
      !Number.isSafeInteger(user.roleId) || user.roleId < 0 ||
      !user.username
    ) continue;
    usersInspected += 1;
    const permissions = await access.getEffectiveCrudPermissions(
      user,
      'PV_CAJAS',
      'pagos-servicios',
      true,
    );
    if (permissions.canRead && !positive) positive = { user, permissions };
    if (!permissions.canRead && !negative) negative = { user, permissions };
    if (positive && negative && Number(positive.user.sub) !== Number(negative.user.sub)) {
      break;
    }
  }
  if (!positive) abort('NO_ACTIVE_DEV_USER_WITH_EFFECTIVE_READ');
  if (!negative) abort('NO_ACTIVE_DEV_USER_WITHOUT_EFFECTIVE_READ');
  if (Number(positive.user.sub) === Number(negative.user.sub)) {
    abort('READ_AND_NO_READ_SUBJECTS_NOT_DISTINCT');
  }

  const selectedIds = new Set([Number(positive.user.sub), Number(negative.user.sub)]);
  const sessionCalls = [];
  const simulatedSession = {
    async assertActiveSession(sessionId, userId) {
      if (
        !String(sessionId).startsWith('sim-http-dev-') ||
        !selectedIds.has(Number(userId))
      ) abort('SIMULATED_SESSION_SUBJECT_MISMATCH');
      sessionCalls.push(Number(userId));
      return { active: true, simulated: true };
    },
  };

  const usersService = new UsersService(
    {
      async findOne({ where }) {
        const rows = await readSelect(
          `SELECT IDUSUARIO, IDROL, NIVEL,
                  LTRIM(RTRIM(USERNAME)) AS USERNAME,
                  NULLIF(LTRIM(RTRIM(SUC)), '') AS SUC,
                  ESTATUS,
                  ISNULL(CONVERT(int, FORZAR_CAMBIO_PASS), 0) AS FORZAR_CAMBIO_PASS
           FROM dbo.USUARIO
           WHERE IDUSUARIO = @0`,
          [Number(where?.IDUSUARIO)],
        );
        return rows?.[0] ?? null;
      },
    },
    source,
  );
  const datFormService = new DatFormService(source);
  const serviceCalls = { findAll: 0, writeMethodsBlocked: 0 };
  const realFindAll = datFormService.findAll.bind(datFormService);
  datFormService.findAll = async (...args) => {
    serviceCalls.findAll += 1;
    return realFindAll(...args);
  };
  for (const method of ['create', 'update', 'updateEstado', 'remove']) {
    datFormService[method] = async () => {
      serviceCalls.writeMethodsBlocked += 1;
      abort('UNEXPECTED_DAT_FORM_WRITE_METHOD');
    };
  }

  const testSecret = crypto.randomBytes(32).toString('base64url');
  const testModule = await Test.createTestingModule({
    imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
    controllers: [DatFormController],
    providers: [
      JwtAuthGuard,
      JwtStrategy,
      { provide: ConfigService, useValue: { getOrThrow: () => testSecret } },
      { provide: UsersService, useValue: usersService },
      { provide: AuditService, useValue: { log: async () => undefined } },
      { provide: SessionTimeoutService, useValue: simulatedSession },
      { provide: AccessService, useValue: access },
      { provide: DatFormService, useValue: datFormService },
    ],
  }).compile();
  app = testModule.createNestApplication();
  await app.init();

  const makeToken = (user) => jwt.sign(
    {
      sub: user.sub,
      idUsuario: user.idUsuario,
      username: user.username,
      roleId: user.roleId,
      nivel: user.nivel,
      suc: user.suc,
      mustChangePassword: false,
      sid: `sim-http-dev-${crypto.randomBytes(8).toString('hex')}`,
    },
    testSecret,
    { algorithm: 'HS256', expiresIn: '90s' },
  );

  const httpChecks = [];
  phase = 'HTTP_NO_TOKEN';
  const noToken = await request(app.getHttpServer())
    .get('/dat-form/consulta/PV_CAJAS');
  if (noToken.status !== 401) abort(`HTTP_NO_TOKEN_EXPECTED_401_GOT_${noToken.status}`);
  httpChecks.push({ name: 'missing-token', status: noToken.status });

  phase = 'HTTP_NEGATIVE_NO_READ';
  const callsBeforeDenied = serviceCalls.findAll;
  const deniedResponse = await request(app.getHttpServer())
    .get('/dat-form/consulta/PV_CAJAS')
    .set('Authorization', `Bearer ${makeToken(negative.user)}`);
  if (deniedResponse.status !== 403) {
    abort(`HTTP_NO_READ_EXPECTED_403_GOT_${deniedResponse.status}`);
  }
  if (serviceCalls.findAll !== callsBeforeDenied) abort('DENIED_REQUEST_REACHED_READ_SERVICE');
  httpChecks.push({
    name: 'active-dev-user-without-effective-read',
    status: deniedResponse.status,
    userRef: userRef(negative.user),
    activeDevUserVerifiedBySql: true,
    effectiveRead: false,
    serviceReadCalls: 0,
    responseBodyPersisted: false,
  });

  phase = 'HTTP_POSITIVE_WITH_READ';
  const callsBeforeAllowed = serviceCalls.findAll;
  const allowedResponse = await request(app.getHttpServer())
    .get('/dat-form/consulta/PV_CAJAS')
    .set('Authorization', `Bearer ${makeToken(positive.user)}`);
  if (allowedResponse.status !== 200) {
    abort(`HTTP_WITH_READ_EXPECTED_200_GOT_${allowedResponse.status}`);
  }
  if (!Array.isArray(allowedResponse.body)) abort('HTTP_WITH_READ_RESPONSE_NOT_ARRAY');
  if (serviceCalls.findAll !== callsBeforeAllowed + 1) {
    abort('HTTP_WITH_READ_SERVICE_CALL_COUNT_MISMATCH');
  }
  httpChecks.push({
    name: 'active-dev-user-with-effective-read',
    status: allowedResponse.status,
    userRef: userRef(positive.user),
    activeDevUserVerifiedBySql: true,
    effectiveRead: true,
    permissions: {
      canRead: positive.permissions.canRead,
      canCreate: positive.permissions.canCreate,
      canUpdate: positive.permissions.canUpdate,
      canDelete: positive.permissions.canDelete,
    },
    serviceReadCalls: serviceCalls.findAll - callsBeforeAllowed,
    returnedRows: allowedResponse.body.length,
    responseSha256: crypto
      .createHash('sha256')
      .update(JSON.stringify(allowedResponse.body))
      .digest('hex'),
    responseRowsPersisted: false,
  });

  phase = 'HTTP_UNMAPPED_FRONT';
  const callsBeforeUnknown = serviceCalls.findAll;
  const unknownResponse = await request(app.getHttpServer())
    .get('/dat-form/consulta/DAT_JAA_CAT')
    .set('Authorization', `Bearer ${makeToken(positive.user)}`);
  if (unknownResponse.status !== 403) abort('HTTP_UNMAPPED_FRONT_EXPECTED_403');
  if (serviceCalls.findAll !== callsBeforeUnknown) abort('UNMAPPED_FRONT_REACHED_READ_SERVICE');
  httpChecks.push({
    name: 'unmapped-front',
    status: unknownResponse.status,
    serviceReadCalls: 0,
    responseBodyPersisted: false,
  });

  if (sessionCalls.length !== 3) abort('SIMULATED_SESSION_CHECK_COUNT_MISMATCH');
  if (sqlCounters.blockedNonSelectCount !== 0) abort('NON_SELECT_SQL_WAS_BLOCKED');
  evidence = {
    ...evidence,
    completedAtUtc: new Date().toISOString(),
    status: 'PASS',
    database: evidence.database,
    harness: {
      appModuleLoaded: false,
      httpMode: 'Nest TestingModule + Supertest, in-process; no app listen call',
      authStrategy: 'real JwtStrategy + real JwtAuthGuard',
      sessionMode: 'simulated assertActiveSession provider',
      accessService: 'real AccessService implementation; live DEV SELECT reads',
      catalogService: 'real DatFormService.findAll on DEV DataSource',
      userCandidatesInspected: usersInspected,
      sessionsValidated: sessionCalls.length,
      selectedSubjectsDistinct:
        Number(positive.user.sub) !== Number(negative.user.sub),
    },
    checks: httpChecks,
    databaseReadGuard: {
      allowedStatementKind: 'SELECT',
      selectStatementsObserved: sqlCounters.selectCount,
      blockedNonSelectStatements: sqlCounters.blockedNonSelectCount,
      persistentDatabaseWrites: 0,
    },
    sanitization: {
      credentialsPersisted: false,
      jwtPersisted: false,
      usernamesPersisted: false,
      rawUserIdsPersisted: false,
      responseRowsPersisted: false,
      userReferences: 'per-run HMAC labels only',
    },
    limitations: [
      'Session timeout was simulated; no real session row or session policy was exercised.',
      'Only the isolated GET route was exercised; no AppModule, live API process, Flutter/UAT or production request.',
      'Only this harness connection was guarded against non-SELECT SQL; database account grants were not changed or audited.',
    ],
  };
}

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
      },
    };
    process.exitCode = 1;
  } finally {
    if (app) await app.close().catch(() => undefined);
    if (source?.isInitialized) await source.destroy().catch(() => undefined);
    try {
      writeEvidence();
      process.stdout.write(`${JSON.stringify({ status: evidence.status, evidencePath })}\n`);
    } catch {
      process.stderr.write('EVIDENCE_WRITE_FAILED\n');
      process.exitCode = 1;
    }
  }
})();
