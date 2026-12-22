const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const env = require('dotenv').parse(fs.readFileSync(path.resolve(__dirname, '../.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function select(text) {
  if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT');
  return (await pool.request().query(text)).recordset;
}
async function main() {
  await pool.connect();
  const identity = (await select('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const permissions = await select(`SELECT p.IDGRUPMOD_FRONT, g.NOMBRE AS grupo, f.CODIGO AS front, m.CODIGO AS backend, p.CAN_READ, p.CAN_CREATE, p.CAN_UPDATE, p.CAN_DELETE, p.ACTIVO
    FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
    WHERE p.IDGRUPMOD_FRONT IN (2,4003,12006,13008) AND f.CODIGO='DAT_JAA_CAT'`);
  const audit = await select(`SELECT ACTION, CASE WHEN ISJSON(METADATA_JSON)=1 AND JSON_VALUE(METADATA_JSON,'$.url') LIKE '%massive-upload%' THEN 'massive-upload' ELSE 'individual-or-unknown' END AS tipo,
    COUNT_BIG(*) AS eventos, MIN(FCNR) AS primero, MAX(FCNR) AS ultimo FROM dbo.AUDIT_LOG
    WHERE MODULO='datart' AND IDUSUARIO=5003 AND ACTION IN ('POST','PATCH','DELETE')
    GROUP BY ACTION, CASE WHEN ISJSON(METADATA_JSON)=1 AND JSON_VALUE(METADATA_JSON,'$.url') LIKE '%massive-upload%' THEN 'massive-upload' ELSE 'individual-or-unknown' END`);
  const staging = await select("SELECT ESTADO,COUNT_BIG(*) AS registros,COUNT(DISTINCT LOTE_ID) AS lotes,MIN(CREADO_EN) AS primero,MAX(CREADO_EN) AS ultimo FROM dbo.DAT_ART_MASIVA_TMP WHERE UPPER(LTRIM(RTRIM(USUARIO_CARGA)))='5001' GROUP BY ESTADO");
  const branches = await select("SELECT SUC,COUNT_BIG(*) AS procesados FROM dbo.DAT_ART_MASIVA_TMP WHERE UPPER(LTRIM(RTRIM(USUARIO_CARGA)))='5001' AND ESTADO='PROCESADO' GROUP BY SUC");
  const audience = await select(`SELECT u.IDUSUARIO,u.USERNAME,u.SUC FROM dbo.USUARIO u WHERE u.ESTATUS='ACTIVO' AND (
    EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1 AND ug.IDGRUPMOD_FRONT=12006)
    OR (NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1)
    AND EXISTS (SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rg WHERE rg.IDROL=u.IDROL AND rg.ACTIVO=1 AND rg.IDGRUPMOD_FRONT=12006)))`);
  const assigned = await select("SELECT SUC,ACTIVO FROM dbo.USR_MOD_SUC WHERE UPPER(LTRIM(RTRIM(USUARIO)))='5001' AND UPPER(LTRIM(RTRIM(MODULO)))='DAT_JAA_CAT'");
  const otherScopes = await select("SELECT MODULO,SUC FROM dbo.USR_MOD_SUC WHERE UPPER(LTRIM(RTRIM(USUARIO)))='5001' AND ACTIVO=1 ORDER BY MODULO,SUC");
  const result = { identity, utc: new Date().toISOString(), permissions, audit, staging, branches, audience, assigned, otherScopes, limitations: 'Auditoria puede ser incompleta; staging PROCESADO y asignaciones de otros módulos no acreditan autorización para DAT_JAA_CAT. No se modificaron datos.' };
  fs.writeFileSync(path.resolve(__dirname, '../outputs/crud_datart_5001_readonly_dev_v3.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
