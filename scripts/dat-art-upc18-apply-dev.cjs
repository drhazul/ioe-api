// Ejecuta únicamente la ampliación DEV, con comparación previa y posterior en la misma transacción.
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') {
  throw new Error('Destino DEV incorrecto');
}
const metadata = `SELECT i.name,i.type,i.is_unique,i.is_primary_key,i.is_unique_constraint,i.is_disabled,i.fill_factor,
 i.is_padded,i.ignore_dup_key,i.allow_row_locks,i.allow_page_locks,i.has_filter,i.filter_definition,
 ds.name AS filegroup_name,c.name AS column_name,ic.key_ordinal,ic.is_descending_key,ic.is_included_column,ic.index_column_id
 FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
 JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
 JOIN sys.data_spaces ds ON ds.data_space_id=i.data_space_id
 WHERE i.object_id=OBJECT_ID('dbo.DAT_ART') ORDER BY i.name,ic.index_column_id`;
const stats = `SELECT COUNT_BIG(*) AS filas, CHECKSUM_AGG(BINARY_CHECKSUM(ART, UPC, SUC)) AS checksum_claves FROM dbo.DAT_ART`;

async function main() {
  const pool = await new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO',
    user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 120000 }).connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db,@@SERVERNAME AS servidor')) .recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const tx = new sql.Transaction(pool);
  try {
    await tx.begin();
    const beforeIndexes = (await new sql.Request(tx).query(metadata)).recordset;
    const beforeRows = (await new sql.Request(tx).query(stats)).recordset[0];
    await new sql.Request(tx).batch(fs.readFileSync(path.join(root, 'sql/2026-12-23_dat_art_upc_18_dev.sql'), 'utf8'));
    const afterIndexes = (await new sql.Request(tx).query(metadata)).recordset;
    const afterRows = (await new sql.Request(tx).query(stats)).recordset[0];
    if (JSON.stringify(beforeIndexes) !== JSON.stringify(afterIndexes) || JSON.stringify(beforeRows) !== JSON.stringify(afterRows)) {
      throw new Error('Cambió inventario de índices o claves; transacción abortada');
    }
    await tx.commit();
    const evidence = { identity, utc: new Date().toISOString(), beforeRows, afterRows, indices: afterIndexes,
      migration: 'sql/2026-12-23_dat_art_upc_18_dev.sql', rollback: 'sql/2026-12-23_dat_art_upc_18_dev_rollback.sql' };
    const dir = path.join(root, 'outputs', 'upc_cotizaciones_20261223');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'prepost_dev.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ identity, beforeRows, afterRows, indexRows: afterIndexes.length, evidence: path.join(dir, 'prepost_dev.json') }) + '\n');
  } catch (error) {
    try { await tx.rollback(); } catch (_) { /* la conexión ya pudo revertir */ }
    throw error;
  } finally { await pool.close(); }
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
