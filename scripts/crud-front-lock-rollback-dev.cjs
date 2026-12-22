const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 15000, pool: { min: 0, max: 3 } });
const read = 'SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=8003 AND IDMOD_FRONT=20008 AND IDMODULO IN (2021,2022) ORDER BY IDMODULO';
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const first = new sql.Transaction(pool), second = new sql.Transaction(pool);
  let before, timedOut = false;
  try {
    await first.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    before = (await new sql.Request(first).query(read.replace('FROM dbo.GRUPMOD_FRONT_PERM WHERE', 'FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK) WHERE'))).recordset;
    if (before.length !== 2 || before.some((row) => !row.CAN_READ || !row.CAN_CREATE || !row.CAN_UPDATE || row.CAN_DELETE || !row.ACTIVO)) throw new Error('Preimagen inesperada');
    await second.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await new sql.Request(second).query(`SET LOCK_TIMEOUT 1500; UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_CREATE=0 WHERE IDGRUPMOD_FRONT=8003 AND IDMOD_FRONT=20008 AND IDMODULO=2022`);
      throw new Error('La segunda sesión no quedó bloqueada');
    } catch (error) {
      if (error.number !== 1222) throw error;
      timedOut = true;
    }
    await second.rollback();
    await first.rollback();
  } catch (error) {
    try { await second.rollback(); } catch (_) {}
    try { await first.rollback(); } catch (_) {}
    throw error;
  }
  const after = (await pool.request().query(read)).recordset;
  if (!timedOut || JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Postflight no coincide');
  const result = { identity, utc: new Date().toISOString(), group: 8003, front: 20008, blockedUpdateError: 1222, beforeEqualsAfter: true, note: 'Bloqueo SQL entre dos sesiones; no prueba HTTP ni lógica completa de aplicación.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_front_lock_rollback_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
