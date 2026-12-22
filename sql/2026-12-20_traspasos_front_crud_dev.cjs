/* Guarded DEV-only CRUD grant for DAT_JAA_TRAS groups already linked to Front. */
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const target = {
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
};
const action = process.argv[2];
const rollbackStamp = process.argv[3];
const front = { id: 14, code: 'DAT_JAA_TRAS' };
const groups = [3, 13009];
const modules = [
  { id: 11, code: 'datart' },
  { id: 2026, code: 'jrq' },
  { id: 2041, code: 'traspasos-almacenes' },
];
const outputDir = path.join(root, 'outputs', 'traspasos_front_crud_dev_20261220');

if (!['--preflight', '--apply', '--verify', '--rollback'].includes(action)) {
  throw new Error('Uso: node sql/2026-12-20_traspasos_front_crud_dev.cjs --preflight|--apply|--verify <FCNR>|--rollback <FCNR>');
}
if (['--verify', '--rollback'].includes(action) && !rollbackStamp) {
  throw new Error('Verify/rollback requieren FCNR exacto entregado por --apply.');
}
if (
  env.DB_HOST?.trim() !== target.host || Number(env.DB_PORT) !== target.port ||
  env.DB_NAME?.trim() !== target.database || !env.DB_USER || !env.DB_PASS
) {
  throw new Error('DB target mismatch; no se abrió conexión.');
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

const identityQuery = `
SELECT @@SERVERNAME AS serverName, DB_NAME() AS databaseName,
       d.state_desc AS state, d.is_read_only AS isReadOnly
FROM sys.databases d WHERE d.name = DB_NAME();`;

async function inspect() {
  const identity = (await pool.request().query(identityQuery)).recordset[0];
  if (
    identity.serverName !== target.serverName || identity.databaseName !== target.database ||
    identity.state !== 'ONLINE' || identity.isReadOnly
  ) throw new Error('Conexión no coincide con la identidad exacta DEV; se cancela.');

  const frontRows = (await pool.request().query(`
    SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MOD_FRONT WHERE CODIGO = N'DAT_JAA_TRAS';`)).recordset;
  const moduleRows = (await pool.request().query(`
    SELECT IDMODULO AS id, CODIGO AS code, ACTIVO AS active
    FROM dbo.MODULO WHERE CODIGO IN (N'datart', N'jrq', N'traspasos-almacenes')
    ORDER BY CODIGO;`)).recordset;
  const groupRows = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS id, NOMBRE AS name, ACTIVO AS active
    FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN (3, 13009)
    ORDER BY IDGRUPMOD_FRONT;`)).recordset;
  const links = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId
    FROM dbo.GRUPMOD_FRONT_MOD
    WHERE IDMOD_FRONT = 14 AND IDGRUPMOD_FRONT IN (3, 13009)
    ORDER BY IDGRUPMOD_FRONT;`)).recordset;
  const permissions = (await pool.request().query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId, IDMODULO AS moduleId,
           CAN_READ AS canRead, CAN_CREATE AS canCreate, CAN_UPDATE AS canUpdate,
           CAN_DELETE AS canDelete, ACTIVO AS active, FCNR AS stamp
    FROM dbo.GRUPMOD_FRONT_PERM
    WHERE IDMOD_FRONT = 14 AND IDGRUPMOD_FRONT IN (3, 13009)
      AND IDMODULO IN (11, 2026, 2041)
    ORDER BY IDGRUPMOD_FRONT, IDMODULO;`)).recordset;
  const ums = (await pool.request().query(`
    SELECT COUNT_BIG(*) AS rows
    FROM dbo.USR_MOD_SUC WHERE MODULO = N'DAT_JAA_TRAS';`)).recordset[0];
  const membership = (await pool.request().query(`
    SELECT g.IDGRUPMOD_FRONT AS groupId,
      (SELECT COUNT_BIG(*) FROM dbo.ROL_GRUPMOD_FRONT r
       WHERE r.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND r.ACTIVO = 1) AS roleLinks,
      (SELECT COUNT_BIG(*) FROM dbo.USR_GRUPMOD_FRONT u
       WHERE u.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND u.ACTIVO = 1) AS directUserLinks
    FROM dbo.GRUPMOD_FRONT g WHERE g.IDGRUPMOD_FRONT IN (3, 13009)
    ORDER BY g.IDGRUPMOD_FRONT;`)).recordset;
  const schema = (await pool.request().query(`
    SELECT c.name AS columnName FROM sys.columns c
    WHERE c.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM');`)).recordset;
  const uniqueKeys = (await pool.request().query(`
    SELECT i.name AS indexName, ic.key_ordinal AS keyOrdinal, c.name AS columnName
    FROM sys.indexes i JOIN sys.index_columns ic
      ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.object_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM') AND i.is_unique = 1
      AND ic.is_included_column = 0
    ORDER BY i.name, ic.key_ordinal;`)).recordset;
  const triggers = (await pool.request().query(`
    SELECT name FROM sys.triggers
    WHERE parent_id = OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM') AND is_disabled = 0;`)).recordset;

  const expectedModules = new Map(modules.map((m) => [m.code, m.id]));
  if (
    frontRows.length !== 1 || Number(frontRows[0].id) !== front.id || frontRows[0].active !== true && frontRows[0].active !== 1 ||
    moduleRows.length !== modules.length || moduleRows.some((m) =>
      expectedModules.get(m.code) !== Number(m.id) || (m.active !== true && m.active !== 1)) ||
    groupRows.length !== groups.length || groupRows.some((g) =>
      !groups.includes(Number(g.id)) || (g.active !== true && g.active !== 1)) ||
    JSON.stringify(links.map((x) => [Number(x.groupId), Number(x.frontId)])) !== JSON.stringify([[3, 14], [13009, 14]])
  ) throw new Error('Catálogo, estado activo o vínculos Front/grupo cambiaron desde preflight.');

  const requiredColumns = [
    'IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO', 'CAN_READ', 'CAN_CREATE',
    'CAN_UPDATE', 'CAN_DELETE', 'ACTIVO', 'FCNR',
  ];
  const columnNames = new Set(schema.map((x) => x.columnName));
  const keyMap = new Map();
  for (const row of uniqueKeys) {
    const list = keyMap.get(row.indexName) ?? [];
    list[Number(row.keyOrdinal) - 1] = row.columnName;
    keyMap.set(row.indexName, list);
  }
  const hasExpectedKey = [...keyMap.values()].some((cols) =>
    JSON.stringify(cols) === JSON.stringify(['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO']),
  );
  if (requiredColumns.some((name) => !columnNames.has(name)) || !hasExpectedKey || triggers.length > 0) {
    throw new Error('Esquema, clave única o triggers cambiaron; se cancela.');
  }

  return {
    identity,
    front: frontRows[0],
    modules: moduleRows,
    groups: groupRows,
    links,
    permissions,
    umsRows: Number(ums.rows),
    membership,
    schema: { requiredColumns, hasExpectedKey, triggers },
  };
}

function assertEmpty(snapshot) {
  if (snapshot.permissions.length !== 0) {
    throw new Error('Ya existen pares CRUD de DAT_JAA_TRAS; no sobrescribir permisos.');
  }
}

function assertExact(snapshot, stamp) {
  const expected = new Set(groups.flatMap((groupId) => modules.map((m) => `${groupId}:${m.id}`)));
  if (
    snapshot.permissions.length !== expected.size ||
    snapshot.permissions.some((row) => {
      const key = `${Number(row.groupId)}:${Number(row.moduleId)}`;
      let actualStamp;
      try { actualStamp = new Date(row.stamp).toISOString().slice(0, 19); } catch { actualStamp = ''; }
      return !expected.has(key) || Number(row.frontId) !== front.id ||
        Number(row.canRead) !== 1 || Number(row.canCreate) !== 1 ||
        Number(row.canUpdate) !== 1 || Number(row.canDelete) !== 1 ||
        Number(row.active) !== 1 || actualStamp !== stamp;
    })
  ) throw new Error('Postflight CRUD no coincide con R/C/U/D activo y sello exacto.');
}

async function apply(stamp) {
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = new sql.Request(tx);
    request.input('stamp', sql.VarChar(19), stamp);
    await request.query(`
      IF EXISTS (
        SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
        WHERE IDMOD_FRONT = 14 AND IDGRUPMOD_FRONT IN (3, 13009)
          AND IDMODULO IN (11, 2026, 2041)
      ) THROW 51000, 'DAT_JAA_TRAS CRUD ya tiene filas; abortar sin sobrescribir.', 1;

      INSERT INTO dbo.GRUPMOD_FRONT_PERM
        (IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO, CAN_READ, CAN_CREATE,
         CAN_UPDATE, CAN_DELETE, ACTIVO, FCNR)
      SELECT x.IDGRUPMOD_FRONT, 14, x.IDMODULO, 1, 1, 1, 1, 1,
             CONVERT(datetime2(0), @stamp, 126)
      FROM (VALUES
        (3, 11), (3, 2026), (3, 2041),
        (13009, 11), (13009, 2026), (13009, 2041)
      ) x(IDGRUPMOD_FRONT, IDMODULO);

      IF @@ROWCOUNT <> 6 THROW 51001, 'No se insertaron seis permisos esperados.', 1;`);
    await tx.commit();
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

async function rollback(stamp) {
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = new sql.Request(tx);
    request.input('stamp', sql.VarChar(19), stamp);
    const result = await request.query(`
      DELETE FROM dbo.GRUPMOD_FRONT_PERM
      WHERE IDMOD_FRONT = 14 AND IDGRUPMOD_FRONT IN (3, 13009)
        AND IDMODULO IN (11, 2026, 2041)
        AND CAN_READ = 1 AND CAN_CREATE = 1 AND CAN_UPDATE = 1 AND CAN_DELETE = 1
        AND ACTIVO = 1 AND FCNR = CONVERT(datetime2(0), @stamp, 126);
      SELECT @@ROWCOUNT AS deletedRows;`);
    if (Number(result.recordset[0].deletedRows) !== 6) {
      throw new Error('Reversa no eliminó exactamente seis filas; revisar transacción.');
    }
    await tx.commit();
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

async function main() {
  await pool.connect();
  const before = await inspect();
  let stamp = rollbackStamp ?? null;
  if (action === '--apply') {
    assertEmpty(before);
    stamp = new Date().toISOString().slice(0, 19);
    await apply(stamp);
  } else if (action === '--verify') {
    assertExact(before, rollbackStamp);
  } else if (action === '--rollback') {
    assertExact(before, rollbackStamp);
    await rollback(rollbackStamp);
  }
  const after = ['--apply', '--rollback'].includes(action) ? await inspect() : before;
  if (action === '--apply') assertExact(after, stamp);
  if (action === '--rollback') assertEmpty(after);

  fs.mkdirSync(outputDir, { recursive: true });
  const evidence = { capturedAtUtc: new Date().toISOString(), action, target, stamp, before, after };
  const file = path.join(outputDir, `${action.slice(2)}_${new Date().toISOString().replaceAll(':', '').replaceAll('-', '')}.json`);
  fs.writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, action, stamp, target, before, after, evidence: file }, null, 2));
}

main()
  .catch((error) => {
    const message = String(error?.message ?? error).replaceAll(env.DB_PASS, '[REDACTED]');
    console.error(message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (pool.connected) await pool.close();
  });
