const fs = require('node:fs'),
  path = require('node:path'),
  sql = require('mssql');
const root = path.resolve(__dirname, '..'),
  env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO'
)
  throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  requestTimeout: 30000,
});
async function main() {
  await pool.connect();
  const identity = (
    await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')
  ).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e')
    throw Error('Identidad DEV incorrecta');
  const rows = (
    await pool.request().query(`
WITH efectivos AS (
SELECT u.IDUSUARIO,d.IDGRUPMOD_FRONT FROM dbo.USUARIO u JOIN dbo.USR_GRUPMOD_FRONT d ON d.IDUSUARIO=u.IDUSUARIO AND d.ACTIVO=1 WHERE u.ESTATUS='ACTIVO'
UNION
SELECT u.IDUSUARIO,r.IDGRUPMOD_FRONT FROM dbo.USUARIO u JOIN dbo.ROL_GRUPMOD_FRONT r ON r.IDROL=u.IDROL AND r.ACTIVO=1 WHERE u.ESTATUS='ACTIVO' AND NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT d WHERE d.IDUSUARIO=u.IDUSUARIO AND d.ACTIVO=1)
)
SELECT COUNT(*) activos_rol_cero, COUNT(t.IDUSUARIO) con_grupo_cero, COUNT(*)-COUNT(t.IDUSUARIO) solo_implicito
FROM dbo.USUARIO u LEFT JOIN efectivos t ON t.IDUSUARIO=u.IDUSUARIO AND t.IDGRUPMOD_FRONT=0
WHERE u.ESTATUS='ACTIVO' AND u.IDROL=0`)
  ).recordset;
  console.log(
    JSON.stringify({ identity, utc: new Date().toISOString(), rows }),
  );
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.close());



