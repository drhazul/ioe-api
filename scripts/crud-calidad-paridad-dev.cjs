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
, calidad AS (
 SELECT r.IDROL, u.IDUSUARIO, 0 AS baseRol, e.IDGRUPMOD_FRONT gid
 FROM dbo.ROL r JOIN dbo.USUARIO u ON u.IDROL=r.IDROL AND u.ESTATUS='ACTIVO'
 LEFT JOIN efectivos e ON e.IDUSUARIO=u.IDUSUARIO
 WHERE UPPER(r.NOMBRE) LIKE '%CONTROL%' AND UPPER(r.NOMBRE) LIKE '%CALIDAD%'
 UNION ALL
 SELECT r.IDROL,NULL,1,x.IDGRUPMOD_FRONT FROM dbo.ROL r
 LEFT JOIN dbo.ROL_GRUPMOD_FRONT x ON x.IDROL=r.IDROL AND x.ACTIVO=1
 WHERE UPPER(r.NOMBRE) LIKE '%CONTROL%' AND UPPER(r.NOMBRE) LIKE '%CALIDAD%'
), derechos AS (
 SELECT c.IDROL,c.IDUSUARIO,c.baseRol,MAX(IIF(c.gid=0,1,0)) total,
 MAX(IIF(f.IDMOD_FRONT IS NULL,0,1)) menu,
 MAX(IIF(m.IDMODULO IS NOT NULL AND p.CAN_READ=1,1,0)) lectura,
 MAX(IIF(m.IDMODULO IS NOT NULL AND (p.CAN_CREATE=1 OR p.CAN_UPDATE=1 OR p.CAN_DELETE=1),1,0)) escritura
 FROM calidad c LEFT JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=c.gid AND g.ACTIVO=1
 LEFT JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
 LEFT JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT AND f.ACTIVO=1 AND f.CODIGO='DAT_JAO_ORD_ESTADO'
 LEFT JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMOD_FRONT=f.IDMOD_FRONT AND p.IDGRUPMOD_FRONT=c.gid AND p.ACTIVO=1
 LEFT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1 AND m.CODIGO='ordenes-trabajo'
 GROUP BY c.IDROL,c.IDUSUARIO,c.baseRol
)
SELECT IDROL,baseRol,total,menu,lectura,escritura,COUNT(*) cantidad FROM derechos GROUP BY IDROL,baseRol,total,menu,lectura,escritura`)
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




