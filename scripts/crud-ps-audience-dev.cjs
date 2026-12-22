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
, rightsPS AS (
SELECT u.IDUSUARIO,u.IDROL,u.SUC,
 MAX(IIF(e.IDGRUPMOD_FRONT=0,1,0)) total,
 MAX(IIF(m.IDMODULO IS NOT NULL AND p.CAN_READ=1,1,0)) R,
 MAX(IIF(m.IDMODULO IS NOT NULL AND p.CAN_CREATE=1,1,0)) C,
 MAX(IIF(m.IDMODULO IS NOT NULL AND p.CAN_UPDATE=1,1,0)) U,
 MAX(IIF(m.IDMODULO IS NOT NULL AND p.CAN_DELETE=1,1,0)) D
FROM dbo.USUARIO u
LEFT JOIN efectivos e ON e.IDUSUARIO=u.IDUSUARIO
LEFT JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=e.IDGRUPMOD_FRONT AND g.ACTIVO=1
LEFT JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
LEFT JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT AND f.ACTIVO=1 AND f.CODIGO='PV_CAJAS'
LEFT JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMOD_FRONT=f.IDMOD_FRONT AND p.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT AND p.ACTIVO=1
LEFT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1
WHERE u.ESTATUS='ACTIVO'
GROUP BY u.IDUSUARIO,u.IDROL,u.SUC
)
SELECT r.IDROL,r.total,r.R,r.C,r.U,r.D,COUNT(DISTINCT r.IDUSUARIO) usuarios,
COUNT(DISTINCT a.IDUSUARIO) operadores, COUNT(a.IDLOG) eventos,
SUM(IIF(a.ACTION IN ('PS_FORM_DELETE','PS_TICKET_DELETE_LINE'),1,0)) bajas,
SUM(IIF(a.SUC<>r.SUC,1,0)) otraSucursal
FROM rightsPS r LEFT JOIN dbo.AUDIT_LOG a ON a.IDUSUARIO=r.IDUSUARIO AND a.MODULO='pago-servicios'
GROUP BY r.IDROL,r.total,r.R,r.C,r.U,r.D
HAVING COUNT(a.IDLOG)>0 OR r.total=1 OR r.R=1 ORDER BY r.IDROL`)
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




