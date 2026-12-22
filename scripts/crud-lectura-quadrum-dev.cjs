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
, lectura AS (
SELECT e.IDUSUARIO,MAX(IIF(e.IDGRUPMOD_FRONT=0,1,0)) total,
MAX(IIF(f.CODIGO='FACTURA_QUADRUM' AND m.CODIGO='cfdi',1,0)) quadrum,
MAX(IIF(f.CODIGO='FACTURA_VIEW' AND m.CODIGO='facturacion',1,0)) vista,
MAX(IIF(f.CODIGO='FACTURA' AND m.CODIGO='facturacion',1,0)) factura
FROM efectivos e LEFT JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=e.IDGRUPMOD_FRONT AND g.ACTIVO=1
LEFT JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
LEFT JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT AND f.ACTIVO=1
LEFT JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT AND p.IDMOD_FRONT=f.IDMOD_FRONT AND p.ACTIVO=1 AND p.CAN_READ=1
LEFT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1
GROUP BY e.IDUSUARIO)
SELECT total,quadrum,vista,factura,COUNT(*) usuarios FROM lectura WHERE total=1 OR quadrum=1 GROUP BY total,quadrum,vista,factura`)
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


