// Read-only DEV audit of explicit Front access-total assignments.
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');

const env = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', '.env')));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO'
) {
  throw new Error('Destino DEV incorrecto');
}

const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
});

async function main() {
  await pool.connect();
  const identity = (await pool.request().query(
    'SELECT DB_NAME() AS db, @@SERVERNAME AS serverName',
  )).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.serverName !== 'dd7842d7ba7e') {
    throw new Error('Identidad DEV incorrecta');
  }

  const counts = (await pool.request().query(`
    WITH ActiveUsers AS (
      SELECT u.IDUSUARIO, u.IDROL,
        CASE
          WHEN EXISTS (
            SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug
            WHERE ug.IDUSUARIO = u.IDUSUARIO
              AND ug.ACTIVO = 1 AND ug.IDGRUPMOD_FRONT = 0
          ) THEN 1
          WHEN NOT EXISTS (
            SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug
            WHERE ug.IDUSUARIO = u.IDUSUARIO AND ug.ACTIVO = 1
          ) AND EXISTS (
            SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rg
            WHERE rg.IDROL = u.IDROL
              AND rg.ACTIVO = 1 AND rg.IDGRUPMOD_FRONT = 0
          ) THEN 1
          ELSE 0
        END AS accessTotal
      FROM dbo.USUARIO u
      WHERE u.ESTATUS = N'ACTIVO'
    )
    SELECT COUNT(*) AS activeUsers,
      SUM(CASE WHEN accessTotal = 1 THEN 1 ELSE 0 END) AS accessTotalUsers,
      SUM(CASE WHEN IDROL = 1 THEN 1 ELSE 0 END) AS adminRole1Users,
      SUM(CASE WHEN IDROL = 1 AND accessTotal = 1 THEN 1 ELSE 0 END) AS adminRole1WithTotal,
      SUM(CASE WHEN IDROL = 1 AND accessTotal = 0 THEN 1 ELSE 0 END) AS adminRole1WithoutTotal
    FROM ActiveUsers
  `)).recordset[0];

  const fronts = (await pool.request().query(
    "SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active FROM dbo.MOD_FRONT WHERE UPPER(LTRIM(RTRIM(CODIGO))) = N'ADMIN_CATALOGOS_FISCALES'",
  )).recordset;
  const backends = (await pool.request().query(
    "SELECT CODIGO AS code, ACTIVO AS active FROM dbo.MODULO WHERE CODIGO IN (N'datcatreg', N'datcatuso') ORDER BY CODIGO",
  )).recordset;

  console.log(JSON.stringify({ identity, counts, fronts, backends, readOnly: true }, null, 2));
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
