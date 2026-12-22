const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const action = process.argv[2];
if (!['--ensayo', '--apply', '--rollback'].includes(action)) throw new Error('Uso: --ensayo, --apply o --rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });
const dir = path.join(root, 'outputs', 'crud_datart_jefe_operaciones_update_dev_20261219');
const select = `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK) WHERE IDGRUPMOD_FRONT=12006 AND IDMOD_FRONT=7 AND IDMODULO IN (11,2026) ORDER BY IDMODULO`;
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')) .recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  fs.mkdirSync(dir, { recursive: true });
  const evidence = path.join(dir, `postflight_${action.slice(2)}.json`);
  if (fs.existsSync(evidence)) throw new Error('Acción ya registrada; revisar evidencia');
  if (action === '--apply' && !fs.existsSync(path.join(dir, 'postflight_ensayo.json'))) throw new Error('Se requiere ensayo previo');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = () => new sql.Request(tx);
    const before = (await request().query(select)).recordset;
    const catalogs = (await request().query(`SELECT g.IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT g WITH (HOLDLOCK)
      JOIN dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK) ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
      JOIN dbo.MOD_FRONT f WITH (HOLDLOCK) ON f.IDMOD_FRONT=gm.IDMOD_FRONT
      WHERE g.IDGRUPMOD_FRONT=12006 AND g.ACTIVO=1 AND f.IDMOD_FRONT=7 AND f.CODIGO='DAT_JAA_CAT' AND f.ACTIVO=1;
      SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WITH (HOLDLOCK) WHERE IDMODULO IN (11,2026) ORDER BY IDMODULO;`)).recordsets;
    if (catalogs[0].length !== 1 || catalogs[1].length !== 2 || catalogs[1][0].CODIGO !== 'datart' || catalogs[1][1].CODIGO !== 'jrq' || catalogs[1].some((row) => !row.ACTIVO)) throw new Error('Catálogos o asignación Front cambiaron');
    const audience = (await request().query(`SELECT u.IDUSUARIO FROM dbo.USUARIO u WITH (HOLDLOCK) WHERE u.ESTATUS='ACTIVO' AND (
      EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WITH (HOLDLOCK) WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1 AND ug.IDGRUPMOD_FRONT=12006)
      OR (NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WITH (HOLDLOCK) WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1)
      AND EXISTS (SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rg WITH (HOLDLOCK) WHERE rg.IDROL=u.IDROL AND rg.ACTIVO=1 AND rg.IDGRUPMOD_FRONT=12006))) ORDER BY u.IDUSUARIO`)).recordset;
    if (audience.length !== 1 || Number(audience[0].IDUSUARIO) !== 5003) throw new Error('Membresía efectiva cambió; revisar impacto');
    if (before.length !== 2 || before[0].IDMODULO !== 11 || before[1].IDMODULO !== 2026 || before.some((r) => !r.CAN_READ || r.CAN_CREATE || r.CAN_DELETE || !r.ACTIVO)) throw new Error('Preimagen incompatible');
    const target = action === '--rollback' ? 0 : 1;
    if (action === '--rollback') {
      const applied = JSON.parse(fs.readFileSync(path.join(dir, 'postflight_apply.json'), 'utf8'));
      if (JSON.stringify(before) !== JSON.stringify(applied.after)) throw new Error('Filas cambiaron desde aplicación; reversa rechazada');
    } else if (before.some((r) => r.CAN_UPDATE)) throw new Error('Permiso U ya cambió');
    fs.writeFileSync(path.join(dir, `preimagen_${action.slice(2)}.json`), JSON.stringify({ identity, utc: new Date().toISOString(), audience, before }, null, 2) + '\n', { flag: 'wx' });
    const changed = await request().input('target', sql.Bit, target).query(`UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_UPDATE=@target WHERE IDGRUPMOD_FRONT=12006 AND IDMOD_FRONT=7 AND IDMODULO IN (11,2026) AND CAN_UPDATE=${target ? 0 : 1}`);
    if (changed.rowsAffected[0] !== 2) throw new Error('No se actualizaron exactamente dos filas');
    const during = (await request().query(select)).recordset;
    if (during.length !== 2 || during.some((row) => Number(row.CAN_UPDATE) !== target)) throw new Error('Postcondición transaccional incorrecta');
    if (action === '--ensayo') await tx.rollback(); else await tx.commit();
    const after = (await pool.request().query(select.replace(' WITH (UPDLOCK,HOLDLOCK)', ''))).recordset;
    if (JSON.stringify(after) !== JSON.stringify(action === '--ensayo' ? before : during)) throw new Error('Postflight no coincide');
    fs.writeFileSync(evidence, JSON.stringify({ identity, utc: new Date().toISOString(), action, audience, after }, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ action, identity, rows: after.length, update: after.map((r) => r.CAN_UPDATE), audience: audience.length }) + '\n');
  } catch (e) { try { await tx.rollback(); } catch (_) {} throw e; }
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
