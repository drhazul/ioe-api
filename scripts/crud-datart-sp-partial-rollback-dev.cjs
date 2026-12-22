const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const id = randomUUID();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = () => new sql.Request(tx);
    const checks = (await request().query(`SELECT name FROM sys.triggers WHERE parent_id IN (OBJECT_ID('dbo.DAT_ART'),OBJECT_ID('dbo.DAT_ART_MASIVA_TMP')) AND is_disabled=0;
      SELECT SUC FROM dbo.DAT_ART WITH (UPDLOCK,HOLDLOCK) WHERE SUC='DF01' AND ART='ZZTEST9999' AND UPC='999999999999999';`)).recordsets;
    if (checks[0].length || checks[1].length) throw new Error('Hay triggers activos o clave de prueba existente; ensayo cancelado');
    const inserted = await request().input('lote', sql.UniqueIdentifier, id).query(`INSERT INTO dbo.DAT_ART_MASIVA_TMP (LOTE_ID,RENGLON,SUC,ART,UPC,USUARIO_CARGA) VALUES
      (@lote,1,NULL,'ZZTEST9999','999999999999999','codex_rollback'),
      (@lote,2,'DF01','ZZTEST9999','999999999999999','codex_rollback')`);
    if (inserted.rowsAffected[0] !== 2) throw new Error('No se insertaron dos filas');
    await request().input('lote', sql.UniqueIdentifier, id).query("EXEC dbo.sp_datart_massive_apply @LOTE_ID=@lote,@USUARIO='codex_rollback'");
    const during = (await request().input('lote', sql.UniqueIdentifier, id).query('SELECT RENGLON,ESTADO FROM dbo.DAT_ART_MASIVA_TMP WHERE LOTE_ID=@lote ORDER BY RENGLON')).recordset;
    if (JSON.stringify(during) !== JSON.stringify([{ RENGLON: 1, ESTADO: 'INVALIDO_UK' }, { RENGLON: 2, ESTADO: 'NO_EXISTE' }])) throw new Error('Estados inesperados');
    await tx.rollback();
    const after = (await pool.request().input('lote', sql.UniqueIdentifier, id).query('SELECT COUNT(*) AS total FROM dbo.DAT_ART_MASIVA_TMP WHERE LOTE_ID=@lote')).recordset[0].total;
    if (after !== 0) throw new Error('Staging residual tras rollback');
    const result = { identity, utc: new Date().toISOString(), during, after, limitations: 'Ensayo parcial: SUC ausente y artículo inexistente; no ejercita actualización de artículo existente, HTTP/JWT ni efectos de consumidores externos. Rollback comprobado por lote.' };
    fs.writeFileSync(path.join(root, 'outputs', 'crud_datart_sp_partial_rollback_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (e) { try { await tx.rollback(); } catch (_) {} throw e; }
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
