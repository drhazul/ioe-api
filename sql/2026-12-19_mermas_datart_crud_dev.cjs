const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const action = process.argv[2];
if (!['--ensayo','--apply','--rollback'].includes(action)) throw new Error('Uso: --ensayo, --apply o --rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
const dir = path.join(root, 'outputs', 'crud_mermas_datart_dev_20261219');
const select = `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK) WHERE IDMOD_FRONT=11 AND IDMODULO IN (11,2016) ORDER BY IDGRUPMOD_FRONT,IDMODULO`;
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  fs.mkdirSync(dir, { recursive: true });
  const evidence = path.join(dir, `postflight_${action.slice(2)}.json`);
  if (fs.existsSync(evidence)) throw new Error('Acción ya registrada');
  if (action === '--apply' && !fs.existsSync(path.join(dir,'postflight_ensayo.json'))) throw new Error('Falta ensayo');
  const tx = new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = () => new sql.Request(tx);
    const before = (await request().query(select)).recordset;
    const checks = (await request().query(`SELECT g.IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT g WITH (UPDLOCK,HOLDLOCK)
      JOIN dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK) ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
      JOIN dbo.MOD_FRONT f WITH (HOLDLOCK) ON f.IDMOD_FRONT=gm.IDMOD_FRONT
      WHERE g.ACTIVO=1 AND g.IDGRUPMOD_FRONT IN (3,11006,13007) AND f.IDMOD_FRONT=11 AND f.CODIGO='DAT_JAA_MERM' AND f.ACTIVO=1 ORDER BY g.IDGRUPMOD_FRONT;
      SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WITH (HOLDLOCK) WHERE IDMODULO IN (11,2016) ORDER BY IDMODULO;`)).recordsets;
    if (JSON.stringify(checks[0].map((r)=>r.IDGRUPMOD_FRONT)) !== JSON.stringify([3,11006,13007]) || JSON.stringify(checks[1].map((r)=>r.CODIGO)) !== JSON.stringify(['datart','mermas']) || checks[1].some((r)=>!r.ACTIVO)) throw new Error('Catálogos o vínculos cambiaron');
    const sources = before.filter((r)=>r.IDMODULO===2016);
    if (JSON.stringify(sources.map((r)=>r.IDGRUPMOD_FRONT)) !== JSON.stringify([3,11006,13007]) || sources.some((r)=>!r.ACTIVO || !r.CAN_READ || !r.CAN_CREATE || !r.CAN_UPDATE || !r.CAN_DELETE)) throw new Error('Flags de origen cambiaron');
    if (action === '--rollback') {
      const applied = JSON.parse(fs.readFileSync(path.join(dir,'postflight_apply.json'),'utf8'));
      if (JSON.stringify(before) !== JSON.stringify(applied.after)) throw new Error('Postimagen cambió; reversa rechazada');
    } else if (before.length !== 3) throw new Error('Ya existen destinos o faltan orígenes');
    fs.writeFileSync(path.join(dir,`preimagen_${action.slice(2)}.json`),JSON.stringify({identity,utc:new Date().toISOString(),before},null,2)+'\n',{flag:'wx'});
    const changed = action === '--rollback'
      ? await request().query('DELETE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT IN (3,11006,13007) AND IDMOD_FRONT=11 AND IDMODULO=11')
      : await request().query(`INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO)
        SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,11,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT IN (3,11006,13007) AND IDMOD_FRONT=11 AND IDMODULO=2016`);
    if (changed.rowsAffected[0] !== 3) throw new Error('No se modificaron tres filas');
    const during = (await request().query(select)).recordset;
    if (during.length !== (action === '--rollback' ? 3 : 6)) throw new Error('Postcondición inesperada');
    if (action === '--ensayo') await tx.rollback(); else await tx.commit();
    const after = (await pool.request().query(select.replace(' WITH (UPDLOCK,HOLDLOCK)',''))).recordset;
    if (JSON.stringify(after) !== JSON.stringify(action === '--ensayo' ? before : during)) throw new Error('Postflight no coincide');
    fs.writeFileSync(evidence,JSON.stringify({identity,utc:new Date().toISOString(),action,after},null,2)+'\n',{flag:'wx'});
    process.stdout.write(JSON.stringify({identity,action,rows:after.length})+'\n');
  } catch (e) { try { await tx.rollback(); } catch (_) {} throw e; }
}
main().catch((e)=>{process.stderr.write(`${e.message}\n`);process.exitCode=1;}).finally(()=>pool.close());
