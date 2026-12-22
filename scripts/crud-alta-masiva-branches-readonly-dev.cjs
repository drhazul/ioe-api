const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function select(text) { if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT'); return (await pool.request().query(text)).recordset; }
async function main() {
  await pool.connect();
  const identity = (await select('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const usage = await select(`SELECT u.USERNAME,u.SUC AS suc_propia,t.SUC,COUNT_BIG(*) AS filas,COUNT(DISTINCT t.BatchId) AS lotes
    FROM dbo.AUDIT_LOG a JOIN dbo.USUARIO u ON u.IDUSUARIO=a.IDUSUARIO
    JOIN dbo.JA_NVO_ART_CON t ON t.BatchId=TRY_CONVERT(uniqueidentifier,CASE WHEN ISJSON(a.METADATA_JSON)=1 THEN JSON_VALUE(a.METADATA_JSON,'$.body.batchId') ELSE NULL END)
    WHERE a.MODULO='articulos' AND a.ACTION='POST' AND u.ESTATUS='ACTIVO' AND t.Status='COMMITTED'
    AND CASE WHEN ISJSON(a.METADATA_JSON)=1 THEN JSON_VALUE(a.METADATA_JSON,'$.url') ELSE NULL END='/articulos/alta-masiva/commit'
    GROUP BY u.USERNAME,u.SUC,t.SUC ORDER BY u.USERNAME,t.SUC`);
  const scopes = await select("SELECT USUARIO,SUC FROM dbo.USR_MOD_SUC WHERE MODULO='DAT_JAA_CAT' AND ACTIVO=1 ORDER BY USUARIO,SUC");
  const otherScopes = await select("SELECT MODULO,SUC FROM dbo.USR_MOD_SUC WHERE USUARIO='udf01ja04' AND ACTIVO=1 ORDER BY MODULO,SUC");
  const result = { identity, utc: new Date().toISOString(), usage, scopes, otherScopes, limitations: 'Solo lotes COMMITTED aún presentes y enlazables por AUDIT_LOG; auditoría puede ser incompleta, no demuestra permisos vigentes.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_alta_masiva_branches_readonly_dev_v2.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
