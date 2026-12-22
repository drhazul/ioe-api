const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const action = process.argv[2];
if (!['--ensayo', '--apply', '--rollback'].includes(action)) throw new Error('Uso: --ensayo, --apply o --rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
const dir = path.join(root, 'outputs', 'crud_datart_udf01ja04_sucursales_dev_20261219');
const expected = ['000', 'DF01', 'DF04', 'DF05', 'DF06', 'DF14', 'DF16'];
const select = `SELECT MODULO,USUARIO,SUC,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.USR_MOD_SUC WITH (UPDLOCK,HOLDLOCK) WHERE MODULO='DAT_JAA_CAT' AND USUARIO='udf01ja04' ORDER BY SUC`;
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  fs.mkdirSync(dir, { recursive: true });
  const evidence = path.join(dir, `postflight_${action.slice(2)}.json`);
  if (fs.existsSync(evidence)) throw new Error('Acción ya registrada');
  if (action === '--apply' && !fs.existsSync(path.join(dir, 'postflight_ensayo.json'))) throw new Error('Falta ensayo previo');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = () => new sql.Request(tx);
    const before = (await request().query(select)).recordset;
    const checks = (await request().query(`SELECT IDUSUARIO FROM dbo.USUARIO WITH (HOLDLOCK) WHERE IDUSUARIO=1003 AND USERNAME='udf01ja04' AND ESTATUS='ACTIVO';
      SELECT s.SUC FROM dbo.DAT_SUC s WITH (HOLDLOCK) WHERE s.SUC IN ('000','DF01','DF04','DF05','DF06','DF14','DF16')
      AND (s.SUC='000' OR EXISTS (SELECT 1 FROM dbo.USR_MOD_SUC u WITH (HOLDLOCK) WHERE u.USUARIO='udf01ja04' AND u.MODULO='DAT_JAA_MERM' AND u.SUC=s.SUC AND u.ACTIVO=1))
      AND EXISTS (SELECT 1 FROM dbo.AUDIT_LOG a WITH (HOLDLOCK) JOIN dbo.JA_NVO_ART_CON t WITH (HOLDLOCK) ON t.BatchId=TRY_CONVERT(uniqueidentifier,CASE WHEN ISJSON(a.METADATA_JSON)=1 THEN JSON_VALUE(a.METADATA_JSON,'$.body.batchId') ELSE NULL END)
        WHERE a.IDUSUARIO=1003 AND a.MODULO='articulos' AND a.ACTION='POST' AND t.Status='COMMITTED' AND t.SUC=s.SUC
        AND CASE WHEN ISJSON(a.METADATA_JSON)=1 THEN JSON_VALUE(a.METADATA_JSON,'$.url') ELSE NULL END='/articulos/alta-masiva/commit') ORDER BY s.SUC;
      SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.USR_MOD_SUC') AND is_disabled=0;
      SELECT COUNT(*) AS total FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID('dbo.USR_MOD_SUC') AND is_disabled=0 AND is_not_trusted=0;`)).recordsets;
    if (checks[0].length !== 1 || JSON.stringify(checks[1].map((r) => r.SUC)) !== JSON.stringify(expected) || checks[2].length !== 0 || checks[3][0].total !== 2) throw new Error('Precondiciones cambiaron');
    if (action === '--rollback') {
      const applied = JSON.parse(fs.readFileSync(path.join(dir, 'postflight_apply.json'), 'utf8'));
      if (JSON.stringify(before) !== JSON.stringify(applied.after)) throw new Error('Asignaciones cambiaron; reversa rechazada');
    } else if (before.length) throw new Error('Existen asignaciones de catálogo; no sobrescribir');
    fs.writeFileSync(path.join(dir, `preimagen_${action.slice(2)}.json`), JSON.stringify({ identity, utc: new Date().toISOString(), before, expected }, null, 2) + '\n', { flag: 'wx' });
    const result = action === '--rollback'
      ? await request().query("DELETE FROM dbo.USR_MOD_SUC WHERE MODULO='DAT_JAA_CAT' AND USUARIO='udf01ja04' AND SUC IN ('000','DF01','DF04','DF05','DF06','DF14','DF16')")
      : await request().query("INSERT INTO dbo.USR_MOD_SUC (MODULO,USUARIO,SUC,ACTIVO) SELECT 'DAT_JAA_CAT','udf01ja04',SUC,1 FROM dbo.DAT_SUC WHERE SUC IN ('000','DF01','DF04','DF05','DF06','DF14','DF16')");
    if (result.rowsAffected[0] !== 7) throw new Error('No se modificaron siete filas');
    const during = (await request().query(select)).recordset;
    if (action === '--rollback' ? during.length !== 0 : JSON.stringify(during.map((r) => r.SUC)) !== JSON.stringify(expected) || during.some((r) => !r.ACTIVO)) throw new Error('Postcondición incorrecta');
    if (action === '--ensayo') await tx.rollback(); else await tx.commit();
    const after = (await pool.request().query(select.replace(' WITH (UPDLOCK,HOLDLOCK)', ''))).recordset;
    if (JSON.stringify(after) !== JSON.stringify(action === '--ensayo' ? before : during)) throw new Error('Postflight no coincide');
    fs.writeFileSync(evidence, JSON.stringify({ identity, utc: new Date().toISOString(), action, after }, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ identity, action, count: after.length, branches: after.map((r) => r.SUC) }) + '\n');
  } catch (e) { try { await tx.rollback(); } catch (_) {} throw e; }
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
