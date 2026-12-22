/* Guarded DEV-only restoration of the legacy MOD_VENTAS D flag. */
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const target = {
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
};
const front = { id: 22012, code: 'MOD_VENTAS' };
const backend = { id: 2006, code: 'MOD_VENTAS' };
const targetGroup = 13010;
const roleId = 15011;
const legacyGroupId = 3003;
const outputRoot = path.join(root, 'outputs', 'mod_ventas_d_restore_dev');

const supportedActions = [
  '--preflight',
  '--apply',
  '--recover-postflight',
  '--verify',
  '--rollback',
  '--recover-rollback-postflight',
  '--transaction-rollback-probe',
];

const identityQuery = `
SELECT @@SERVERNAME AS serverName, DB_NAME() AS databaseName,
       d.state_desc AS state, d.is_read_only AS isReadOnly
FROM sys.databases d WHERE d.name = DB_NAME();`;

function writeJson(runDir, name, value) {
  const file = path.join(runDir, name);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  return file;
}

function readJson(runDir, name) {
  return JSON.parse(fs.readFileSync(path.join(runDir, name), 'utf8'));
}

function normalizedFlags(row) {
  return row
    ? `${Number(row.canRead)}${Number(row.canCreate)}${Number(row.canUpdate)}${Number(row.canDelete)}${Number(row.active)}`
    : null;
}

function comparablePermission(row) {
  return row
    ? {
        groupId: Number(row.groupId),
        frontId: Number(row.frontId),
        backendId: Number(row.backendId),
        canRead: Boolean(Number(row.canRead)),
        canCreate: Boolean(Number(row.canCreate)),
        canUpdate: Boolean(Number(row.canUpdate)),
        canDelete: Boolean(Number(row.canDelete)),
        active: Boolean(Number(row.active)),
        stamp: row.stamp,
      }
    : null;
}

function assertFcnrScaleZero(schema) {
  if (schema?.fcnrType !== 'datetime2' || Number(schema?.fcnrScale) !== 0) {
    throw new Error('GRUPMOD_FRONT_PERM.FCNR debe ser datetime2(0); se cancela.');
  }
}

function snapshotForCompare(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  const { inspectedAt: _inspectedAt, ...comparable } = snapshot;
  return comparable;
}

function assertSnapshotEqual(actual, expected, message) {
  if (!snapshotsEqual(actual, expected)) {
    throw new Error(message);
  }
}

function snapshotsEqual(actual, expected) {
  return isDeepStrictEqual(snapshotForCompare(actual), snapshotForCompare(expected));
}

function expectedAppliedSnapshot(before, stamp) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stamp ?? '')) {
    throw new Error('Apply intent contiene sello inválido.');
  }
  const expected = structuredClone(before);
  const targetPermission = expected.permissions?.find((row) => Number(row.groupId) === targetGroup);
  if (!targetPermission || normalizedFlags(targetPermission) !== '11101') {
    throw new Error('Preflight no conserva permiso inicial esperado.');
  }
  targetPermission.canDelete = true;
  targetPermission.stamp = stamp;
  return expected;
}

function assertAppliedSnapshot(actual, before, stamp, message) {
  assertSnapshotEqual(actual, expectedAppliedSnapshot(before, stamp), message);
}

function assertRollbackSnapshot(actual, before, message) {
  assertSnapshotEqual(actual, before, message);
}

function expectedTransactionProbeSnapshot(before, stamp) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stamp ?? '')) {
    throw new Error('Transaction probe contiene sello inválido.');
  }
  const expected = structuredClone(before);
  const targetPermission = expected.permissions?.find((row) => Number(row.groupId) === targetGroup);
  if (!targetPermission || ![0, 1].includes(Number(targetPermission.canDelete))) {
    throw new Error('Transaction probe no encontró permiso D vigente para grupo 13010.');
  }
  targetPermission.canDelete = Number(targetPermission.canDelete) === 0;
  targetPermission.stamp = stamp;
  return expected;
}

function assertTransactionProbeSnapshot(actual, before, stamp, message) {
  assertSnapshotEqual(actual, expectedTransactionProbeSnapshot(before, stamp), message);
}

function rollbackRecoveryState(snapshot, before, appliedStamp) {
  if (snapshotsEqual(snapshot, before)) return 'rolled-back';
  if (snapshotsEqual(snapshot, expectedAppliedSnapshot(before, appliedStamp))) return 'still-applied';
  throw new Error('Recuperación rollback rechazada: snapshot completo difiere de apply y preflight.');
}

function assertRollbackIntent(intent, applied, before) {
  if (
    !intent ||
    intent.appliedStamp !== applied?.stamp ||
    intent.restoreStamp !== applied?.beforeStamp ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(intent.appliedStamp ?? '') ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(intent.restoreStamp ?? '')
  ) {
    throw new Error('Rollback intent no coincide con apply/preflight.');
  }
  assertSnapshotEqual(intent.beforeSnapshot, before, 'Rollback intent no coincide con preflight.');
}

function assertApplyIntent(intent, before) {
  const targetPermission = before.permissions?.find((row) => Number(row.groupId) === targetGroup);
  if (
    !intent ||
    !targetPermission ||
    intent.beforeStamp !== targetPermission.stamp ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(intent.stamp ?? '')
  ) {
    throw new Error('Apply intent no coincide con preflight.');
  }
}

function normalizeSavedPreflight(snapshot, liveSnapshot) {
  const normalized = structuredClone(snapshot);
  if (normalized?.schema?.fcnrScale === undefined) {
    const savedStamps = normalized?.permissions?.map((row) => row.stamp) ?? [];
    const noFractionalStamps = savedStamps.every((stamp) => typeof stamp === 'string' && !/\.\d+$/.test(stamp));
    if (
      normalized?.schema?.fcnrType !== 'datetime2' ||
      liveSnapshot?.schema?.fcnrType !== 'datetime2' ||
      Number(liveSnapshot?.schema?.fcnrScale) !== 0 ||
      !noFractionalStamps
    ) {
      throw new Error('Preflight legado no prueba escala FCNR 0; no se puede continuar con seguridad.');
    }
    normalized.schema.fcnrScale = 0;
  }
  assertPreflightSnapshot(normalized);
  return normalized;
}

async function inspect(request) {
  const identity = (await request.query(identityQuery)).recordset[0];
  if (
    identity.serverName !== target.serverName ||
    identity.databaseName !== target.database ||
    identity.state !== 'ONLINE' ||
    identity.isReadOnly
  ) {
    throw new Error('Conexión no coincide con identidad exacta DEV; se cancela.');
  }

  const frontRows = (
    await request.query(`
      SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active
      FROM dbo.MOD_FRONT WHERE CODIGO = N'MOD_VENTAS';`)
  ).recordset;
  const backendRows = (
    await request.query(`
      SELECT IDMODULO AS id, CODIGO AS code, ACTIVO AS active
      FROM dbo.MODULO WHERE CODIGO = N'MOD_VENTAS';`)
  ).recordset;
  const groupRows = (
    await request.query(`
      SELECT IDGRUPMOD_FRONT AS id, NOMBRE AS name, ACTIVO AS active
      FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN (13008, 13010)
      ORDER BY IDGRUPMOD_FRONT;`)
  ).recordset;
  const links = (
    await request.query(`
      SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId
      FROM dbo.GRUPMOD_FRONT_MOD
      WHERE IDMOD_FRONT = 22012 AND IDGRUPMOD_FRONT IN (13008, 13010)
      ORDER BY IDGRUPMOD_FRONT;`)
  ).recordset;
  const permissions = (
    await request.query(`
      SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId,
             IDMODULO AS backendId, CAN_READ AS canRead,
             CAN_CREATE AS canCreate, CAN_UPDATE AS canUpdate,
             CAN_DELETE AS canDelete, ACTIVO AS active,
             CONVERT(varchar(33), FCNR, 126) AS stamp
      FROM dbo.GRUPMOD_FRONT_PERM
      WHERE IDMOD_FRONT = 22012 AND IDMODULO = 2006
        AND IDGRUPMOD_FRONT IN (13008, 13010)
      ORDER BY IDGRUPMOD_FRONT;`)
  ).recordset;
  const audience = (
    await request.query(`
      WITH activeUsers AS (
        SELECT IDUSUARIO, IDROL FROM dbo.USUARIO WHERE ESTATUS = N'ACTIVO'
      ), effectiveGroups AS (
        SELECT u.IDUSUARIO, u.IDROL, a.IDGRUPMOD_FRONT AS groupId
        FROM activeUsers u
        JOIN dbo.USR_GRUPMOD_FRONT a
          ON a.IDUSUARIO = u.IDUSUARIO AND a.ACTIVO = 1
        UNION
        SELECT u.IDUSUARIO, u.IDROL, r.IDGRUPMOD_FRONT
        FROM activeUsers u
        JOIN dbo.ROL_GRUPMOD_FRONT r
          ON r.IDROL = u.IDROL AND r.ACTIVO = 1
        WHERE NOT EXISTS (
          SELECT 1 FROM dbo.USR_GRUPMOD_FRONT a
          WHERE a.IDUSUARIO = u.IDUSUARIO AND a.ACTIVO = 1
        )
      )
      SELECT g.IDGRUPMOD_FRONT AS groupId,
             COUNT(DISTINCT e.IDUSUARIO) AS users,
             COUNT(DISTINCT CASE WHEN e.IDROL = 15011 THEN e.IDUSUARIO END) AS role15011Users,
             COUNT(DISTINCT CASE WHEN e.IDROL <> 15011 THEN e.IDUSUARIO END) AS otherRoleUsers
      FROM dbo.GRUPMOD_FRONT g
      LEFT JOIN effectiveGroups e ON e.groupId = g.IDGRUPMOD_FRONT
      WHERE g.IDGRUPMOD_FRONT IN (13008, 13010)
      GROUP BY g.IDGRUPMOD_FRONT ORDER BY g.IDGRUPMOD_FRONT;`)
  ).recordset;
  const legacy = (
    await request.query(`
      SELECT p.IDROL AS roleId, p.IDGRUP_MODULO AS legacyGroupId,
             gm.IDMODULO AS backendId, m.CODIGO AS backendCode,
             p.CAN_READ AS canRead, p.CAN_CREATE AS canCreate,
             p.CAN_UPDATE AS canUpdate, p.CAN_DELETE AS canDelete,
             p.ACTIVO AS active
      FROM dbo.ROL_GRUP_MODULO_PERM p
      JOIN dbo.GRUPMOD_MODULO gm ON gm.IDGRUP_MODULO = p.IDGRUP_MODULO
      JOIN dbo.MODULO m ON m.IDMODULO = gm.IDMODULO
      WHERE p.IDROL = 15011 AND p.IDGRUP_MODULO = 3003
        AND gm.IDMODULO = 2006 AND m.CODIGO = N'MOD_VENTAS';`)
  ).recordset;
  const ums = (
    await request.query(`
      SELECT COUNT_BIG(*) AS totalRows,
             SUM(CASE WHEN ACTIVO = 1 THEN CONVERT(bigint, 1) ELSE 0 END) AS activeRows,
             COUNT(DISTINCT USUARIO) AS users,
             COUNT(DISTINCT SUC) AS branches
      FROM dbo.USR_MOD_SUC WHERE MODULO = N'MOD_VENTAS';`)
  ).recordset[0];
  const schema = (
    await request.query(`
      SELECT c.name AS columnName, t.name AS typeName, c.scale AS scale
      FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
      WHERE c.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM');`)
  ).recordset;
  const uniqueKeys = (
    await request.query(`
      SELECT i.name AS indexName, ic.key_ordinal AS keyOrdinal,
             c.name AS columnName
      FROM sys.indexes i
      JOIN sys.index_columns ic
        ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      JOIN sys.columns c
        ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      WHERE i.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
        AND i.is_unique = 1 AND ic.is_included_column = 0
      ORDER BY i.name, ic.key_ordinal;`)
  ).recordset;
  const triggers = (
    await request.query(`
      SELECT name FROM sys.triggers
      WHERE parent_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM') AND is_disabled = 0;`)
  ).recordset;

  const keyMap = new Map();
  for (const row of uniqueKeys) {
    const columns = keyMap.get(row.indexName) ?? [];
    columns[Number(row.keyOrdinal) - 1] = row.columnName;
    keyMap.set(row.indexName, columns);
  }
  const hasExpectedKey = [...keyMap.values()].some(
    (columns) =>
      JSON.stringify(columns) ===
      JSON.stringify(['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO']),
  );
  const columnTypes = new Map(schema.map((row) => [row.columnName, row.typeName]));
  const columnScales = new Map(schema.map((row) => [row.columnName, Number(row.scale)]));
  const fcnrType = columnTypes.get('FCNR');
  const fcnrScale = columnScales.get('FCNR');

  if (
    frontRows.length !== 1 ||
    Number(frontRows[0].id) !== front.id ||
    Number(frontRows[0].active) !== 1 ||
    backendRows.length !== 1 ||
    Number(backendRows[0].id) !== backend.id ||
    Number(backendRows[0].active) !== 1 ||
    groupRows.length !== 2 ||
    groupRows.some((row) => Number(row.active) !== 1) ||
    JSON.stringify(links.map((row) => [Number(row.groupId), Number(row.frontId)])) !==
      JSON.stringify([[13008, 22012], [13010, 22012]]) ||
    permissions.length !== 2 ||
    permissions.some((row) => Number(row.active) !== 1) ||
    normalizedFlags(permissions.find((row) => Number(row.groupId) === 13008)) !== '10001' ||
    !['11101', '11111'].includes(
      normalizedFlags(permissions.find((row) => Number(row.groupId) === 13010)),
    ) ||
    legacy.length !== 1 ||
    normalizedFlags(legacy[0]) !== '11111' ||
    Number(legacy[0].roleId) !== roleId ||
    Number(legacy[0].backendId) !== backend.id ||
    Number(audience.find((row) => Number(row.groupId) === targetGroup)?.users) !== 1 ||
    Number(audience.find((row) => Number(row.groupId) === targetGroup)?.role15011Users) !== 1 ||
    Number(audience.find((row) => Number(row.groupId) === targetGroup)?.otherRoleUsers) !== 0 ||
    Number(ums.activeRows) !== 22 ||
    !hasExpectedKey ||
    fcnrType !== 'datetime2' ||
    fcnrScale !== 0 ||
    triggers.length !== 0
  ) {
    throw new Error('Preflight MOD_VENTAS/rol/audiencia/esquema cambió; FCNR debe ser datetime2(0); se cancela.');
  }

  return {
    identity,
    inspectedAt: new Date().toISOString(),
    front: frontRows[0],
    backend: backendRows[0],
    groups: groupRows,
    links,
    permissions,
    legacy,
    audience,
    ums: {
      totalRows: Number(ums.totalRows),
      activeRows: Number(ums.activeRows),
      users: Number(ums.users),
      branches: Number(ums.branches),
    },
    schema: { hasExpectedKey, fcnrType, fcnrScale, triggers },
  };
}

function assertPreflightSnapshot(snapshot) {
  assertFcnrScaleZero(snapshot?.schema);
  if (
    snapshot?.identity?.serverName !== target.serverName ||
    snapshot?.identity?.databaseName !== target.database ||
    snapshot?.identity?.state !== 'ONLINE' ||
    snapshot?.identity?.isReadOnly
  ) {
    throw new Error('Preflight no confirma identidad exacta DEV.');
  }
  const row = snapshot.permissions.find((item) => Number(item.groupId) === targetGroup);
  if (
    !row ||
    normalizedFlags(row) !== '11101' ||
    Number(snapshot.legacy?.[0]?.canDelete) !== 1 ||
    Number(snapshot.legacy?.[0]?.active) !== 1 ||
    Number(snapshot.audience?.find((item) => Number(item.groupId) === targetGroup)?.users) !== 1
  ) {
    throw new Error('Preflight no confirma el D legacy único de grupo 13010.');
  }
}

async function main() {
  const action = process.argv[2];
  const runId = process.argv[3];
  if (!supportedActions.includes(action)) {
    throw new Error(
      'Uso: node sql/2026-12-20_mod_ventas_legacy_delete_preserve_dev.cjs --preflight|--apply|--recover-postflight|--verify|--rollback|--recover-rollback-postflight|--transaction-rollback-probe <runId>',
    );
  }
  if (!runId || !/^[0-9]{8}T[0-9]{6}Z$/.test(runId)) {
    throw new Error('runId requerido con formato UTC YYYYMMDDTHHmmssZ.');
  }

  const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
  if (
    env.DB_HOST?.trim() !== target.host ||
    Number(env.DB_PORT) !== target.port ||
    env.DB_NAME?.trim() !== target.database ||
    !env.DB_USER ||
    !env.DB_PASS
  ) {
    throw new Error('DB target mismatch; no se abrió conexión.');
  }

  const runDir = path.join(outputRoot, runId);
  if (!runDir.startsWith(`${outputRoot}${path.sep}`)) {
    throw new Error('Output path escaped guarded folder.');
  }
  if (action === '--preflight') fs.mkdirSync(runDir, { recursive: true });
  else if (action === '--transaction-rollback-probe') {
    if (fs.existsSync(runDir)) throw new Error('runId ya existe; probe transaccional requiere carpeta nueva.');
    fs.mkdirSync(runDir, { recursive: false });
  } else if (!fs.existsSync(runDir)) throw new Error('No existe preflight para runId.');

  const sql = require('mssql');
  const pool = new sql.ConnectionPool({
    server: target.host,
    port: target.port,
    database: target.database,
    user: env.DB_USER,
    password: env.DB_PASS,
    connectionTimeout: 10000,
    requestTimeout: 120000,
    options: { encrypt: false, trustServerCertificate: true },
  });

  try {
    await pool.connect();
    if (action === '--preflight') {
      const snapshot = await inspect(pool.request());
      assertPreflightSnapshot(snapshot);
      const file = writeJson(runDir, 'preflight.json', snapshot);
      process.stdout.write(
        JSON.stringify({ action, identity: snapshot.identity, front: snapshot.front, backend: snapshot.backend, permissions: snapshot.permissions, audience: snapshot.audience, ums: snapshot.ums, schema: snapshot.schema, evidence: file }),
      );
      return;
    }

    if (action === '--transaction-rollback-probe') {
      const before = await inspect(pool.request());
      const permission = before.permissions.find((row) => Number(row.groupId) === targetGroup);
      let probeClock = Date.now();
      let probeStamp = new Date(probeClock).toISOString().slice(0, 19);
      while (probeStamp === permission.stamp) {
        probeClock += 1000;
        probeStamp = new Date(probeClock).toISOString().slice(0, 19);
      }
      const intent = {
        intendedAt: new Date().toISOString(),
        probeStamp,
        beforeDelete: Number(permission.canDelete),
        beforeStamp: permission.stamp,
        before,
      };
      writeJson(runDir, 'transaction-rollback-intent.json', intent);

      const tx = new sql.Transaction(pool);
      let transactionOpen = false;
      let during;
      try {
        await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        transactionOpen = true;

        const txIdentity = (await new sql.Request(tx).query(identityQuery)).recordset[0];
        if (
          txIdentity.serverName !== target.serverName ||
          txIdentity.databaseName !== target.database ||
          txIdentity.state !== 'ONLINE' ||
          txIdentity.isReadOnly
        ) {
          throw new Error('Identidad transaccional no coincide con DEV; se cancela probe.');
        }

        const lockRequest = new sql.Request(tx);
        const lockedPermission = (
          await lockRequest.query(`
            SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId,
                   IDMODULO AS backendId, CAN_READ AS canRead,
                   CAN_CREATE AS canCreate, CAN_UPDATE AS canUpdate,
                   CAN_DELETE AS canDelete, ACTIVO AS active,
                   CONVERT(varchar(33), FCNR, 126) AS stamp
            FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
            WHERE IDGRUPMOD_FRONT = 13010 AND IDMOD_FRONT = 22012 AND IDMODULO = 2006;`)
        ).recordset[0];
        assertSnapshotEqual(
          comparablePermission(lockedPermission),
          comparablePermission(permission),
          'Grant objetivo cambió desde preflight; probe sin DML.',
        );

        const request = new sql.Request(tx);
        request.input('probeStamp', sql.VarChar(19), probeStamp);
        request.input('beforeStamp', sql.VarChar(33), permission.stamp);
        request.input('beforeDelete', sql.Bit, Boolean(Number(permission.canDelete)));
        await request.query(`
          UPDATE dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
          SET CAN_DELETE = CASE WHEN CAN_DELETE = 1 THEN 0 ELSE 1 END,
              FCNR = CONVERT(datetime2(0), @probeStamp, 126)
          WHERE IDGRUPMOD_FRONT = 13010 AND IDMOD_FRONT = 22012 AND IDMODULO = 2006
            AND CAN_READ = 1 AND CAN_CREATE = 1 AND CAN_UPDATE = 1
            AND CAN_DELETE = @beforeDelete AND ACTIVO = 1
            AND CONVERT(varchar(33), FCNR, 126) = @beforeStamp;
          IF @@ROWCOUNT <> 1
            THROW 51022, 'Transaction probe rechazado: grant cambió desde preflight.', 1;`);

        const duringPermission = (
          await new sql.Request(tx).query(`
            SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId,
                   IDMODULO AS backendId, CAN_READ AS canRead,
                   CAN_CREATE AS canCreate, CAN_UPDATE AS canUpdate,
                   CAN_DELETE AS canDelete, ACTIVO AS active,
                   CONVERT(varchar(33), FCNR, 126) AS stamp
            FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
            WHERE IDGRUPMOD_FRONT = 13010 AND IDMOD_FRONT = 22012 AND IDMODULO = 2006;`)
        ).recordset[0];
        const expectedDuringPermission = expectedTransactionProbeSnapshot(before, probeStamp)
          .permissions.find((row) => Number(row.groupId) === targetGroup);
        assertSnapshotEqual(
          comparablePermission(duringPermission),
          comparablePermission(expectedDuringPermission),
          'Transaction probe no cambió exclusivamente D/FCNR en la fila objetivo.',
        );
        during = { identity: txIdentity, permission: duringPermission };
        writeJson(runDir, 'transaction-rollback-during.json', during);

        await tx.rollback();
        transactionOpen = false;
      } catch (error) {
        if (transactionOpen) {
          try {
            await tx.rollback();
            transactionOpen = false;
          } catch (rollbackError) {
            throw new Error(`${error.message}; transaction rollback falló: ${rollbackError.message}`);
          }
        }
        throw error;
      }

      if (transactionOpen) throw new Error('Transaction probe terminó sin rollback confirmado.');
      const after = await inspect(pool.request());
      assertRollbackSnapshot(after, before, 'Postflight probe difiere del snapshot inicial; revisar estado DEV.');
      const result = {
        rolledBackAt: new Date().toISOString(),
        identity: after.identity,
        beforeDelete: Number(permission.canDelete),
        duringDelete: Number(during.permission.canDelete),
        afterDelete: Number(after.permissions.find((row) => Number(row.groupId) === targetGroup).canDelete),
        snapshotMatchesBefore: snapshotsEqual(after, before),
        before,
        during,
        after,
      };
      const evidence = writeJson(runDir, 'transaction-rollback-probe.json', result);
      process.stdout.write(JSON.stringify({
        action,
        identity: after.identity,
        groupId: targetGroup,
        beforeDelete: result.beforeDelete,
        duringDelete: result.duringDelete,
        afterDelete: result.afterDelete,
        snapshotMatchesBefore: result.snapshotMatchesBefore,
        committed: false,
        evidence,
      }));
      return;
    }

    const savedBefore = readJson(runDir, 'preflight.json');
    if (action === '--apply') {
      assertPreflightSnapshot(savedBefore);
      const before = savedBefore;
      const current = await inspect(pool.request());
      assertSnapshotEqual(current, before, 'Estado completo cambió desde preflight; no se escribió.');

      const stamp = new Date().toISOString().slice(0, 19);
      const intent = {
        intendedAt: new Date().toISOString(),
        stamp,
        beforeStamp: before.permissions.find((row) => Number(row.groupId) === targetGroup).stamp,
      };
      assertApplyIntent(intent, before);
      writeJson(runDir, 'apply-intent.json', intent);

      const tx = new sql.Transaction(pool);
      await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
      try {
        const request = new sql.Request(tx);
        request.input('stamp', sql.VarChar(19), stamp);
        request.input('beforeStamp', sql.VarChar(33), intent.beforeStamp);
        await request.query(`
          UPDATE dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
          SET CAN_DELETE = 1, FCNR = CONVERT(datetime2(0), @stamp, 126)
          WHERE IDGRUPMOD_FRONT = 13010 AND IDMOD_FRONT = 22012 AND IDMODULO = 2006
            AND CAN_READ = 1 AND CAN_CREATE = 1 AND CAN_UPDATE = 1
            AND CAN_DELETE = 0 AND ACTIVO = 1
            AND CONVERT(varchar(33), FCNR, 126) = @beforeStamp;
          IF @@ROWCOUNT <> 1
            THROW 51020, 'MOD_VENTAS grant objetivo ya no coincide con preflight.', 1;`);
        await tx.commit();
      } catch (error) {
        await tx.rollback();
        throw error;
      }

      const after = await inspect(pool.request());
      assertAppliedSnapshot(after, before, stamp, 'Apply ejecutó; estado completo difiere. Conservar apply-intent para recuperación.');
      const result = { stamp, beforeStamp: intent.beforeStamp, after };
      writeJson(runDir, 'apply.json', result);
      process.stdout.write(JSON.stringify({ action, stamp, target: after.permissions.find((row) => Number(row.groupId) === targetGroup), snapshotUnchangedExceptGrant: true }));
      return;
    }

    if (action === '--recover-postflight') {
      if (fs.existsSync(path.join(runDir, 'apply.json'))) {
        throw new Error('apply.json ya existe; recuperación de apply no procede.');
      }
      const snapshot = await inspect(pool.request());
      const before = normalizeSavedPreflight(savedBefore, snapshot);
      const intent = readJson(runDir, 'apply-intent.json');
      assertApplyIntent(intent, before);
      assertAppliedSnapshot(snapshot, before, intent.stamp, 'Recuperación apply rechazada: estado completo no coincide con apply-intent/preflight.');
      const result = {
        stamp: intent.stamp,
        beforeStamp: intent.beforeStamp,
        recoveredPostflightAt: new Date().toISOString(),
        recoveryReason: 'La transacción confirmó; se validó snapshot completo contra apply-intent/preflight.',
        after: snapshot,
      };
      writeJson(runDir, 'apply.json', result);
      process.stdout.write(JSON.stringify({ action, stamp: intent.stamp, target: snapshot.permissions.find((row) => Number(row.groupId) === targetGroup), snapshotUnchangedExceptGrant: true }));
      return;
    }

    const firstSnapshot = await inspect(pool.request());
    const before = normalizeSavedPreflight(savedBefore, firstSnapshot);
    const applied = readJson(runDir, 'apply.json');
    assertApplyIntent(applied, before);

    if (action === '--verify') {
      assertAppliedSnapshot(firstSnapshot, before, applied.stamp, 'Verify falló: estado completo difiere del apply/preflight.');
      writeJson(runDir, 'verify.json', { verifiedAt: new Date().toISOString(), snapshot: firstSnapshot });
      process.stdout.write(JSON.stringify({ action, stamp: applied.stamp, target: firstSnapshot.permissions.find((row) => Number(row.groupId) === targetGroup), snapshotUnchangedExceptGrant: true }));
      return;
    }

    if (action === '--recover-rollback-postflight') {
      if (fs.existsSync(path.join(runDir, 'rollback.json'))) {
        throw new Error('rollback.json ya existe; recuperación de rollback no procede.');
      }
      const intent = readJson(runDir, 'rollback-intent.json');
      assertRollbackIntent(intent, applied, before);
      const recoveryState = rollbackRecoveryState(firstSnapshot, before, applied.stamp);
      if (recoveryState === 'still-applied') {
        throw new Error('Rollback aún no aparece en DB; no se escribió evidencia. Reintente --rollback con mismo runId.');
      }
      writeJson(runDir, 'rollback.json', {
        rolledBackAt: new Date().toISOString(),
        recoveryReason: 'Se encontró rollback-intent y DB coincide exactamente con preflight; no se ejecutó DML.',
        restored: firstSnapshot.permissions.find((row) => Number(row.groupId) === targetGroup),
        after: firstSnapshot,
      });
      process.stdout.write(JSON.stringify({ action, target: firstSnapshot.permissions.find((row) => Number(row.groupId) === targetGroup), recoveredWithoutDml: true }));
      return;
    }

    const rollbackIntentPath = path.join(runDir, 'rollback-intent.json');
    if (!snapshotsEqual(firstSnapshot, expectedAppliedSnapshot(before, applied.stamp))) {
      if (fs.existsSync(rollbackIntentPath) && snapshotsEqual(firstSnapshot, before)) {
        throw new Error('Rollback puede haber confirmado; use --recover-rollback-postflight para registrar postflight sin DML.');
      }
      throw new Error('Rollback bloqueado: snapshot completo no coincide con apply/preflight.');
    }
    if (fs.existsSync(path.join(runDir, 'rollback.json'))) {
      throw new Error('rollback.json ya existe; rollback ya registrado.');
    }

    let rollbackIntent;
    if (fs.existsSync(rollbackIntentPath)) {
      rollbackIntent = readJson(runDir, 'rollback-intent.json');
      assertRollbackIntent(rollbackIntent, applied, before);
    } else {
      rollbackIntent = {
        intendedAt: new Date().toISOString(),
        appliedStamp: applied.stamp,
        restoreStamp: applied.beforeStamp,
        beforeSnapshot: before,
      };
      writeJson(runDir, 'rollback-intent.json', rollbackIntent);
    }

    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const request = new sql.Request(tx);
      request.input('stamp', sql.VarChar(33), applied.stamp);
      request.input('beforeStamp', sql.VarChar(33), applied.beforeStamp);
      await request.query(`
        UPDATE dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
        SET CAN_DELETE = 0, FCNR = CONVERT(datetime2(0), @beforeStamp, 126)
        WHERE IDGRUPMOD_FRONT = 13010 AND IDMOD_FRONT = 22012 AND IDMODULO = 2006
          AND CAN_READ = 1 AND CAN_CREATE = 1 AND CAN_UPDATE = 1
          AND CAN_DELETE = 1 AND ACTIVO = 1
          AND CONVERT(varchar(33), FCNR, 126) = @stamp;
        IF @@ROWCOUNT <> 1
          THROW 51021, 'Rollback condicionado rechazado: grant/stamp cambió.', 1;`);
      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw error;
    }

    const reverted = await inspect(pool.request());
    assertRollbackSnapshot(reverted, before, 'Rollback ejecutó; snapshot completo no coincide con preflight. Conservar rollback-intent para recuperación.');
    writeJson(runDir, 'rollback.json', {
      rolledBackAt: new Date().toISOString(),
      restored: reverted.permissions.find((row) => Number(row.groupId) === targetGroup),
      after: reverted,
    });
    process.stdout.write(JSON.stringify({ action, restored: reverted.permissions.find((row) => Number(row.groupId) === targetGroup), snapshotMatchesPreflight: true }));
  } finally {
    if (pool.connected) await pool.close();
  }
}

module.exports = {
  supportedActions,
  assertFcnrScaleZero,
  snapshotForCompare,
  snapshotsEqual,
  assertSnapshotEqual,
  expectedAppliedSnapshot,
  assertAppliedSnapshot,
  assertRollbackSnapshot,
  expectedTransactionProbeSnapshot,
  assertTransactionProbeSnapshot,
  rollbackRecoveryState,
  assertApplyIntent,
  assertRollbackIntent,
  normalizeSavedPreflight,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
