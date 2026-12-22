/* Guarded DEV-only runner for DAT_CONS_CTAS read permission. */
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const envValues = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const target = { host: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', serverName: 'dd7842d7ba7e' };
const action = process.argv[2];
const stamp = '2026-12-19T06:19:26';
const sqlPath = path.join(__dirname, '2026-12-19_ctrl_ctas_crud_dev.sql');
const evidenceDir = path.join(root, 'outputs', 'ctrl_ctas_crud_dev_20261219');

if (!['--preflight', '--ensayo', '--apply', '--verify', '--rollback'].includes(action)) {
  console.error('Uso: node sql/2026-12-19_ctrl_ctas_crud_dev.cjs --preflight|--ensayo|--verify|--apply|--rollback');
  process.exit(2);
}
if (
  envValues.DB_HOST?.trim() !== target.host || Number(envValues.DB_PORT) !== target.port ||
  envValues.DB_NAME?.trim() !== target.database || !envValues.DB_USER || !envValues.DB_PASS
) {
  console.error('DB target mismatch; no se abrió conexión.');
  process.exit(2);
}

const pool = new sql.ConnectionPool({
  server: target.host, port: target.port, database: target.database,
  user: envValues.DB_USER, password: envValues.DB_PASS,
  connectionTimeout: 10000, requestTimeout: 120000,
  options: { encrypt: false, trustServerCertificate: true },
});

const identitySql = `
SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name,d.state_desc,d.is_read_only
FROM sys.databases d WHERE d.name=DB_NAME();`;
const snapshotSql = `
DECLARE @frontId int=(SELECT IDMOD_FRONT FROM dbo.MOD_FRONT WHERE CODIGO=N'DAT_CONS_CTAS' AND ACTIVO=1);
SELECT
 (SELECT COUNT(*) FROM dbo.MOD_FRONT WHERE IDMOD_FRONT=@frontId) AS front_rows,
 (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=3003 AND NOMBRE=N'JEFE CONTA' AND ACTIVO=1) AS active_group,
 (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_MOD WHERE IDGRUPMOD_FRONT=3003 AND IDMOD_FRONT=@frontId) AS linked_group,
 (SELECT COUNT(*) FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=3003 AND IDROL=3002 AND ACTIVO=1) AS role_link,
 (SELECT COUNT(*) FROM dbo.MODULO WHERE CODIGO=N'ctrl-ctas') AS module_rows,
 (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=3003 AND IDMOD_FRONT=@frontId) AS front_crud_rows,
 (SELECT COUNT(*) FROM dbo.USR_MOD_SUC WHERE MODULO=N'DAT_CONS_CTAS' AND ACTIVO=1) AS ums_rows,
 CONVERT(bigint,IDENT_CURRENT(N'dbo.MODULO')) AS module_identity_current,
 (SELECT MAX(IDMODULO) FROM dbo.MODULO) AS module_max_id;`;
const coverageSql = `
SELECT
 (SELECT COUNT(*) FROM dbo.MOD_FRONT WHERE ACTIVO=1) AS front_active,
 (SELECT COUNT(DISTINCT mf.IDMOD_FRONT) FROM dbo.MOD_FRONT mf JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDMOD_FRONT=mf.IDMOD_FRONT JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT WHERE mf.ACTIVO=1 AND g.ACTIVO=1) AS front_with_active_group,
 (SELECT COUNT(DISTINCT mf.IDMOD_FRONT) FROM dbo.MOD_FRONT mf JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMOD_FRONT=mf.IDMOD_FRONT JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO WHERE mf.ACTIVO=1 AND p.ACTIVO=1 AND g.ACTIVO=1 AND m.ACTIVO=1) AS front_with_active_crud;`;

async function main() {
  await pool.connect();
  const identity = (await pool.request().query(identitySql)).recordset[0];
  if (identity.server_name !== target.serverName || identity.database_name !== target.database || identity.state_desc !== 'ONLINE' || identity.is_read_only) {
    throw new Error('Connected database failed exact DEV identity guard.');
  }

  const before = (await pool.request().query(snapshotSql)).recordset[0];
  if (before.front_rows !== 1 || before.active_group !== 1 || before.linked_group !== 1 || before.role_link !== 1 || before.ums_rows !== 18) {
    throw new Error('Front/grupo/rol/UMS no coinciden con preflight DEV; se cancela.');
  }
  if (['--apply', '--ensayo'].includes(action) && (before.module_rows !== 0 || before.front_crud_rows !== 0)) {
    throw new Error('La preimagen Backend/CRUD cambió; conciliar antes de aplicar.');
  }
  if (action === '--verify' && (before.module_rows !== 1 || before.front_crud_rows !== 1)) {
    throw new Error('El postflight no encuentra módulo y permiso esperados.');
  }
  if (action === '--rollback' && (before.module_rows !== 1 || before.front_crud_rows !== 1)) {
    throw new Error('No existe lote completo para revertir; se cancela.');
  }

  if (!['--preflight', '--verify'].includes(action)) {
    const source = fs.readFileSync(sqlPath, 'utf8');
    const desiredMode = action === '--apply' ? 'aplicar' : action === '--ensayo' ? 'ensayo' : 'revertir';
    const migration = source
      .replace("DECLARE @modo nvarchar(10) = N'ensayo';", `DECLARE @modo nvarchar(10) = N'${desiredMode}';`)
      .replace("DECLARE @fecha nvarchar(30) = N'2026-12-19T06:19:26';", `DECLARE @fecha nvarchar(30) = N'${stamp}';`);
    const modeDeclaration = `DECLARE @modo nvarchar(10) = N'${desiredMode}';`;
    const stampDeclaration = `DECLARE @fecha nvarchar(30) = N'${stamp}';`;
    if (!migration.includes(modeDeclaration) || !migration.includes(stampDeclaration)) {
      throw new Error('No se pudo parametrizar el SQL de forma íntegra.');
    }
    await pool.request().batch(migration);
  }

  const after = (await pool.request().query(snapshotSql)).recordset[0];
  if (action === '--apply' && (after.module_rows !== 1 || after.front_crud_rows !== 1 || after.ums_rows !== 18)) {
    throw new Error('Postflight DEV no coincide con módulo R-only y UMS preservada.');
  }
  if (action === '--ensayo' && (after.module_rows !== 0 || after.front_crud_rows !== 0 || after.ums_rows !== 18)) {
    throw new Error('El ensayo no revirtió el módulo/permisos o alteró UMS.');
  }
  if (action === '--rollback' && (after.module_rows !== 0 || after.front_crud_rows !== 0 || after.ums_rows !== 18)) {
    throw new Error('Postflight reversa no coincide con preimagen esperada.');
  }
  const details = ['--apply', '--verify'].includes(action)
    ? (await pool.request().query(`
        SELECT m.IDMODULO,m.CODIGO,m.NOMBRE,p.IDGRUPMOD_FRONT,p.CAN_READ,p.CAN_CREATE,
               p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,p.FCNR
        FROM dbo.MODULO m JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMODULO=m.IDMODULO
        WHERE m.CODIGO=N'ctrl-ctas' ORDER BY p.IDGRUPMOD_FRONT;`)).recordset
    : [];
  if (['--apply', '--verify'].includes(action) && (
    details.length !== 1 || details.some(row =>
      row.CODIGO !== 'ctrl-ctas' || row.NOMBRE !== 'Control de Cuentas - Consulta' ||
      (row.ACTIVO !== true && row.ACTIVO !== 1) || (row.CAN_READ !== true && row.CAN_READ !== 1) ||
      (row.CAN_CREATE !== false && row.CAN_CREATE !== 0) || (row.CAN_UPDATE !== false && row.CAN_UPDATE !== 0) ||
      (row.CAN_DELETE !== false && row.CAN_DELETE !== 0) || new Date(row.FCNR).toISOString().slice(0, 19) !== stamp
    )
  )) throw new Error('Detalle postflight no coincide con R-only y sello.');

  const coverage = (await pool.request().query(coverageSql)).recordset[0];
  fs.mkdirSync(evidenceDir, { recursive: true });
  const evidence = { capturedAtUtc: new Date().toISOString(), action, target, identity, before, after, coverage, details };
  const output = path.join(evidenceDir, `${action.slice(2)}_${stamp.replaceAll(':', '')}.json`);
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ ok: true, action, target, before, after, coverage, details, evidence: output }, null, 2));
}

main().catch(error => {
  console.error(String(error?.message ?? error).replaceAll(envValues.DB_PASS, '[REDACTED]'));
  process.exitCode = 1;
}).finally(async () => {
  if (pool.connected) await pool.close();
});
