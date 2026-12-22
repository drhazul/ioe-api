const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const apiRoot = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(apiRoot, '.env')));
const target = Object.freeze({
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
  frontId: 21010,
  frontCode: 'DAT_JAO_ORDENES_VENCER',
  moduleId: 2028,
  moduleCode: 'ordenes-trabajo',
  groups: [
    [7003, 'JEFE TALLER'],
    [9003, 'ANALISTA TALLER'],
    [9004, 'ENC MAQUILA'],
    [9005, 'ENC BISEL'],
  ],
});
const action = process.argv[2];
const rollbackStamp = process.argv[3];
const sqlPath = path.join(__dirname, '2026-12-19_ordenes_vencer_crud_dev.sql');
const evidenceDir = path.join(apiRoot, 'outputs', 'ordenes_vencer_crud_dev_20261219');

if (!['--preflight', '--ensayo', '--apply', '--verify', '--rollback'].includes(action)) {
  throw new Error('Uso: node sql/2026-12-19_ordenes_vencer_crud_dev.cjs --preflight|--ensayo|--apply|--verify|--rollback <FCNR>');
}
if (['--verify', '--rollback'].includes(action) && !rollbackStamp) {
  throw new Error('Verificación/reversa requieren FCNR exacto devuelto por --apply.');
}
if (
  env.DB_HOST?.trim() !== target.host ||
  Number(env.DB_PORT) !== target.port ||
  env.DB_NAME?.trim() !== target.database ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  throw new Error('Configuración local no coincide con destino DEV autorizado.');
}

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

async function inspect() {
  const identity = (await pool.request().query(`
    SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName,
           d.state_desc AS state, d.is_read_only AS isReadOnly
    FROM sys.databases d WHERE d.name = DB_NAME();
  `)).recordset[0];
  if (
    identity.databaseName !== target.database ||
    identity.serverName !== target.serverName ||
    identity.state !== 'ONLINE' ||
    identity.isReadOnly
  ) throw new Error('Identidad/estado de DB no coincide con destino DEV exacto.');

  const front = (await pool.request().query(`
    SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MOD_FRONT WHERE IDMOD_FRONT = ${target.frontId};
  `)).recordset;
  const module = (await pool.request().query(`
    SELECT IDMODULO AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MODULO WHERE IDMODULO = ${target.moduleId};
  `)).recordset;
  const groups = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS id, NOMBRE AS name, ACTIVO AS active
    FROM dbo.GRUPMOD_FRONT
    WHERE IDGRUPMOD_FRONT IN (7003, 9003, 9004, 9005)
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const links = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId
    FROM dbo.GRUPMOD_FRONT_MOD
    WHERE IDMOD_FRONT = ${target.frontId}
      AND IDGRUPMOD_FRONT IN (7003, 9003, 9004, 9005)
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const enrollments = (await pool.request().query(`
    SELECT g.IDGRUPMOD_FRONT AS groupId,
      (SELECT COUNT(*) FROM dbo.ROL_GRUPMOD_FRONT r
       WHERE r.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND r.ACTIVO = 1) AS activeRoleCount,
      (SELECT COUNT(*) FROM dbo.USR_GRUPMOD_FRONT u
       WHERE u.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND u.ACTIVO = 1) AS activeUserCount
    FROM dbo.GRUPMOD_FRONT g
    WHERE g.IDGRUPMOD_FRONT IN (7003, 9003, 9004, 9005)
    ORDER BY g.IDGRUPMOD_FRONT;
  `)).recordset;
  const permissions = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId,
      IDMODULO AS moduleId, CAN_READ AS canRead, CAN_CREATE AS canCreate,
      CAN_UPDATE AS canUpdate, CAN_DELETE AS canDelete, ACTIVO AS active, FCNR AS stamp
    FROM dbo.GRUPMOD_FRONT_PERM
    WHERE IDMOD_FRONT = ${target.frontId} AND IDMODULO = ${target.moduleId}
      AND IDGRUPMOD_FRONT IN (7003, 9003, 9004, 9005)
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const ums = (await pool.request().query(`
    SELECT COUNT(*) AS activeRows
    FROM dbo.USR_MOD_SUC
    WHERE UPPER(LTRIM(RTRIM(MODULO))) = N'DAT_JAO_ORDENES_VENCER'
      AND ACTIVO = 1;
  `)).recordset[0];
  const coverage = (await pool.request().query(`
    WITH active_front AS (
      SELECT IDMOD_FRONT FROM dbo.MOD_FRONT WHERE ACTIVO = 1
    ), grouped_front AS (
      SELECT DISTINCT f.IDMOD_FRONT
      FROM dbo.MOD_FRONT f
      JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDMOD_FRONT = f.IDMOD_FRONT
      JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = gm.IDGRUPMOD_FRONT
        AND g.ACTIVO = 1
      WHERE f.ACTIVO = 1
    ), configured_front AS (
      SELECT DISTINCT p.IDMOD_FRONT
      FROM dbo.GRUPMOD_FRONT_PERM p
      JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO AND m.ACTIVO = 1
      JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT
        AND g.ACTIVO = 1
      JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT
        AND gm.IDMOD_FRONT = p.IDMOD_FRONT
      WHERE p.ACTIVO = 1 AND (
        p.CAN_READ = 1 OR p.CAN_CREATE = 1 OR
        p.CAN_UPDATE = 1 OR p.CAN_DELETE = 1
      )
    )
    SELECT
      (SELECT COUNT(*) FROM active_front) AS activeFrontCount,
      (SELECT COUNT(*) FROM grouped_front) AS groupedFrontCount,
      (SELECT COUNT(*) FROM configured_front c
        JOIN grouped_front g ON g.IDMOD_FRONT = c.IDMOD_FRONT)
        AS configuredGroupedCount,
      (SELECT COUNT(*) FROM configured_front c
        JOIN active_front f ON f.IDMOD_FRONT = c.IDMOD_FRONT)
        AS configuredActiveCount;
  `)).recordset[0];
  const columns = (await pool.request().query(`
    SELECT c.name, TYPE_NAME(c.user_type_id) AS typeName,
      c.is_nullable AS nullable, c.is_identity AS identityColumn
    FROM sys.columns c
    WHERE c.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
      AND c.name IN ('IDGRUPMOD_FRONT','IDMOD_FRONT','IDMODULO','CAN_READ',
        'CAN_CREATE','CAN_UPDATE','CAN_DELETE','ACTIVO','FCNR')
    ORDER BY c.column_id;
  `)).recordset;
  const indexes = (await pool.request().query(`
    SELECT i.name, i.is_unique AS isUnique, c.name AS columnName,
      ic.key_ordinal AS keyOrdinal
    FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM') AND i.is_unique = 1
      AND ic.is_included_column = 0
    ORDER BY i.name, ic.key_ordinal;
  `)).recordset;
  const triggers = (await pool.request().query(`
    SELECT name FROM sys.triggers WHERE is_disabled = 0
      AND parent_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM');
  `)).recordset;

  const groupNamesMatch = JSON.stringify(groups.map((row) => [Number(row.id), row.name])) ===
    JSON.stringify(target.groups.map(([id, name]) => [id, name]));
  const linked = new Set(links.map((row) => Number(row.groupId)));
  const requiredColumns = [
    'IDGRUPMOD_FRONT','IDMOD_FRONT','IDMODULO','CAN_READ','CAN_CREATE',
    'CAN_UPDATE','CAN_DELETE','ACTIVO','FCNR',
  ];
  const existingUniqueKeys = new Map();
  for (const row of indexes) {
    const cols = existingUniqueKeys.get(row.name) ?? [];
    cols[Number(row.keyOrdinal) - 1] = row.columnName;
    existingUniqueKeys.set(row.name, cols);
  }
  const hasTripleUniqueKey = [...existingUniqueKeys.values()].some((cols) =>
    JSON.stringify(cols) === JSON.stringify(['IDGRUPMOD_FRONT','IDMOD_FRONT','IDMODULO']),
  );
  if (
    front.length !== 1 || front[0].code !== target.frontCode || !front[0].active ||
    module.length !== 1 || module[0].code !== target.moduleCode || !module[0].active ||
    groups.length !== 4 || !groupNamesMatch || groups.some((row) => !row.active) ||
    linked.size !== 4 || requiredColumns.some((name) => !columns.some((row) => row.name === name)) ||
    triggers.length > 0 || !hasTripleUniqueKey
  ) throw new Error('Catálogo, vínculo, esquema o restricciones cambiaron; no aplicar.');

  return {
    identity, front: front[0], module: module[0], groups, links, enrollments,
    permissions, activeUmsRows: Number(ums.activeRows), columns, indexes,
    triggers, hasTripleUniqueKey, coverage,
  };
}

function assertNoPermissions(snapshot) {
  if (snapshot.permissions.length !== 0) {
    throw new Error('Permisos existentes detectados; no sobrescribir ni completar parcialmente.');
  }
  if (snapshot.activeUmsRows !== 0) {
    throw new Error('Asignaciones UMS aparecieron; reconciliar antes de cambiar CRUD.');
  }
  const expected = [[7003, 1, 0], [9003, 2, 1], [9004, 1, 0], [9005, 1, 0]];
  if (JSON.stringify(snapshot.enrollments.map((row) => [
    Number(row.groupId), Number(row.activeRoleCount), Number(row.activeUserCount),
  ])) !== JSON.stringify(expected)) {
    throw new Error('Membresías efectivas de los grupos cambiaron desde el preflight.');
  }
}

function assertPermissionRows(snapshot, stamp) {
  const expectedGroups = new Set(target.groups.map(([id]) => id));
  if (
    snapshot.permissions.length !== 4 || snapshot.activeUmsRows !== 0 ||
    snapshot.permissions.some((row) =>
      !expectedGroups.has(Number(row.groupId)) || Number(row.frontId) !== target.frontId ||
      Number(row.moduleId) !== target.moduleId || Number(row.canRead) !== 1 ||
      Number(row.canCreate) !== 0 || Number(row.canUpdate) !== 0 ||
      Number(row.canDelete) !== 0 || Number(row.active) !== 1 ||
      new Date(row.stamp).toISOString().slice(0, 19) !== stamp
    )
  ) throw new Error('Permisos DEV no coinciden con R-only y sello esperado.');
}

async function executeMigration(mode, stamp) {
  const source = fs.readFileSync(sqlPath, 'utf8');
  const migration = source
    .replace("DECLARE @modo nvarchar(10) = N'ensayo';", `DECLARE @modo nvarchar(10) = N'${mode}';`)
    .replace("DECLARE @fecha nvarchar(30) = N'2026-12-19T00:00:00';", `DECLARE @fecha nvarchar(30) = N'${stamp}';`);
  if (!migration.includes(`DECLARE @modo nvarchar(10) = N'${mode}';`) ||
      !migration.includes(`DECLARE @fecha nvarchar(30) = N'${stamp}';`)) {
    throw new Error('No se pudo parametrizar íntegramente el SQL.');
  }
  const result = await pool.request().batch(migration);
  return result.recordset?.[0] ?? null;
}

async function main() {
  await pool.connect();
  const before = await inspect();
  if (action === '--preflight') {
    assertNoPermissions(before);
  } else if (action === '--ensayo' || action === '--apply') {
    assertNoPermissions(before);
  } else if (action === '--verify') {
    assertPermissionRows(before, rollbackStamp);
  } else if (action === '--rollback') {
    assertPermissionRows(before, rollbackStamp);
  }

  let migration = null;
  let stamp = rollbackStamp;
  if (action === '--apply') {
    stamp = new Date().toISOString().slice(0, 19);
    migration = await executeMigration('aplicar', stamp);
  } else if (action === '--ensayo') {
    stamp = new Date().toISOString().slice(0, 19);
    migration = await executeMigration('ensayo', stamp);
  } else if (action === '--rollback') {
    migration = await executeMigration('revertir', stamp);
  }

  const after = action === '--apply' || action === '--rollback'
    ? await inspect()
    : before;
  if (action === '--apply') assertPermissionRows(after, stamp);
  if (action === '--ensayo') assertNoPermissions(after);
  if (action === '--rollback') assertNoPermissions(after);

  fs.mkdirSync(evidenceDir, { recursive: true });
  const evidence = {
    capturedAtUtc: new Date().toISOString(), action, target, before, migration, after,
  };
  const output = path.join(
    evidenceDir,
    `${action.slice(2)}_${(stamp ?? 'current').replaceAll(':', '')}.json`,
  );
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, action, target, before, migration, after, evidence: output }, null, 2));
}

main().catch((error) => {
  console.error(String(error?.message ?? error).replaceAll(env.DB_PASS, '[REDACTED]'));
  process.exitCode = 1;
}).finally(async () => {
  if (pool.connected) await pool.close();
});
