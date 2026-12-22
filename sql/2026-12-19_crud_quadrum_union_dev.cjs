const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const action = process.argv[2];
if (!['--ensayo', '--apply', '--rollback', '--ensayo-rollback'].includes(action)) throw new Error('Uso: --ensayo, --apply, --ensayo-rollback o --rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino no es DEV');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });
const dir = path.join(root, 'outputs', 'crud_quadrum_union_dev_20261219');

async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad no coincide');
  if (action === '--rollback' || action === '--ensayo-rollback') {
    const assert = require('node:assert/strict');
    const dry = action === '--ensayo-rollback';
    const target = path.join(dir, dry ? 'ensayo_rollback_' + Date.now() + '.json' : 'postflight_rollback.json');
    if (fs.existsSync(target)) throw new Error('Ya existe evidencia de reversa');
    const backup = JSON.parse(fs.readFileSync(path.join(dir, 'preimagen_apply.json'), 'utf8'));
    assert.deepEqual(backup.identity, identity);
    assert.equal(backup.action, '--apply');
    assert.equal(backup.before.length, 2);
    const before = backup.before.map(({ front, backend, frontActivo, backendActivo, ...row }, i) => {
      assert.equal(front, 'FACTURA_QUADRUM');
      assert.equal(backend, ['cfdi','cfdi_correo'][i]);
      assert.ok(frontActivo && backendActivo);
      assert.deepEqual(row, {
        IDGRUPMOD_FRONT:8003, IDMOD_FRONT:20008, IDMODULO:2021+i,
        CAN_READ:true, CAN_CREATE:i===0, CAN_UPDATE:true, CAN_DELETE:false,
        ACTIVO:true, FCNR:new Date(row.FCNR).toISOString()
      });
      return row;
    });
    const applied = before.map(row => ({ ...row, CAN_CREATE:true }));
    const post = path.join(dir, 'postflight_apply.json');
    if (fs.existsSync(post)) {
      const saved = JSON.parse(fs.readFileSync(post, 'utf8'));
      assert.deepEqual(saved.identity, identity);
      assert.deepEqual(saved.after, applied);
    }
    const read = async (request, lock = '') => {
      const result = await request.query(`SELECT p.IDGRUPMOD_FRONT,p.IDMOD_FRONT,p.IDMODULO,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,p.FCNR
        FROM dbo.GRUPMOD_FRONT_PERM p ${lock}
        JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT AND f.ACTIVO=1 AND f.CODIGO='FACTURA_QUADRUM'
        JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1
        WHERE p.IDGRUPMOD_FRONT=8003 AND p.IDMOD_FRONT=20008
        AND ((p.IDMODULO=2021 AND m.CODIGO='cfdi') OR (p.IDMODULO=2022 AND m.CODIGO='cfdi_correo'))
        ORDER BY p.IDMODULO`);
      return JSON.parse(JSON.stringify(result.recordset));
    };
    const tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const req = () => new sql.Request(tx);
      const check = (await req().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];
      assert.deepEqual(check, identity);
      const triggers = (await req().query("SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') AND is_disabled=0")).recordset;
      assert.equal(triggers.length,0);
      assert.deepEqual(await read(req(), 'WITH (UPDLOCK,HOLDLOCK)'), applied);
      const changed = await req().query(`UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_CREATE=0
        WHERE IDGRUPMOD_FRONT=8003 AND IDMOD_FRONT=20008 AND IDMODULO=2022
        AND CAN_READ=1 AND CAN_CREATE=1 AND CAN_UPDATE=1 AND CAN_DELETE=0 AND ACTIVO=1`);
      assert.equal(changed.rowsAffected[0], 1);
      assert.deepEqual(await read(req()), before);
      if (dry) await tx.rollback();
      else await tx.commit();
    } catch (error) {
      try { await tx.rollback(); } catch {}
      throw error;
    }
    const after = await read(pool.request());
    assert.deepEqual(after, dry ? applied : before);
    fs.writeFileSync(target, JSON.stringify({identity, action, utc:new Date().toISOString(), verifiedPreimage:true, after},null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({action,verifiedRows:after.length,target}));
    return;
  }
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const before = (await new sql.Request(tx).query(`
      SELECT p.IDGRUPMOD_FRONT,p.IDMOD_FRONT,p.IDMODULO,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,p.FCNR,
             mf.CODIGO AS front,m.CODIGO AS backend,mf.ACTIVO AS frontActivo,m.ACTIVO AS backendActivo
      FROM dbo.GRUPMOD_FRONT_PERM p WITH (UPDLOCK,HOLDLOCK)
      JOIN dbo.MOD_FRONT mf WITH (HOLDLOCK) ON mf.IDMOD_FRONT=p.IDMOD_FRONT
      JOIN dbo.MODULO m WITH (HOLDLOCK) ON m.IDMODULO=p.IDMODULO
      WHERE p.IDGRUPMOD_FRONT=8003 AND p.IDMOD_FRONT=20008 AND p.IDMODULO IN (2021,2022)
      ORDER BY p.IDMODULO`)).recordset;
    if (before.length !== 2 || before.some((r, i) => r.front !== 'FACTURA_QUADRUM' || r.backend !== ['cfdi','cfdi_correo'][i] || !r.frontActivo || !r.backendActivo || !r.ACTIVO || !r.CAN_READ || r.CAN_CREATE !== (i === 0) || !r.CAN_UPDATE || r.CAN_DELETE)) throw new Error('Preimagen cambió: no se aplica');
    fs.mkdirSync(dir, { recursive: true });
    const name = action === '--apply' ? 'preimagen_apply.json' : 'ensayo.json';
    const evidencePath = path.join(dir, name);
    fs.writeFileSync(evidencePath, JSON.stringify({ identity, action, utc: new Date().toISOString(), before }, null, 2) + '\n', { flag: 'wx' });
    const result = await new sql.Request(tx).query(`UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_CREATE=1
      WHERE IDGRUPMOD_FRONT=8003 AND IDMOD_FRONT=20008 AND IDMODULO=2022
      AND CAN_READ=1 AND CAN_CREATE=0 AND CAN_UPDATE=1 AND CAN_DELETE=0 AND ACTIVO=1`);
    if (result.rowsAffected[0] !== 1) throw new Error('Actualización no afectó exactamente una fila');
    if (action === '--ensayo') await tx.rollback();
    else await tx.commit();
    const after = (await pool.request().query(`SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,FCNR
      FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=8003 AND IDMOD_FRONT=20008 AND IDMODULO IN (2021,2022) ORDER BY IDMODULO`)).recordset;
    if (after.length !== 2 || after[1].CAN_CREATE !== (action === '--apply')) throw new Error('Postflight no coincide; revisar preimagen');
    const postPath = path.join(dir, action === '--apply' ? 'postflight_apply.json' : 'postflight_ensayo.json');
    fs.writeFileSync(postPath, JSON.stringify({ identity, action, utc: new Date().toISOString(), after }, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ action, preimagen: evidencePath, postflight: postPath, canCreateCorreo: after[1].CAN_CREATE }) + '\n');
  } catch (error) {
    try { await tx.rollback(); } catch (_) { /* la transacción puede haber terminado */ }
    throw error;
  }
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
