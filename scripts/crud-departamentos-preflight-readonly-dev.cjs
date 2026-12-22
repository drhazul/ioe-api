const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');

const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') {
  throw new Error('Destino DEV incorrecto');
}
const pool = new sql.ConnectionPool({
  server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO',
  user: env.DB_USER, password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000,
});
async function read(query) {
  if (!/^\s*SELECT\b/i.test(query)) throw new Error('Solo SELECT');
  return (await pool.request().query(query)).recordset;
}
async function main() {
  await pool.connect();
  const identity = (await read('SELECT DB_NAME() db, @@SERVERNAME servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const users = await read("SELECT IDUSUARIO, IDROL, SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO' AND IDROL=2 ORDER BY IDUSUARIO");
  const direct = await read("SELECT a.IDUSUARIO,a.IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT a JOIN dbo.USUARIO u ON u.IDUSUARIO=a.IDUSUARIO WHERE u.ESTATUS='ACTIVO' AND u.IDROL=2 AND a.ACTIVO=1 ORDER BY a.IDUSUARIO,a.IDGRUPMOD_FRONT");
  const roleGroups = await read('SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=2 AND ACTIVO=1 ORDER BY IDGRUPMOD_FRONT');
  const groups = await read('SELECT IDGRUPMOD_FRONT,NOMBRE,ACTIVO FROM dbo.GRUPMOD_FRONT ORDER BY IDGRUPMOD_FRONT');
  const fronts = await read("SELECT IDMOD_FRONT,CODIGO,NOMBRE,ACTIVO FROM dbo.MOD_FRONT WHERE UPPER(LTRIM(RTRIM(CODIGO))) IN ('DEPARTAMENTOS','SYS_DAT_MAE','USUARIOS')");
  const backends = await read("SELECT IDMODULO,CODIGO,NOMBRE,ACTIVO FROM dbo.MODULO WHERE LOWER(LTRIM(RTRIM(CODIGO)))='deptos'");
  const legacy = await read("SELECT p.IDROL,p.IDGRUP_MODULO,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO FROM dbo.ROL_GRUP_MODULO_PERM p JOIN dbo.GRUPMOD_MODULO gm ON gm.IDGRUP_MODULO=p.IDGRUP_MODULO JOIN dbo.MODULO m ON m.IDMODULO=gm.IDMODULO WHERE p.IDROL=2 AND LOWER(LTRIM(RTRIM(m.CODIGO)))='deptos'");
  const groupThreeAudience = await read("SELECT u.IDUSUARIO,u.IDROL,u.SUC,CASE WHEN EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT x WHERE x.IDUSUARIO=u.IDUSUARIO AND x.ACTIVO=1) THEN 'usuario' ELSE 'rol' END AS origen FROM dbo.USUARIO u WHERE u.ESTATUS='ACTIVO' AND (EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT x WHERE x.IDUSUARIO=u.IDUSUARIO AND x.ACTIVO=1 AND x.IDGRUPMOD_FRONT=3) OR (NOT EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT x WHERE x.IDUSUARIO=u.IDUSUARIO AND x.ACTIVO=1) AND EXISTS(SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT r WHERE r.IDROL=u.IDROL AND r.ACTIVO=1 AND r.IDGRUPMOD_FRONT=3))) ORDER BY u.IDUSUARIO");
  const result = { identity, utc: new Date().toISOString(), users, direct, roleGroups, groupThreeAudience, groups, fronts, backends, legacy,
    limitations: 'SELECT exclusivamente; no verifica JWT ni consumidores externos. Las asignaciones individuales activas sustituyen las de rol.' };
  const filename = path.join(root, 'outputs', `crud_departamentos_preflight_${Date.now()}.json`);
  fs.writeFileSync(filename, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify({ ...result, evidence: filename }) + '\n');
}
main().catch(e => { process.stderr.write(e.message + '\n'); process.exitCode = 1; }).finally(() => pool.close());
