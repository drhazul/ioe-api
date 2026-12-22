const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
const hash = (row) => createHash('sha256').update(JSON.stringify(row)).digest('hex');
const bindKey = (req, row) => req.input('suc', sql.NVarChar(5), row.SUC).input('art', sql.NVarChar(10), row.ART).input('upc', sql.NVarChar(15), row.UPC);
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const id = randomUUID();
  const marker = `CODEX_ROLLBACK_${id}`;
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = () => new sql.Request(tx);
    const triggers = (await request().query("SELECT name FROM sys.triggers WHERE parent_id IN (OBJECT_ID('dbo.DAT_ART'),OBJECT_ID('dbo.DAT_ART_MASIVA_TMP')) AND is_disabled=0")).recordset;
    if (triggers.length) throw new Error('Triggers activos; ensayo cancelado');
    const rows = (await request().query("SELECT TOP(1) * FROM dbo.DAT_ART WITH (UPDLOCK,HOLDLOCK) WHERE SUC='DF01' AND ART IS NOT NULL AND UPC IS NOT NULL ORDER BY ART,UPC")).recordset;
    if (rows.length !== 1) throw new Error('No hay artículo de prueba');
    const before = rows[0];
    const previousHash = hash(before);
    const fields = 'SUC,TIPO,ART,UPC,CLAVESAT,UNIMEDSAT,STOCK,STOCK_MIN,ESTATUS,DIA_REABASTO,PVTA,CTOP,PROV_1,CTO_PROV1,PROV_2,CTO_PROV2,PROV_3,CTO_PROV3,UN_COMP,FACT_COMP,UN_VTA,FACT_VTA,BASE,SPH,CYL,ADIC,DEPA,SUBD,CLAS,SCLA,SCLA2,UMUE,UTRA,UNIV,UFRE,BLOQ,MARCA,MODELO';
    const insert = await bindKey(request(), before).input('lote', sql.UniqueIdentifier, id).input('marker', sql.NVarChar(255), marker).query(`INSERT INTO dbo.DAT_ART_MASIVA_TMP (LOTE_ID,RENGLON,DES,USUARIO_CARGA,${fields}) SELECT @lote,1,@marker,'codex_rollback',${fields} FROM dbo.DAT_ART WHERE SUC=@suc AND ART=@art AND UPC=@upc`);
    if (insert.rowsAffected[0] !== 1) throw new Error('Staging no insertó exactamente una fila');
    await request().input('lote', sql.UniqueIdentifier, id).query("EXEC dbo.sp_datart_massive_apply @LOTE_ID=@lote,@USUARIO='codex_rollback'");
    const during = (await bindKey(request(), before).query('SELECT * FROM dbo.DAT_ART WHERE SUC=@suc AND ART=@art AND UPC=@upc')).recordset;
    const stage = (await request().input('lote', sql.UniqueIdentifier, id).query('SELECT ESTADO FROM dbo.DAT_ART_MASIVA_TMP WHERE LOTE_ID=@lote')).recordset;
    if (during.length !== 1 || during[0].DES !== marker || stage.length !== 1 || stage[0].ESTADO !== 'PROCESADO' || during[0].STOCK !== before.STOCK) throw new Error('Postcondición interna incorrecta');
    await tx.rollback();
    const after = (await bindKey(pool.request(), before).query('SELECT * FROM dbo.DAT_ART WHERE SUC=@suc AND ART=@art AND UPC=@upc')).recordset;
    const remaining = (await pool.request().input('lote', sql.UniqueIdentifier, id).query('SELECT COUNT(*) AS total FROM dbo.DAT_ART_MASIVA_TMP WHERE LOTE_ID=@lote')).recordset[0].total;
    if (after.length !== 1 || hash(after[0]) !== previousHash || remaining !== 0) throw new Error('Postflight no coincide con preimagen');
    const result = { identity, utc: new Date().toISOString(), processed: true, stockPreservedDuring: true, allColumnsRestored: true, stagingRemaining: remaining, preimageHash: previousHash, limitations: 'Una fila existente y SP real; no prueba HTTP, JWT, simultaneidad ni consumidores externos.' };
    fs.writeFileSync(path.join(root, 'outputs', 'crud_datart_sp_update_rollback_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (e) { try { await tx.rollback(); } catch (_) {} throw e; }
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
