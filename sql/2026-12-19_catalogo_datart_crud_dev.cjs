const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const action = process.argv[2];
if (!['--ensayo', '--apply', '--rollback'].includes(action)) throw new Error('Uso: --ensayo, --apply o --rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });
const dir = path.join(root, 'outputs', 'crud_datart_union_dev_20261219');
const select = `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT IN (3,12006,13006) AND IDMOD_FRONT=7 AND IDMODULO IN (11,2026) ORDER BY IDGRUPMOD_FRONT,IDMODULO`;
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(path.join(dir, `postflight_${action.slice(2)}.json`))) throw new Error('Evidencia de esta acción ya existe; inspeccionar antes de repetir');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = () => new sql.Request(tx);
    const before = (await request().query(select.replace('FROM dbo.GRUPMOD_FRONT_PERM WHERE', 'FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK) WHERE'))).recordset;
    const check = (await request().query(`SELECT COUNT(*) AS total FROM dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK)
      JOIN dbo.GRUPMOD_FRONT g WITH (HOLDLOCK) ON g.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT AND g.ACTIVO=1
      JOIN dbo.MOD_FRONT f WITH (HOLDLOCK) ON f.IDMOD_FRONT=gm.IDMOD_FRONT AND f.ACTIVO=1 AND f.CODIGO='DAT_JAA_CAT'
      WHERE gm.IDGRUPMOD_FRONT IN (3,12006,13006) AND gm.IDMOD_FRONT=7;
      SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WITH (HOLDLOCK) WHERE IDMODULO IN (11,2026) ORDER BY IDMODULO;`)).recordsets;
    if (check[0][0].total !== 3 || check[1].length !== 2 || check[1][0].CODIGO !== 'datart' || check[1][1].CODIGO !== 'jrq' || check[1].some((r) => !r.ACTIVO)) throw new Error('Catálogos o asignaciones cambiaron');
    const jrq = before.filter((r) => r.IDMODULO === 2026);
    const datart = before.filter((r) => r.IDMODULO === 11);
    if (jrq.length !== 3 || jrq.some((r) => !r.CAN_READ || r.CAN_CREATE || r.CAN_UPDATE || r.CAN_DELETE || !r.ACTIVO)) throw new Error('Preimagen JRQ cambió');
    if (action === '--rollback') {
      const applied = JSON.parse(fs.readFileSync(path.join(dir, 'postflight_apply.json'), 'utf8'));
      if (applied.identity?.db !== identity.db || applied.identity?.servidor !== identity.servidor || JSON.stringify(before) !== JSON.stringify(applied.after)) throw new Error('Filas cambiaron; reversa rechazada');
      const deleted = await request().query(`DELETE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT IN (3,12006,13006) AND IDMOD_FRONT=7 AND IDMODULO=11 AND CAN_READ=1 AND CAN_CREATE=0 AND CAN_UPDATE=0 AND CAN_DELETE=0 AND ACTIVO=1`);
      if (deleted.rowsAffected[0] !== 3) throw new Error('Reversa no afectó tres filas');
    } else {
      if (datart.length !== 0) throw new Error('Ya existen filas datart; no se inserta');
      fs.writeFileSync(path.join(dir, action === '--apply' ? 'preimagen_apply.json' : 'preimagen_ensayo.json'), JSON.stringify({ identity, utc: new Date().toISOString(), before }, null, 2) + '\n', { flag: 'wx' });
      const inserted = await request().query(`INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO)
        SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,11,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO FROM dbo.GRUPMOD_FRONT_PERM
        WHERE IDGRUPMOD_FRONT IN (3,12006,13006) AND IDMOD_FRONT=7 AND IDMODULO=2026`);
      if (inserted.rowsAffected[0] !== 3) throw new Error('No se insertaron tres filas');
    }
    const during = (await request().query(select)).recordset;
    if (action === '--rollback' ? during.length !== 3 : during.length !== 6) throw new Error('Postcondición transaccional inesperada');
    if (action === '--ensayo') await tx.rollback(); else await tx.commit();
    const after = (await pool.request().query(select)).recordset;
    if (action === '--ensayo' ? JSON.stringify(after) !== JSON.stringify(before) : JSON.stringify(after) !== JSON.stringify(during)) throw new Error('Postflight no coincide');
    fs.writeFileSync(path.join(dir, `postflight_${action.slice(2)}.json`), JSON.stringify({ identity, utc: new Date().toISOString(), action, after }, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ action, rows: after.length, identity }) + '\n');
  } catch (error) { try { await tx.rollback(); } catch (_) {} throw error; }
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
