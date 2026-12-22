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
  frontId: 12005,
  frontCode: 'DAT_JAO_ORD_ESTADO',
  moduleId: 2028,
  moduleCode: 'ordenes-trabajo',
  groups: [
    { id: 7003, name: 'JEFE TALLER' },
    { id: 9003, name: 'ANALISTA TALLER' },
    { id: 10006, name: 'JEFE TALLER AUX' },
  ],
  roleMembers: [
    { groupId: 7003, roleId: 7002 },
    { groupId: 9003, roleId: 9002 },
    { groupId: 9003, roleId: 15008 },
    { groupId: 10006, roleId: 10005 },
  ],
  userMembers: [
    { groupId: 9003, userId: 29037 },
    { groupId: 10006, userId: 16024 },
  ],
});
const action = process.argv[2];
const stampArg = process.argv[3];
const sqlPath = path.join(__dirname, '2026-12-19_dajo_ord_estado_crud_dev.sql');
const evidenceDir = path.join(apiRoot, 'outputs', 'dajo_ord_estado_crud_dev_20261219');

if (!['--preflight', '--ensayo', '--apply', '--verify', '--rollback'].includes(action)) {
  throw new Error('Uso: node sql/2026-12-19_dajo_ord_estado_crud_dev.cjs --preflight|--ensayo|--apply|--verify|--rollback <FCNR>');
}
if (['--verify', '--rollback'].includes(action) &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stampArg ?? '')) {
  throw new Error('Verificación/reversa requieren FCNR exacto devuelto por --apply.');
}
if (env.DB_HOST?.trim() !== target.host || Number(env.DB_PORT) !== target.port ||
    env.DB_NAME?.trim() !== target.database || !env.DB_USER || !env.DB_PASS) {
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

function expectedPermissions() {
  return target.groups.map((group) => ({
    groupId: group.id,
    frontId: target.frontId,
    moduleId: target.moduleId,
    canRead: 1,
    canCreate: 0,
    canUpdate: 0,
    canDelete: 0,
    active: 1,
  }));
}

async function snapshot() {
  const request = () => pool.request();
  const identity = (await request().query(`
    SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName,
      d.state_desc AS state, d.is_read_only AS isReadOnly
    FROM sys.databases d WHERE d.name = DB_NAME();
  `)).recordset[0];
  const front = (await request().query(`
    SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MOD_FRONT WHERE IDMOD_FRONT = ${target.frontId};
  `)).recordset;
  const module = (await request().query(`
    SELECT IDMODULO AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MODULO WHERE IDMODULO = ${target.moduleId};
  `)).recordset;
  const groups = (await request().query(`
    SELECT IDGRUPMOD_FRONT AS id, NOMBRE AS name, ACTIVO AS active
    FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN (7003, 9003, 10006)
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const links = (await request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId
    FROM dbo.GRUPMOD_FRONT_MOD WHERE IDMOD_FRONT = ${target.frontId}
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const roleMembers = (await request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDROL AS roleId
    FROM dbo.ROL_GRUPMOD_FRONT
    WHERE ACTIVO = 1 AND IDGRUPMOD_FRONT IN (7003, 9003, 10006)
    ORDER BY IDGRUPMOD_FRONT, IDROL;
  `)).recordset;
  const userMembers = (await request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDUSUARIO AS userId
    FROM dbo.USR_GRUPMOD_FRONT
    WHERE ACTIVO = 1 AND IDGRUPMOD_FRONT IN (7003, 9003, 10006)
    ORDER BY IDGRUPMOD_FRONT, IDUSUARIO;
  `)).recordset;
  const userDetails = (await request().query(`
    SELECT IDUSUARIO AS id, USERNAME AS username, IDROL AS roleId,
      SUC AS suc, ESTATUS AS status
    FROM dbo.USUARIO WHERE IDUSUARIO IN (29037, 16024)
    ORDER BY IDUSUARIO;
  `)).recordset;
  const permissions = (await request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId,
      IDMODULO AS moduleId, CAN_READ AS canRead, CAN_CREATE AS canCreate,
      CAN_UPDATE AS canUpdate, CAN_DELETE AS canDelete, ACTIVO AS active,
      CONVERT(varchar(19), FCNR, 126) AS stamp
    FROM dbo.GRUPMOD_FRONT_PERM
    WHERE IDMOD_FRONT = ${target.frontId} AND IDMODULO = ${target.moduleId}
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const activeUmsRows = (await request().query(`
    SELECT COUNT(*) AS total FROM dbo.USR_MOD_SUC
    WHERE UPPER(LTRIM(RTRIM(MODULO))) = N'DAT_JAO_ORD_ESTADO' AND ACTIVO = 1;
  `)).recordset[0].total;
  const coverage = (await request().query(`
    WITH active_front AS (
      SELECT IDMOD_FRONT FROM dbo.MOD_FRONT WHERE ACTIVO = 1
    ), grouped_front AS (
      SELECT DISTINCT f.IDMOD_FRONT
      FROM dbo.MOD_FRONT f
      JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDMOD_FRONT = f.IDMOD_FRONT
      JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = gm.IDGRUPMOD_FRONT AND g.ACTIVO = 1
      WHERE f.ACTIVO = 1
    ), configured_front AS (
      SELECT DISTINCT p.IDMOD_FRONT
      FROM dbo.GRUPMOD_FRONT_PERM p
      JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO AND m.ACTIVO = 1
      JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT AND g.ACTIVO = 1
      JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT
        AND gm.IDMOD_FRONT = p.IDMOD_FRONT
      WHERE p.ACTIVO = 1 AND (p.CAN_READ = 1 OR p.CAN_CREATE = 1 OR
        p.CAN_UPDATE = 1 OR p.CAN_DELETE = 1)
    )
    SELECT
      (SELECT COUNT(*) FROM active_front) AS activeFrontCount,
      (SELECT COUNT(*) FROM grouped_front) AS groupedFrontCount,
      (SELECT COUNT(*) FROM configured_front c JOIN grouped_front g
        ON g.IDMOD_FRONT = c.IDMOD_FRONT) AS configuredGroupedCount,
      (SELECT COUNT(*) FROM configured_front c JOIN active_front f
        ON f.IDMOD_FRONT = c.IDMOD_FRONT) AS configuredActiveCount;
  `)).recordset[0];
  const columns = (await request().query(`
    SELECT c.name, TYPE_NAME(c.user_type_id) AS typeName,
      c.scale, c.is_nullable AS nullable, c.is_identity AS identityColumn
    FROM sys.columns c
    WHERE c.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
    ORDER BY c.column_id;
  `)).recordset;
  const primaryKey = (await request().query(`
    SELECT c.name AS columnName, ic.key_ordinal AS keyOrdinal
    FROM sys.key_constraints kc
    JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id
      AND ic.index_id = kc.unique_index_id AND ic.is_included_column = 0
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE kc.parent_object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM') AND kc.type = 'PK'
    ORDER BY ic.key_ordinal;
  `)).recordset;
  const foreignKeys = (await request().query(`
    SELECT fk.name AS constraintName,
      OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS referencedSchema,
      OBJECT_NAME(fk.referenced_object_id) AS referencedTable,
      pc.name AS parentColumn, rc.name AS referencedColumn,
      fkc.constraint_column_id AS columnOrdinal,
      fk.is_disabled AS disabled, fk.is_not_trusted AS notTrusted
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
    JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
    WHERE fk.parent_object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')
    ORDER BY fk.name, fkc.constraint_column_id;
  `)).recordset;
  const indexes = (await request().query(`
    SELECT i.name, i.is_disabled AS disabled, i.is_primary_key AS isPrimaryKey,
      c.name AS columnName, ic.key_ordinal AS keyOrdinal
    FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM') AND i.index_id > 0
    ORDER BY i.name, ic.key_ordinal;
  `)).recordset;
  const triggers = (await request().query(`
    SELECT name, is_disabled AS disabled FROM sys.triggers
    WHERE parent_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM');
  `)).recordset;
  const checks = (await request().query(`
    SELECT name, is_disabled AS disabled, is_not_trusted AS notTrusted
    FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM');
  `)).recordset;
  return {
    identity, front: front[0] ?? null, module: module[0] ?? null,
    groups, links, roleMembers, userMembers, userDetails, permissions,
    activeUmsRows: Number(activeUmsRows),
    coverage,
    schema: { columns, primaryKey, foreignKeys, indexes, triggers, checks },
  };
}

function assertSchema(value) {
  const expectedColumns = [
    ['IDGRUPMOD_FRONT', 'int'], ['IDMOD_FRONT', 'int'], ['IDMODULO', 'int'],
    ['CAN_READ', 'bit'], ['CAN_CREATE', 'bit'], ['CAN_UPDATE', 'bit'],
    ['CAN_DELETE', 'bit'], ['ACTIVO', 'bit'], ['FCNR', 'datetime2'],
  ];
  if (JSON.stringify(value.schema.columns.map((row) => [row.name, row.typeName])) !== JSON.stringify(expectedColumns) ||
      value.schema.columns.some((row) => row.nullable || row.identityColumn) ||
      Number(value.schema.columns.at(-1)?.scale) !== 0 ||
      JSON.stringify(value.schema.primaryKey.map((row) => row.columnName)) !==
        JSON.stringify(['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO'])) {
    throw new Error('Columnas/PK de GRUPMOD_FRONT_PERM cambiaron; detener.');
  }
  const fkGroups = new Map();
  for (const row of value.schema.foreignKeys) {
    const rows = fkGroups.get(row.constraintName) ?? [];
    rows.push(row);
    fkGroups.set(row.constraintName, rows);
  }
  const hasFrontFk = [...fkGroups.values()].some((rows) =>
    rows[0].referencedSchema === 'dbo' && rows[0].referencedTable === 'GRUPMOD_FRONT_MOD' &&
    rows.map((row) => row.parentColumn).join(',') === 'IDGRUPMOD_FRONT,IDMOD_FRONT' &&
    rows.map((row) => row.referencedColumn).join(',') === 'IDGRUPMOD_FRONT,IDMOD_FRONT' &&
    rows.every((row) => !row.disabled && !row.notTrusted));
  const hasModuleFk = [...fkGroups.values()].some((rows) =>
    rows.length === 1 && rows[0].referencedSchema === 'dbo' &&
    rows[0].referencedTable === 'MODULO' && rows[0].parentColumn === 'IDMODULO' &&
    rows[0].referencedColumn === 'IDMODULO' &&
    rows.every((row) => !row.disabled && !row.notTrusted));
  if (fkGroups.size !== 2 || !hasFrontFk || !hasModuleFk ||
      !value.schema.indexes.some((row) => row.name === 'IX_GMFP_GROUP_BACKEND' && !row.disabled) ||
      value.schema.triggers.length !== 0 || value.schema.checks.length !== 0) {
    throw new Error('FK/índice/triggers/checks cambiaron; detener.');
  }
}

function assertStable(value) {
  const actualGroups = value.groups.map((row) => [Number(row.id), row.name]);
  const expectedGroups = target.groups.map(({ id, name }) => [id, name]);
  const actualLinks = value.links.map((row) => [Number(row.groupId), Number(row.frontId)]);
  const expectedLinks = target.groups.map(({ id }) => [id, target.frontId]);
  const actualRoles = value.roleMembers.map((row) => ({ groupId: Number(row.groupId), roleId: Number(row.roleId) }));
  const actualUsers = value.userMembers.map((row) => ({ groupId: Number(row.groupId), userId: Number(row.userId) }));
  const userIdentity = value.userDetails.map((row) => ({
    id: Number(row.id), username: String(row.username).trim().toUpperCase(),
    roleId: Number(row.roleId), suc: String(row.suc).trim().toUpperCase(),
  }));
  if (value.identity.databaseName !== target.database || value.identity.serverName !== target.serverName ||
      value.identity.state !== 'ONLINE' || value.identity.isReadOnly ||
      value.front?.code !== target.frontCode || !value.front.active ||
      value.module?.code !== target.moduleCode || !value.module.active ||
      JSON.stringify(actualGroups) !== JSON.stringify(expectedGroups) || value.groups.some((row) => !row.active) ||
      JSON.stringify(actualLinks) !== JSON.stringify(expectedLinks) ||
      JSON.stringify(actualRoles) !== JSON.stringify(target.roleMembers) ||
      JSON.stringify(actualUsers) !== JSON.stringify(target.userMembers) ||
      JSON.stringify(userIdentity) !== JSON.stringify([
        { id: 16024, username: 'UDF01AUXJEF', roleId: 7002, suc: 'DF01' },
        { id: 29037, username: 'UDF01CALIDAD', roleId: 15008, suc: 'DF01' },
      ])) {
    throw new Error('Destino, grupos, vínculos o membresías cambiaron; no aplicar.');
  }
  assertSchema(value);
}

function assertNoPermissions(value) {
  if (value.permissions.length !== 0 || value.activeUmsRows !== 0) {
    throw new Error('Hay permisos previos o UMS activa; no sobrescribir ni copiar sucursales.');
  }
}

function assertPermissionRows(value, stamp) {
  const actual = value.permissions.map((row) => ({
    groupId: Number(row.groupId), frontId: Number(row.frontId), moduleId: Number(row.moduleId),
    canRead: Number(row.canRead), canCreate: Number(row.canCreate),
    canUpdate: Number(row.canUpdate), canDelete: Number(row.canDelete), active: Number(row.active),
  }));
  if (JSON.stringify(actual) !== JSON.stringify(expectedPermissions()) ||
      value.permissions.some((row) => row.stamp !== stamp) || value.activeUmsRows !== 0) {
    throw new Error('DEV no coincide con las tres filas R-only y FCNR exacto.');
  }
}

function latestPreflightPath() {
  const files = fs.existsSync(evidenceDir) ? fs.readdirSync(evidenceDir)
    .filter((name) => /^preflight_.*\.json$/.test(name))
    .map((name) => ({ name, time: fs.statSync(path.join(evidenceDir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time) : [];
  if (!files.length || Date.now() - files[0].time > 30 * 60 * 1000) {
    throw new Error('Ejecuta --preflight; evidencia debe tener menos de 30 minutos.');
  }
  return path.join(evidenceDir, files[0].name);
}

function assertUnchangedSincePreflight(value) {
  const evidence = latestPreflightPath();
  const prior = JSON.parse(fs.readFileSync(evidence, 'utf8')).snapshot;
  for (const key of ['identity', 'front', 'module', 'groups', 'links', 'roleMembers', 'userMembers', 'userDetails', 'permissions', 'activeUmsRows']) {
    if (JSON.stringify(prior[key]) !== JSON.stringify(value[key])) {
      throw new Error(`El dato ${key} cambió desde el preflight; repetirlo.`);
    }
  }
  assertNoPermissions(value);
  return evidence;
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
  return (await pool.request().batch(migration)).recordset?.[0] ?? null;
}

function writeEvidence(step, stamp, body) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const suffix = (stamp ?? new Date().toISOString().replaceAll(':', '').replaceAll('.', '')).replaceAll(':', '');
  const output = path.join(evidenceDir, `${step}_${suffix}.json`);
  fs.writeFileSync(output, `${JSON.stringify(body, null, 2)}\n`);
  return output;
}

async function main() {
  await pool.connect();
  const before = await snapshot();
  assertStable(before);
  if (action === '--preflight') {
    const output = writeEvidence('preflight', null, {
      capturedAtUtc: new Date().toISOString(), action, target, snapshot: before,
    });
    assertNoPermissions(before);
    console.log(JSON.stringify({ ok: true, action, target, evidence: output, snapshot: before }, null, 2));
    return;
  }
  let preflightEvidence = null;
  if (['--ensayo', '--apply'].includes(action)) {
    preflightEvidence = assertUnchangedSincePreflight(before);
  }
  if (['--verify', '--rollback'].includes(action)) assertPermissionRows(before, stampArg);
  let stamp = stampArg;
  let migration = null;
  if (action === '--ensayo' || action === '--apply') {
    stamp = new Date().toISOString().slice(0, 19);
    migration = await executeMigration(action === '--apply' ? 'aplicar' : 'ensayo', stamp);
  } else if (action === '--rollback') {
    migration = await executeMigration('revertir', stamp);
  }
  const after = ['--ensayo', '--apply', '--rollback'].includes(action) ? await snapshot() : before;
  assertStable(after);
  if (action === '--apply' || action === '--verify') assertPermissionRows(after, stamp);
  if (action === '--ensayo' || action === '--rollback') assertNoPermissions(after);
  const output = writeEvidence(action.slice(2), stamp, {
    capturedAtUtc: new Date().toISOString(), action, target, preflightEvidence,
    migration, before, after,
  });
  console.log(JSON.stringify({ ok: true, action, target, preflightEvidence, migration, evidence: output, after }, null, 2));
}

main().catch((error) => {
  console.error(String(error?.message ?? error).replaceAll(env.DB_PASS, '[REDACTED]'));
  process.exitCode = 1;
}).finally(async () => {
  if (pool.connected) await pool.close();
});
