// Aplica exclusivamente la tabla de idempotencia en IOEDESARROLLO.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sql = require('mssql');
const env = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');
async function main() {
  if (!['--preflight', '--apply'].includes(process.argv[2])) throw Error('Use --preflight o --apply');
  const pool = await sql.connect({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
  try {
    const before = (await pool.request().query("SELECT DB_NAME() db, @@SERVERNAME server, OBJECT_ID('dbo.PV_COT_CREACION_IDEMPOTENTE', 'U') object_id")).recordset[0];
    if (before.db !== 'IOEDESARROLLO' || before.server !== 'dd7842d7ba7e') throw Error('Identidad DEV incorrecta');
    console.log(JSON.stringify(before));
    if (process.argv[2] === '--preflight') return;
    if (before.object_id) throw Error('La tabla existe: revisar esquema y datos antes de continuar');
    const ddl = fs.readFileSync(path.join(__dirname, '..', 'sql', '2026-12-22_cotizacion_idempotencia_dev.sql'), 'utf8');
    const tx = new sql.Transaction(pool); await tx.begin();
    try {
      await new sql.Request(tx).batch(ddl);
      const post = (await new sql.Request(tx).query("SELECT COUNT(*) n FROM sys.columns WHERE object_id=OBJECT_ID('dbo.PV_COT_CREACION_IDEMPOTENTE') AND name IN ('REQUEST_ID','IDUSUARIO','SUC','OPV','CLIEN','IDFOL','FCNR')")).recordset[0];
      if (post.n !== 7) throw Error('Postflight de columnas incorrecto');
      await tx.commit();
    } catch (error) { try { await tx.rollback(); } catch {} throw error; }
    console.log(JSON.stringify({ applied: true, scriptSha256: crypto.createHash('sha256').update(ddl).digest('hex') }));
  } finally { await pool.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
