const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) {
  throw new Error('Configuración no coincide con desarrollo autorizado');
}
const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  connectionTimeout: 10000,
  requestTimeout: 30000,
});

async function main() {
  await pool.connect();
  const identity = (await pool.request().query(
    'SELECT DB_NAME() AS db, @@SERVERNAME AS servidor, DATABASEPROPERTYEX(DB_NAME(), \'Status\') AS estado',
  )).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e' || identity.estado !== 'ONLINE') {
    throw new Error('Identidad o estado DEV no coincide');
  }
  const result = (await pool.request().query(`
    WITH codigos(MODULO) AS (
      SELECT MODULO FROM (VALUES
        ('DAT_JAO_INSUMO'),
        ('DAT_JAO_INSUMO_BISELADO'),
        ('DAT_JAO_INSUMO_MAQUILADO')
      ) AS v(MODULO)
    )
    SELECT c.MODULO,
      COUNT_BIG(u.USUARIO) AS totalRows,
      SUM(CASE WHEN u.ACTIVO=1 THEN CONVERT(bigint,1) ELSE CONVERT(bigint,0) END) AS activeRows
    FROM codigos c
    LEFT JOIN dbo.USR_MOD_SUC u
      ON UPPER(LTRIM(RTRIM(u.MODULO)))=c.MODULO
    GROUP BY c.MODULO
    ORDER BY c.MODULO;
  `)).recordset;
  const evidence = {
    identity,
    utc: new Date().toISOString(),
    queryScope: 'Solo SELECT de existencia/estado de filas UMS para tres Front Insumos; sin datos de credenciales.',
    modules: result.map((row) => ({
      code: row.MODULO,
      totalRows: Number(row.totalRows),
      activeRows: Number(row.activeRows || 0),
    })),
    limitations: 'No certifica consumidores externos, autoridad de sucursales ni necesidad funcional de estos códigos.',
  };
  const output = path.join(root, 'outputs', `insumos_ums_preflight_readonly_${Date.now()}.json`);
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(JSON.stringify({ output, utc: evidence.utc, modules: evidence.modules }) + '\n');
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}).finally(() => pool.close());
