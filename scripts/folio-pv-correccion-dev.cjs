// DEV only. Preserves the live trigger body; never accepts a destination override.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sql = require('mssql');
const env = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
async function main() {
  if (!['--preflight', '--apply'].includes(process.argv[2])) throw Error('Use --preflight o --apply');
  const pool = await sql.connect({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
  try {
    const info = (await pool.request().query("SELECT DB_NAME() db, @@SERVERNAME server, OBJECT_DEFINITION(OBJECT_ID('dbo.trg_pv_ctr_fol_asvr_homologacion')) definition, OBJECT_ID('dbo.fn_ioe_business_datetime') function_id, (SELECT uses_quoted_identifier FROM sys.sql_modules WHERE object_id=OBJECT_ID('dbo.trg_pv_ctr_fol_asvr_homologacion')) quoted, (SELECT uses_ansi_nulls FROM sys.sql_modules WHERE object_id=OBJECT_ID('dbo.trg_pv_ctr_fol_asvr_homologacion')) ansi")).recordset[0];
    if (info.db !== 'IOEDESARROLLO' || info.server !== 'dd7842d7ba7e' || !info.definition || !info.ansi) throw Error('Identidad o trigger inesperado');
    console.log(JSON.stringify({ db: info.db, server: info.server, triggerHash: hash(info.definition), quoted: info.quoted, ansi: info.ansi, functionExists: !!info.function_id }));
    if (process.argv[2] === '--preflight') return;
    if (info.quoted || info.function_id) throw Error('Estado cambió: reevaluar antes de aplicar');
    const updated = info.definition.replace(/^\s*CREATE\s+TRIGGER/i, 'ALTER TRIGGER');
    if (updated === info.definition) throw Error('Definición de trigger no reconocida');
    const clock = fs.readFileSync(path.join(__dirname, '..', 'sql', '2026-11-04_horario_cdmx', 'clock.sql'), 'utf8');
    const backupDir = path.join(__dirname, '..', 'outputs', 'folio_pv_private_backup');
    fs.mkdirSync(backupDir, { recursive: true });
    const backup = path.join(backupDir, `preimagen_${Date.now()}.json`);
    fs.writeFileSync(backup, JSON.stringify({ info, clockHash: hash(clock), createdUtc: new Date().toISOString() }, null, 2), { flag: 'wx' });
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const req = new sql.Request(tx);
      req.input('expected', sql.NVarChar(sql.MAX), info.definition);
      req.input('triggerSql', sql.NVarChar(sql.MAX), updated);
      req.input('clockSql', sql.NVarChar(sql.MAX), clock);
      await req.query("SET ANSI_NULLS ON; SET QUOTED_IDENTIFIER ON; IF OBJECT_DEFINITION(OBJECT_ID('dbo.trg_pv_ctr_fol_asvr_homologacion')) <> @expected OR OBJECT_ID('dbo.fn_ioe_business_datetime') IS NOT NULL THROW 51000, 'Preflight cambió', 1; EXEC sys.sp_executesql @triggerSql; EXEC sys.sp_executesql @clockSql; IF (SELECT uses_quoted_identifier FROM sys.sql_modules WHERE object_id=OBJECT_ID('dbo.trg_pv_ctr_fol_asvr_homologacion')) <> 1 OR OBJECT_ID('dbo.fn_ioe_business_datetime') IS NULL THROW 51001, 'Postflight falló', 1;");
      await tx.commit();
    } catch (error) { try { await tx.rollback(); } catch {} throw error; }
    console.log(JSON.stringify({ applied: true, backup, triggerHash: hash(info.definition), clockHash: hash(clock) }));
  } finally { await pool.close(); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
