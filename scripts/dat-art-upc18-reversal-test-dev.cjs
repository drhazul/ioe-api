const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino incorrecto');
const meta = `SELECT i.name,i.type,i.is_unique,i.is_primary_key,i.is_unique_constraint,i.is_disabled,i.fill_factor,
 i.is_padded,i.ignore_dup_key,i.allow_row_locks,i.allow_page_locks,i.has_filter,i.filter_definition,ds.name filegroup_name,
 c.name column_name,ic.key_ordinal,ic.is_descending_key,ic.is_included_column,ic.index_column_id
 FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
 JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
 JOIN sys.data_spaces ds ON ds.data_space_id=i.data_space_id
 WHERE i.object_id=OBJECT_ID('dbo.DAT_ART') ORDER BY i.name,ic.index_column_id`;
async function main() {
  const pool = await new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO',
    user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 120000 }).connect();
  const identity = (await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad incorrecta');
  const tx = new sql.Transaction(pool);
  try {
    await tx.begin();
    const before = (await new sql.Request(tx).query(meta)).recordset;
    await new sql.Request(tx).batch(fs.readFileSync(path.join(root, 'sql/2026-12-23_dat_art_upc_18_dev_rollback.sql'), 'utf8'));
    const after = (await new sql.Request(tx).query(meta)).recordset;
    const width = (await new sql.Request(tx).query("SELECT max_length FROM sys.columns WHERE object_id=OBJECT_ID('dbo.DAT_ART') AND name='UPC'")).recordset[0].max_length;
    if (width !== 30 || JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Reversa no conserva índice o longitud');
    await tx.rollback();
    const finalWidth = (await pool.request().query("SELECT max_length FROM sys.columns WHERE object_id=OBJECT_ID('dbo.DAT_ART') AND name='UPC'")).recordset[0].max_length;
    if (finalWidth !== 36) throw new Error('Longitud final inesperada');
    const result = { identity, utc: new Date().toISOString(), indicesComparados: before.length, anchuraEnsayo: width / 2,
      anchuraFinal: finalWidth / 2, transaccionExteriorRevertida: true };
    fs.writeFileSync(path.join(root, 'outputs/upc_cotizaciones_20261223/reversa_ensayo_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(result));
  } catch (error) { try { await tx.rollback(); } catch (_) {} throw error; }
  finally { await pool.close(); }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
