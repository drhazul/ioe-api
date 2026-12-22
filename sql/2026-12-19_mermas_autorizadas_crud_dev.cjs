/* Development-only guarded runner for Mermas Autorizadas group CRUD. */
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
const stamp = '2026-12-19T06:04:44';
const sqlPath = path.join(__dirname, '2026-12-18_mermas_autorizadas_crud_dev.sql');
const evidenceDir = path.join(root, 'outputs', 'mermas_autorizadas_crud_dev_20261219');

if (!['--apply', '--rollback', '--preflight', '--verify'].includes(action)) {
  console.error('Uso: node sql/2026-12-19_mermas_autorizadas_crud_dev.cjs --preflight|--verify|--apply|--rollback');
  process.exit(2);
}
if (
  env.DB_HOST?.trim() !== target.host ||
  Number(env.DB_PORT) !== target.port ||
  env.DB_NAME?.trim() !== target.database ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  console.error('DB target mismatch; no se abrió conexión.');
  process.exit(2);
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

const identitySql = `
SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name,
       d.state_desc, d.is_read_only
FROM sys.databases d WHERE d.name = DB_NAME();`;

const snapshotSql = `
DECLARE @frontId int = (SELECT IDMOD_FRONT FROM dbo.MOD_FRONT WHERE CODIGO=N'DAT_JAO_MERMA_AUTORIZADAS' AND ACTIVO=1);
SELECT
  (SELECT COUNT(*) FROM dbo.MOD_FRONT WHERE IDMOD_FRONT=@frontId) AS front_rows,
  (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN (3,7003) AND ACTIVO=1) AS active_groups,
  (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_MOD WHERE IDMOD_FRONT=@frontId AND IDGRUPMOD_FRONT IN (3,7003)) AS linked_groups,
  (SELECT COUNT(*) FROM dbo.MODULO WHERE CODIGO=N'mermas-autorizadas') AS module_rows,
  (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=@frontId AND IDGRUPMOD_FRONT IN (3,7003)) AS front_crud_rows,
  (SELECT COUNT(*) FROM dbo.USR_MOD_SUC WHERE MODULO=N'DAT_JAO_MERMA_AUTORIZADAS' AND ACTIVO=1) AS ums_rows;`;

const coverageSql = `
SELECT
  (SELECT COUNT(*) FROM dbo.MOD_FRONT WHERE ACTIVO=1) AS front_active,
  (SELECT COUNT(DISTINCT mf.IDMOD_FRONT)
   FROM dbo.MOD_FRONT mf JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDMOD_FRONT=mf.IDMOD_FRONT
   JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT
   WHERE mf.ACTIVO=1 AND g.ACTIVO=1) AS front_with_active_group,
  (SELECT COUNT(DISTINCT mf.IDMOD_FRONT)
   FROM dbo.MOD_FRONT mf JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMOD_FRONT=mf.IDMOD_FRONT
   JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT
   JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
   WHERE mf.ACTIVO=1 AND p.ACTIVO=1 AND g.ACTIVO=1 AND m.ACTIVO=1) AS front_with_active_crud;`;

async function main() {
  await pool.connect();
  const identity = (await pool.request().query(identitySql)).recordset[0];
  if (
    identity.server_name !== target.serverName ||
    identity.database_name !== target.database ||
    identity.state_desc !== 'ONLINE' ||
    identity.is_read_only
  ) throw new Error('Connected database failed exact DEV identity guard.');

  const before = (await pool.request().query(snapshotSql)).recordset[0];
  if (before.front_rows !== 1 || before.active_groups !== 2 || before.linked_groups !== 2) {
    throw new Error('Front/grupos no coinciden con preflight DEV; se cancela.');
  }
  if (action === '--apply' && (before.module_rows !== 0 || before.front_crud_rows !== 0)) {
    throw new Error('La preimagen CRUD ya cambió; conciliar antes de aplicar.');
  }
  if (action === '--verify' && (before.module_rows !== 1 || before.front_crud_rows !== 2 || before.ums_rows !== 0)) {
    throw new Error('Postflight CRUD DEV no coincide con módulo R-only esperado.');
  }
  if (action === '--rollback' && (before.module_rows !== 1 || before.front_crud_rows !== 2)) {
    throw new Error('No existe lote completo para revertir; se cancela.');
  }

  let migration = null;
  if (!['--preflight', '--verify'].includes(action)) {
    const source = fs.readFileSync(sqlPath, 'utf8');
    const desiredMode = action === '--apply' ? 'aplicar' : 'revertir';
    migration = source
      .replace("DECLARE @modo nvarchar(10) = N'ensayo';", `DECLARE @modo nvarchar(10) = N'${desiredMode}';`)
      .replace("DECLARE @fecha nvarchar(30) = N'2026-12-18T23:55:00';", `DECLARE @fecha nvarchar(30) = N'${stamp}';`);
    if (migration === source || !migration.includes(`N'${desiredMode}'`) || !migration.includes(`N'${stamp}'`)) {
      throw new Error('No se pudo parametrizar el SQL de forma íntegra.');
    }
    await pool.request().batch(migration);
  }

  const after = (await pool.request().query(snapshotSql)).recordset[0];
  const coverage = (await pool.request().query(coverageSql)).recordset[0];
  if (action === '--apply' && (after.module_rows !== 1 || after.front_crud_rows !== 2 || after.ums_rows !== 0)) {
    throw new Error('Postflight DEV no coincide con módulo R-only esperado.');
  }
  if (action === '--rollback' && (after.module_rows !== 0 || after.front_crud_rows !== 0 || after.ums_rows !== 0)) {
    throw new Error('Postflight reversa no coincide con preimagen esperada.');
  }

  const details = ['--apply', '--verify'].includes(action)
    ? (await pool.request().query(`
        SELECT m.IDMODULO, m.CODIGO, m.NOMBRE, p.IDGRUPMOD_FRONT,
               p.CAN_READ, p.CAN_CREATE, p.CAN_UPDATE, p.CAN_DELETE, p.ACTIVO, p.FCNR
        FROM dbo.MODULO m JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMODULO=m.IDMODULO
        WHERE m.CODIGO=N'mermas-autorizadas' ORDER BY p.IDGRUPMOD_FRONT;`)).recordset
    : [];
  if (['--apply', '--verify'].includes(action) && (
    details.length !== 2 || details.some(row =>
      row.CODIGO !== 'mermas-autorizadas' || row.NOMBRE !== 'Mermas Autorizadas' ||
      row.ACTIVO !== true && row.ACTIVO !== 1 || row.CAN_READ !== true && row.CAN_READ !== 1 ||
      row.CAN_CREATE !== false && row.CAN_CREATE !== 0 || row.CAN_UPDATE !== false && row.CAN_UPDATE !== 0 ||
      row.CAN_DELETE !== false && row.CAN_DELETE !== 0 || row.FCNR?.toISOString?.().slice(0, 19) !== stamp
    )
  )) throw new Error('Detalle postflight CRUD no coincide con R-only y sello de lote.');

  fs.mkdirSync(evidenceDir, { recursive: true });
  const evidence = {
    capturedAtUtc: new Date().toISOString(),
    action,
    target,
    identity,
    before,
    after,
    coverage,
    details,
  };
  const output = path.join(evidenceDir, `${action.slice(2)}_${stamp.replaceAll(':', '')}.json`);
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, action, target, before, after, coverage, details, evidence: output }, null, 2));
}

main()
  .catch(error => {
    const safeMessage = String(error?.message ?? error).replaceAll(env.DB_PASS, '[REDACTED]');
    console.error(safeMessage);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (pool.connected) await pool.close();
  });
