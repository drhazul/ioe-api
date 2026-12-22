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
  frontId: 12006,
  frontCode: 'DAT_JAO_ORD_TRABAJO_TERMINADO',
  moduleId: 2028,
  moduleCode: 'ordenes-trabajo',
  groups: [
    { id: 7003, name: 'JEFE TALLER', canUpdate: true },
    { id: 9003, name: 'ANALISTA TALLER', canUpdate: false },
    { id: 9004, name: 'ENC MAQUILA', canUpdate: true },
    { id: 9005, name: 'ENC BISEL', canUpdate: true },
    { id: 10006, name: 'JEFE TALLER AUX', canUpdate: true },
  ],
});
const action = process.argv[2];
const rollbackStamp = process.argv[3];
const sqlPath = path.join(
  __dirname,
  '2026-12-19_ordenes_trabajo_terminado_crud_dev.sql',
);
const evidenceDir = path.join(
  apiRoot,
  'outputs',
  'ordenes_trabajo_terminado_crud_dev_20261219',
);

if (!['--preflight', '--ensayo', '--apply', '--verify', '--rollback'].includes(action)) {
  throw new Error(
    'Uso: node sql/2026-12-19_ordenes_trabajo_terminado_crud_dev.cjs --preflight|--ensayo|--apply|--verify|--rollback <FCNR>',
  );
}
if (['--verify', '--rollback'].includes(action) &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(rollbackStamp ?? '')) {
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

function expectedPermissionRows() {
  return target.groups.map((group) => ({
    groupId: group.id,
    frontId: target.frontId,
    moduleId: target.moduleId,
    canRead: 1,
    canCreate: 0,
    canUpdate: group.canUpdate ? 1 : 0,
    canDelete: 0,
    active: 1,
  }));
}

async function inspect() {
  const identity = (await pool.request().query(`
    SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName,
           d.state_desc AS state, d.is_read_only AS isReadOnly
    FROM sys.databases d WHERE d.name = DB_NAME();
  `)).recordset[0];
  if (
    identity.databaseName !== target.database ||
    identity.serverName !== target.serverName ||
    identity.state !== 'ONLINE' || identity.isReadOnly
  ) throw new Error('Identidad/estado de DB no coincide con destino DEV exacto.');

  const front = (await pool.request().query(`
    SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MOD_FRONT WHERE IDMOD_FRONT = ${target.frontId};
  `)).recordset;
  const module = (await pool.request().query(`
    SELECT IDMODULO AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MODULO WHERE IDMODULO = ${target.moduleId};
  `)).recordset;
  const groupIds = target.groups.map((group) => group.id).join(', ');
  const groups = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS id, NOMBRE AS name, ACTIVO AS active
    FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN (${groupIds})
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const links = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId
    FROM dbo.GRUPMOD_FRONT_MOD WHERE IDMOD_FRONT = ${target.frontId}
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const roleMembers = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDROL AS roleId
    FROM dbo.ROL_GRUPMOD_FRONT
    WHERE ACTIVO = 1 AND IDGRUPMOD_FRONT IN (${groupIds})
    ORDER BY IDGRUPMOD_FRONT, IDROL;
  `)).recordset;
  const userMembers = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDUSUARIO AS userId
    FROM dbo.USR_GRUPMOD_FRONT
    WHERE ACTIVO = 1 AND IDGRUPMOD_FRONT IN (${groupIds})
    ORDER BY IDGRUPMOD_FRONT, IDUSUARIO;
  `)).recordset;
  const permissions = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId,
      IDMODULO AS moduleId, CAN_READ AS canRead, CAN_CREATE AS canCreate,
      CAN_UPDATE AS canUpdate, CAN_DELETE AS canDelete, ACTIVO AS active,
      CONVERT(varchar(19), FCNR, 126) AS stamp
    FROM dbo.GRUPMOD_FRONT_PERM
    WHERE IDMOD_FRONT = ${target.frontId} AND IDMODULO = ${target.moduleId}
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const ums = (await pool.request().query(`
    SELECT COUNT(*) AS activeRows
    FROM dbo.USR_MOD_SUC
    WHERE UPPER(LTRIM(RTRIM(MODULO))) = N'${target.frontCode}'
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
      c.max_length AS maxLength, c.precision, c.scale,
      c.is_nullable AS nullable, c.is_identity AS identityColumn
    FROM sys.columns c
    WHERE c.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
    ORDER BY c.column_id;
  `)).recordset;
  const primaryKey = (await pool.request().query(`
    SELECT kc.name AS constraintName, c.name AS columnName,
      ic.key_ordinal AS keyOrdinal
    FROM sys.key_constraints kc
    JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id
      AND ic.index_id = kc.unique_index_id AND ic.is_included_column = 0
    JOIN sys.columns c ON c.object_id = ic.object_id
      AND c.column_id = ic.column_id
    WHERE kc.parent_object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
      AND kc.type = 'PK'
    ORDER BY ic.key_ordinal;
  `)).recordset;
  const foreignKeys = (await pool.request().query(`
    SELECT fk.name AS constraintName,
      OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS referencedSchema,
      OBJECT_NAME(fk.referenced_object_id) AS referencedTable,
      pc.name AS parentColumn, rc.name AS referencedColumn,
      fkc.constraint_column_id AS columnOrdinal,
      fk.is_disabled AS disabled, fk.is_not_trusted AS notTrusted
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id
      AND pc.column_id = fkc.parent_column_id
    JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id
      AND rc.column_id = fkc.referenced_column_id
    WHERE fk.parent_object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
    ORDER BY fk.name, fkc.constraint_column_id;
  `)).recordset;
  const indexes = (await pool.request().query(`
    SELECT i.name, i.is_primary_key AS isPrimaryKey,
      i.is_unique AS isUnique, c.name AS columnName,
      ic.key_ordinal AS keyOrdinal, ic.is_included_column AS included
    FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id
      AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id
      AND c.column_id = ic.column_id
    WHERE i.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
      AND i.index_id > 0
    ORDER BY i.name, ic.is_included_column, ic.key_ordinal, c.column_id;
  `)).recordset;
  const triggers = (await pool.request().query(`
    SELECT name, is_disabled AS disabled
    FROM sys.triggers
    WHERE parent_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM');
  `)).recordset;
  const checks = (await pool.request().query(`
    SELECT name, definition, is_disabled AS disabled, is_not_trusted AS notTrusted
    FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM');
  `)).recordset;
  const defaults = (await pool.request().query(`
    SELECT dc.name, c.name AS columnName, dc.definition
    FROM sys.default_constraints dc
    JOIN sys.columns c ON c.object_id = dc.parent_object_id
      AND c.column_id = dc.parent_column_id
    WHERE dc.parent_object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
    ORDER BY c.column_id;
  `)).recordset;
  const dependencies = (await pool.request().query(`
    SELECT DISTINCT OBJECT_SCHEMA_NAME(o.object_id) AS schemaName,
      o.name, o.type_desc AS type
    FROM sys.sql_expression_dependencies d
    JOIN sys.objects o ON o.object_id = d.referencing_id
    WHERE d.referenced_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
    ORDER BY schemaName, o.name;
  `)).recordset;

  const snapshot = {
    identity,
    front: front[0] ?? null,
    module: module[0] ?? null,
    groups,
    links,
    roleMembers,
    userMembers,
    permissions,
    activeUmsRows: Number(ums.activeRows),
    coverage,
    schema: { columns, primaryKey, foreignKeys, indexes, triggers, checks, defaults, dependencies },
  };
  assertTarget(snapshot);
  assertSchema(snapshot);
  return snapshot;
}

function assertTarget(snapshot) {
  const expectedGroups = target.groups.map(({ id, name }) => [id, name]);
  const actualGroups = snapshot.groups.map((row) => [Number(row.id), row.name]);
  const expectedLinks = target.groups.map(({ id }) => [id, target.frontId]);
  const actualLinks = snapshot.links.map((row) => [Number(row.groupId), Number(row.frontId)]);
  if (
    snapshot.identity.databaseName !== target.database ||
    snapshot.identity.serverName !== target.serverName ||
    snapshot.identity.state !== 'ONLINE' || snapshot.identity.isReadOnly ||
    snapshot.front?.code !== target.frontCode || !snapshot.front.active ||
    snapshot.module?.code !== target.moduleCode || !snapshot.module.active ||
    JSON.stringify(actualGroups) !== JSON.stringify(expectedGroups) ||
    snapshot.groups.some((row) => !row.active) ||
    JSON.stringify(actualLinks) !== JSON.stringify(expectedLinks)
  ) throw new Error('Destino, módulos, grupos o vínculos cambiaron; no aplicar.');
}

function assertSchema(snapshot) {
  const expected = new Map([
    ['IDGRUPMOD_FRONT', ['int', 0]],
    ['IDMOD_FRONT', ['int', 0]],
    ['IDMODULO', ['int', 0]],
    ['CAN_READ', ['bit', 0]],
    ['CAN_CREATE', ['bit', 0]],
    ['CAN_UPDATE', ['bit', 0]],
    ['CAN_DELETE', ['bit', 0]],
    ['ACTIVO', ['bit', 0]],
    ['FCNR', ['datetime2', 0]],
  ]);
  const actualColumns = new Map(snapshot.schema.columns.map((column) => [column.name, column]));
  const columnsMatch = expected.size === actualColumns.size && [...expected].every(
    ([name, [typeName, scale]]) => {
      const column = actualColumns.get(name);
      return column && column.typeName === typeName && Number(column.scale) === scale &&
        !column.nullable && !column.identityColumn;
    },
  );
  const pkColumns = snapshot.schema.primaryKey.map((row) => row.columnName);
  const groupedForeignKeys = new Map();
  for (const row of snapshot.schema.foreignKeys) {
    const rows = groupedForeignKeys.get(row.constraintName) ?? [];
    rows.push(row);
    groupedForeignKeys.set(row.constraintName, rows);
  }
  const hasFrontFk = [...groupedForeignKeys.values()].some((rows) =>
    rows[0].referencedSchema === 'dbo' && rows[0].referencedTable === 'GRUPMOD_FRONT_MOD' &&
    rows.map((row) => row.parentColumn).join(',') === 'IDGRUPMOD_FRONT,IDMOD_FRONT' &&
    rows.map((row) => row.referencedColumn).join(',') === 'IDGRUPMOD_FRONT,IDMOD_FRONT' &&
    rows.every((row) => !row.disabled && !row.notTrusted),
  );
  const hasModuleFk = [...groupedForeignKeys.values()].some((rows) =>
    rows.length === 1 && rows[0].referencedSchema === 'dbo' &&
    rows[0].referencedTable === 'MODULO' && rows[0].parentColumn === 'IDMODULO' &&
    rows[0].referencedColumn === 'IDMODULO' && !rows[0].disabled && !rows[0].notTrusted,
  );
  if (
    !columnsMatch || JSON.stringify(pkColumns) !==
      JSON.stringify(['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO']) ||
    groupedForeignKeys.size !== 2 || !hasFrontFk || !hasModuleFk ||
    snapshot.schema.triggers.length !== 0
  ) throw new Error('Esquema/PK/FK/triggers no coincide con DDL esperado; no aplicar.');
}

function assertNoPermissions(snapshot) {
  if (snapshot.permissions.length !== 0) {
    throw new Error('Permisos del par Front/Backend ya existen; no sobrescribir.');
  }
  if (snapshot.activeUmsRows !== 0) {
    throw new Error('Asignaciones UMS exactas aparecieron; detener y reconciliar.');
  }
}

function assertPermissionRows(snapshot, stamp) {
  const actual = snapshot.permissions.map((row) => ({
    groupId: Number(row.groupId),
    frontId: Number(row.frontId),
    moduleId: Number(row.moduleId),
    canRead: Number(row.canRead),
    canCreate: Number(row.canCreate),
    canUpdate: Number(row.canUpdate),
    canDelete: Number(row.canDelete),
    active: Number(row.active),
  }));
  const expected = expectedPermissionRows();
  if (
    snapshot.activeUmsRows !== 0 ||
    JSON.stringify(actual) !== JSON.stringify(expected) ||
    snapshot.permissions.some((row) => row.stamp !== stamp)
  ) throw new Error('DEV no coincide con las cinco filas CRUD y FCNR esperados.');
}

function latestPreflightPath() {
  const files = fs.existsSync(evidenceDir)
    ? fs.readdirSync(evidenceDir)
        .filter((name) => /^preflight_.*\.json$/.test(name))
        .map((name) => ({ name, time: fs.statSync(path.join(evidenceDir, name)).mtimeMs }))
        .sort((a, b) => b.time - a.time)
    : [];
  if (!files.length || Date.now() - files[0].time > 30 * 60 * 1000) {
    throw new Error('Ejecuta --preflight; evidencia debe tener menos de 30 minutos.');
  }
  return path.join(evidenceDir, files[0].name);
}

function assertUnchangedSincePreflight(snapshot) {
  const preflightPath = latestPreflightPath();
  const preflight = JSON.parse(fs.readFileSync(preflightPath, 'utf8'));
  const before = preflight.snapshot;
  for (const key of ['identity', 'front', 'module', 'groups', 'links', 'roleMembers', 'userMembers', 'activeUmsRows']) {
    if (JSON.stringify(before[key]) !== JSON.stringify(snapshot[key])) {
      throw new Error(`El dato ${key} cambió desde el preflight; repetir preflight.`);
    }
  }
  assertNoPermissions(snapshot);
  return preflightPath;
}

async function executeMigration(mode, stamp) {
  const source = fs.readFileSync(sqlPath, 'utf8');
  const migration = source
    .replace("DECLARE @modo nvarchar(10) = N'ensayo';", `DECLARE @modo nvarchar(10) = N'${mode}';`)
    .replace("DECLARE @fecha nvarchar(30) = N'2026-12-19T00:00:00';", `DECLARE @fecha nvarchar(30) = N'${stamp}';`);
  if (
    !migration.includes(`DECLARE @modo nvarchar(10) = N'${mode}';`) ||
    !migration.includes(`DECLARE @fecha nvarchar(30) = N'${stamp}';`)
  ) throw new Error('No se pudo parametrizar íntegramente el SQL.');
  return (await pool.request().batch(migration)).recordset?.[0] ?? null;
}

function writeEvidence(step, stamp, evidence) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const suffix = (stamp ?? new Date().toISOString().replaceAll(':', '').replaceAll('.', '')).replaceAll(':', '');
  const output = path.join(evidenceDir, `${step}_${suffix}.json`);
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  return output;
}

async function main() {
  await pool.connect();
  const before = await inspect();
  if (action === '--preflight') {
    const output = writeEvidence('preflight', null, {
      capturedAtUtc: new Date().toISOString(), action, target, snapshot: before,
    });
    assertNoPermissions(before);
    console.log(JSON.stringify({ ok: true, action, target, snapshot: before, evidence: output }, null, 2));
    return;
  }

  let preflightEvidence = null;
  if (['--ensayo', '--apply'].includes(action)) {
    preflightEvidence = assertUnchangedSincePreflight(before);
  } else if (action === '--verify' || action === '--rollback') {
    assertPermissionRows(before, rollbackStamp);
  }

  let stamp = rollbackStamp;
  let migration = null;
  if (action === '--apply' || action === '--ensayo') {
    stamp = new Date().toISOString().slice(0, 19);
    migration = await executeMigration(action === '--apply' ? 'aplicar' : 'ensayo', stamp);
  } else if (action === '--rollback') {
    migration = await executeMigration('revertir', stamp);
  }

  const after = ['--apply', '--ensayo', '--rollback'].includes(action)
    ? await inspect()
    : before;
  if (action === '--apply' || action === '--verify') assertPermissionRows(after, stamp);
  if (action === '--ensayo' || action === '--rollback') assertNoPermissions(after);

  const output = writeEvidence(action.slice(2), stamp, {
    capturedAtUtc: new Date().toISOString(), action, target,
    preflightEvidence, before, migration, after,
  });
  console.log(JSON.stringify({
    ok: true, action, target, preflightEvidence, before, migration, after, evidence: output,
  }, null, 2));
}

main().catch((error) => {
  console.error(String(error?.message ?? error).replaceAll(env.DB_PASS, '[REDACTED]'));
  process.exitCode = 1;
}).finally(async () => {
  if (pool.connected) await pool.close();
});
