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

const target = {
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
};

const runStamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', '_').replace('Z', 'Z');
const outputDir = path.join(root, 'outputs', 'dat_almacen_http_verify_dev');
const evidencePath = path.join(outputDir, `verify_${runStamp}.json`);
let phase = 'CONFIG_PRECHECK';
let source;
let app;
let evidence = {
  schemaVersion: 1,
  startedAtUtc: new Date().toISOString(),
  mode: 'standalone read-only DEV HTTP harness',
  route: 'GET /dat-almacen/consulta/:front',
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

  phase = 'DAT_ALMACEN_SCHEMA';
  const schemaRows = await readSelect(
    `SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, ORDINAL_POSITION
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'DAT_ALMACEN'
     ORDER BY ORDINAL_POSITION`,
  );
  if (!Array.isArray(schemaRows) || schemaRows.length === 0) {
    abort('DAT_ALMACEN_SCHEMA_NOT_FOUND');
  }
  evidence.datAlmacenSchema = {
    table: 'dbo.DAT_ALMACEN',
    columns: schemaRows.map((row) => ({
      name: String(row.COLUMN_NAME),
      type: String(row.DATA_TYPE),
      nullable: String(row.IS_NULLABLE).toUpperCase() === 'YES',
    })),
    hasSucursalColumn: schemaRows.some((row) =>
      ['SUC', 'SUCURSAL', 'IDSUC'].includes(String(row.COLUMN_NAME).toUpperCase()),
    ),
  };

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
  const mbBranchAccess = new MbBranchAccess(access, source);
  const datAlmacenService = new DatAlmacenService(
    source.getRepository(DatAlmacenEntity),
  );
  let datAlmacenServiceCalls = 0;
  const realFindAll = datAlmacenService.findAll.bind(datAlmacenService);
  datAlmacenService.findAll = async (...args) => {
    datAlmacenServiceCalls += 1;
    return realFindAll(...args);
  };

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

  const fronts = [
    { key: 'mb51', front: 'DAT_JAA_MB51', backend: 'datmb51' },
    { key: 'mb52', front: 'DAT_JAA_MB52', backend: 'datmb52' },
  ];
  const positives = {};
  const deniedCandidates = [];
  let usersInspected = 0;

  for (const row of userRows) {
    const user = userContext(row);
    if (
      !Number.isSafeInteger(user.sub) || user.sub <= 0 ||
      !Number.isSafeInteger(user.roleId) || user.roleId < 0 ||
      !user.username
    ) continue;
    usersInspected += 1;

    for (const spec of fronts) {
      const flags = await access.getEffectiveCrudPermissions(
        user,
        spec.front,
        spec.backend,
        true,
      );
      if (!flags.canRead) {
        deniedCandidates.push({ user, front: spec });
        continue;
      }
      if (positives[spec.key]) continue;
      try {
        const scope = await mbBranchAccess.resolve(user, spec.backend);
        positives[spec.key] = { user, scope: scopeSummary(scope) };
      } catch (error) {
        if (typeof error?.getStatus === 'function' && error.getStatus() === 403) continue;
        throw error;
      }
    }

    const positiveIds = new Set(
      Object.values(positives).map((item) => Number(item.user.IDUSUARIO)),
    );
    const distinctDenied = deniedCandidates.find(
      (item) => !positiveIds.has(Number(item.user.IDUSUARIO)),
    );
    if (positives.mb51 && positives.mb52 && distinctDenied) break;
  }

  if (!positives.mb51 || !positives.mb52) abort('NO_USABLE_READ_PERMISSION_FOR_BOTH_FRONTS');
  const positiveIds = new Set(
    Object.values(positives).map((item) => Number(item.user.IDUSUARIO)),
  );
  const denied = deniedCandidates.find(
    (item) => !positiveIds.has(Number(item.user.IDUSUARIO)),
  ) ?? deniedCandidates[0];
  if (!denied) abort('NO_REAL_DEV_USER_WITHOUT_READ_PERMISSION');

  const sessionCalls = [];
  const selectedUserIds = new Set([
    Number(positives.mb51.user.IDUSUARIO),
    Number(positives.mb52.user.IDUSUARIO),
    Number(denied.user.IDUSUARIO),
  ]);
  const simulatedSession = {
    async assertActiveSession(sessionId, userId) {
      if (!String(sessionId).startsWith('sim-http-dev-') || !selectedUserIds.has(Number(userId))) {
        abort('SIMULATED_SESSION_SUBJECT_MISMATCH');
      }
      sessionCalls.push(true);
      return { active: true, simulated: true };
    },
  };

  const testSecret = crypto.randomBytes(32).toString('base64url');
  phase = 'HTTP_HARNESS_INIT';
  const testModule = await Test.createTestingModule({
    imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
    controllers: [DatAlmacenController],
    providers: [
      JwtAuthGuard,
      JwtStrategy,
      ExplicitFrontTotalGuard,
      { provide: ConfigService, useValue: { getOrThrow: () => testSecret } },
      { provide: AccessService, useValue: access },
      { provide: UsersService, useValue: usersService },
      { provide: AuditService, useValue: { log: async () => undefined } },
      { provide: SessionTimeoutService, useValue: simulatedSession },
      { provide: DatAlmacenService, useValue: datAlmacenService },
      { provide: MbBranchAccess, useValue: mbBranchAccess },
    ],
  }).compile();
  app = testModule.createNestApplication();
  await app.init();

  const makeToken = (user) => {
    const context = userContext(user);
    return jwt.sign(
      {
        sub: context.sub,
        idUsuario: context.idUsuario,
        username: context.username,
        roleId: context.roleId,
        nivel: context.nivel,
        suc: context.suc,
        mustChangePassword: false,
        sid: `sim-http-dev-${crypto.randomBytes(8).toString('hex')}`,
      },
      testSecret,
      { algorithm: 'HS256', expiresIn: '90s' },
    );
  };

  const httpChecks = [];
  phase = 'HTTP_NO_TOKEN';
  const unauthenticated = await request(app.getHttpServer())
    .get('/dat-almacen/consulta/DAT_JAA_MB51');
  if (unauthenticated.status !== 401) abort('HTTP_NO_TOKEN_EXPECTED_401');
  httpChecks.push({ name: 'missing-token', status: unauthenticated.status });

  for (const spec of fronts) {
    phase = `HTTP_${spec.key.toUpperCase()}_POSITIVE`;
    const actor = positives[spec.key];
    const beforeCalls = datAlmacenServiceCalls;
    const response = await request(app.getHttpServer())
      .get(`/dat-almacen/consulta/${spec.front}`)
      .set('Authorization', `Bearer ${makeToken(actor.user)}`);
    const afterCalls = datAlmacenServiceCalls;
    if (response.status !== 200) {
      evidence.lastHttpStatus = response.status;
      const message = response.body?.message;
      if (typeof message === 'string') evidence.lastHttpMessage = message.slice(0, 120);
      abort(`HTTP_${spec.key.toUpperCase()}_EXPECTED_200_${response.status}`);
    }
    if (!Array.isArray(response.body) || response.body.length === 0) {
      abort(`HTTP_${spec.key.toUpperCase()}_EMPTY_OR_INVALID_CATALOG`);
    }
    const hasAlmacen = response.body.every(
      (item) => item && typeof item.ALMACEN === 'string',
    );
    const orderedByAlmacen = response.body.every((item, index, rows) =>
      index === 0 ||
      String(rows[index - 1].ALMACEN).trim().toUpperCase() <=
        String(item.ALMACEN).trim().toUpperCase(),
    );
    if (!hasAlmacen || !orderedByAlmacen || afterCalls - beforeCalls !== 1) {
      abort(`HTTP_${spec.key.toUpperCase()}_SERVICE_READ_SHAPE_MISMATCH`);
    }
    httpChecks.push({
      name: `positive-${spec.key}`,
      front: spec.front,
      status: response.status,
      userRef: createUserRef(actor.user, redactionKey),
      activeDevUserVerifiedBySql: true,
      effectiveRead: true,
      scope: actor.scope,
      serviceReadCalls: afterCalls - beforeCalls,
      returnedRows: response.body.length,
      responseSha256: crypto.createHash('sha256').update(JSON.stringify(response.body)).digest('hex'),
      orderedByAlmacen,
    });
  }

  phase = 'HTTP_NEGATIVE_NO_READ';
  const deniedFront = denied.front;
  const beforeDeniedCalls = datAlmacenServiceCalls;
  const deniedResponse = await request(app.getHttpServer())
    .get(`/dat-almacen/consulta/${deniedFront.front}`)
    .set('Authorization', `Bearer ${makeToken(denied.user)}`);
  const afterDeniedCalls = datAlmacenServiceCalls;
  if (deniedResponse.status !== 403) abort('HTTP_NO_READ_EXPECTED_403');
  if (afterDeniedCalls !== beforeDeniedCalls) abort('DENIED_REQUEST_REACHED_READ_SERVICE');
  httpChecks.push({
    name: 'negative-no-read',
    front: deniedFront.front,
    status: deniedResponse.status,
    userRef: createUserRef(denied.user, redactionKey),
    activeDevUserVerifiedBySql: true,
    effectiveRead: false,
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
      accessService: 'real AccessService implementation; DB-backed SELECT reads',
      branchAccess: 'real MbBranchAccess implementation',
      catalogService: 'real DatAlmacenService + TypeORM repository on DEV',
      candidateUsersInspected: usersInspected,
      sessionsValidated: sessionCalls.length,
      selectedPositiveSubjectsSame:
        Number(positives.mb51.user.IDUSUARIO) === Number(positives.mb52.user.IDUSUARIO),
      negativeSubjectDistinctFromPositive:
        !positiveIds.has(Number(denied.user.IDUSUARIO)),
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
      'Only GET /dat-almacen/consulta/:front was exercised; no Flutter/UAT or production request.',
      'The catalog is global because DAT_ALMACEN has no SUC column; route validates per-Front read and UMS scope before returning it.',
    ],
  };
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
