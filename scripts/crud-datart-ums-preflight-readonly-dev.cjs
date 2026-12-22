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
  const columns = await select(`SELECT c.name,t.name AS tipo,c.max_length,c.is_nullable,c.is_identity,dc.definition AS valor_default FROM sys.columns c JOIN sys.types t ON t.user_type_id=c.user_type_id LEFT JOIN sys.default_constraints dc ON dc.object_id=c.default_object_id WHERE c.object_id=OBJECT_ID('dbo.USR_MOD_SUC') ORDER BY c.column_id`);
  const indexes = await select(`SELECT i.name,i.is_unique,i.is_primary_key,ic.key_ordinal,c.name AS columna FROM sys.indexes i JOIN sys.index_columns ic ON i.object_id=ic.object_id AND i.index_id=ic.index_id JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id WHERE i.object_id=OBJECT_ID('dbo.USR_MOD_SUC') ORDER BY i.index_id,ic.key_ordinal`);
  const foreignKeys = await select(`SELECT fk.name,fk.is_disabled,fk.is_not_trusted,OBJECT_NAME(fk.referenced_object_id) AS tabla_referenciada,pc.name AS columna,rc.name AS columna_referenciada FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id=fk.object_id JOIN sys.columns pc ON pc.object_id=fkc.parent_object_id AND pc.column_id=fkc.parent_column_id JOIN sys.columns rc ON rc.object_id=fkc.referenced_object_id AND rc.column_id=fkc.referenced_column_id WHERE fk.parent_object_id=OBJECT_ID('dbo.USR_MOD_SUC')`);
  const triggers = await select("SELECT name,is_disabled FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.USR_MOD_SUC')");
  const checks = await select("SELECT name,is_disabled,is_not_trusted,definition FROM sys.check_constraints WHERE parent_object_id=OBJECT_ID('dbo.USR_MOD_SUC')");
  const existing = await select("SELECT MODULO,USUARIO,SUC,ACTIVO,FCNR FROM dbo.USR_MOD_SUC WHERE UPPER(LTRIM(RTRIM(USUARIO)))='5001' AND UPPER(LTRIM(RTRIM(MODULO)))='DAT_JAA_CAT' ORDER BY SUC");
  const branches = await select("SELECT SUC FROM dbo.DAT_SUC WHERE SUC IN ('DF01','DF04','DF05','DF06','DF14') ORDER BY SUC");
  const procRows = await select("SELECT sm.definition FROM sys.sql_modules sm WHERE sm.object_id=OBJECT_ID('dbo.sp_datart_massive_apply')");
  if (procRows.length !== 1 || typeof procRows[0].definition !== 'string') throw new Error('No se pudo leer definición de procedimiento DEV');
  const normalize = (text) => text.replace(/^\s*CREATE\s+(?:OR\s+ALTER\s+)?PROCEDURE/i, 'PROCEDURE').replace(/\s+GO\s*$/i, '').replace(/\s+/g, ' ').trim();
  const local = normalize(fs.readFileSync(path.join(root, 'sql', 'sp_datart_massive_apply_create.sql'), 'utf8'));
  const installed = normalize(procRows[0].definition);
  const digest = (text) => createHash('sha256').update(text).digest('hex');
  const procedure = { installedHash: digest(installed), localHash: digest(local), matchesLocalNormalized: installed === local, hasMissingBranchInvalidation: /SUC\s+IS\s+NULL\s+OR\s+T\.ART\s+IS\s+NULL/i.test(installed), hasPendingOnlyUpdate: /WHERE\s+T\.LOTE_ID\s*=\s*@LOTE_ID\s+AND\s+T\.ESTADO\s*=\s*'PENDIENTE'/i.test(installed) };
  const result = { identity, utc: new Date().toISOString(), columns, indexes, foreignKeys, triggers, checks, existing, branches, procedure, limitations: 'Solo lectura; las comprobaciones textuales del SP no prueban ejecución, transacciones ni consumidores externos. Historial y permisos de otros módulos no prueban concesión vigente en DAT_JAA_CAT.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_datart_ums_preflight_readonly_dev_v2.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
