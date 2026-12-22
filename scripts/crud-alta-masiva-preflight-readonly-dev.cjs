const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function select(text) { if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT'); return (await pool.request().query(text)).recordset; }
async function main() {
  await pool.connect();
  const identity = (await select('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const columns = await select("SELECT c.name,t.name AS tipo,c.max_length,c.is_nullable,c.is_identity FROM sys.columns c JOIN sys.types t ON t.user_type_id=c.user_type_id WHERE c.object_id=OBJECT_ID('dbo.JA_NVO_ART_CON') ORDER BY c.column_id");
  const triggers = await select("SELECT OBJECT_NAME(parent_id) AS tabla,name,is_disabled FROM sys.triggers WHERE parent_id IN (OBJECT_ID('dbo.JA_NVO_ART_CON'),OBJECT_ID('dbo.DAT_ART'))");
  const indexes = await select("SELECT i.name,i.is_unique,ic.key_ordinal,c.name AS columna FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id WHERE i.object_id=OBJECT_ID('dbo.JA_NVO_ART_CON') ORDER BY i.index_id,ic.key_ordinal");
  const sequence = await select("SELECT name,CONVERT(varchar(40),current_value) AS valor_actual,is_cached FROM sys.sequences WHERE object_id=OBJECT_ID('dbo.SEQ_DAT_ART')");
  const procedures = [];
  for (const name of ['sp_art_masiva_validate_batch', 'sp_art_masiva_commit_batch']) {
    const rows = await select(`SELECT sm.definition FROM sys.sql_modules sm WHERE sm.object_id=OBJECT_ID('dbo.${name}')`);
    if (rows.length !== 1 || typeof rows[0].definition !== 'string') throw new Error(`No se pudo leer ${name}`);
    const normalize = (s) => s.replace(/^\s*CREATE\s+(?:OR\s+ALTER\s+)?PROCEDURE/i, 'PROCEDURE').replace(/\s+GO\s*$/i, '').replace(/\s+/g, ' ').trim();
    const installed = normalize(rows[0].definition), local = normalize(fs.readFileSync(path.join(root, 'sql', `${name}.sql`), 'utf8'));
    const hash = (s) => createHash('sha256').update(s).digest('hex');
    procedures.push({ name, installedHash: hash(installed), localHash: hash(local), matchesLocalNormalized: installed === local, usesSequence: /NEXT\s+VALUE\s+FOR/i.test(installed) });
  }
  const result = { identity, utc: new Date().toISOString(), columns, indexes, triggers, sequence, procedures, limitations: 'Solo lectura; comparación textual no certifica ejecución ni concurrencia. Secuencias SQL Server no se revierten con rollback.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_alta_masiva_preflight_readonly_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
