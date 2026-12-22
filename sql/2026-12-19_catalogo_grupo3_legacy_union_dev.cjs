const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const action = process.argv[2];
if (!['--ensayo', '--apply', '--rollback', '--ensayo-rollback'].includes(action)) throw new Error('Uso: --ensayo, --apply, --ensayo-rollback o --rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });
const dir = path.join(root, 'outputs', 'crud_catalogo_grupo3_legacy_union_dev_20261219');
const select = `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=3 AND IDMOD_FRONT=7 AND IDMODULO IN (11,2026) ORDER BY IDMODULO`;
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const reversing = action === '--rollback' || action === '--ensayo-rollback';
  const dry = action === '--ensayo' || action === '--ensayo-rollback';
  const output = action === '--ensayo-rollback' ? 'ensayo_rollback_' + Date.now() : action.slice(2);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(path.join(dir, `postflight_${output}.json`))) throw new Error('Evidencia de acción existente; inspeccionar');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const req = () => new sql.Request(tx);
    const before = (await req().query(select.replace('FROM dbo.GRUPMOD_FRONT_PERM WHERE', 'FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK) WHERE'))).recordset;
    const sets = (await req().query(`
      SELECT p.IDROL,p.IDGRUP_MODULO,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,g.ACTIVO AS GRUPO_ACTIVO
      FROM dbo.ROL_GRUP_MODULO_PERM p WITH (HOLDLOCK)
      JOIN dbo.GRUPMOD_MODULO gm WITH (HOLDLOCK) ON gm.IDGRUP_MODULO=p.IDGRUP_MODULO AND gm.IDMODULO=11
      JOIN dbo.GRUP_MODULO g WITH (HOLDLOCK) ON g.IDGRUP_MODULO=p.IDGRUP_MODULO
      WHERE p.IDROL=2 AND p.IDGRUP_MODULO=3;
      SELECT IDROL FROM dbo.ROL_GRUPMOD_FRONT WITH (HOLDLOCK) WHERE IDGRUPMOD_FRONT=3 AND ACTIVO=1 ORDER BY IDROL;
      SELECT COUNT_BIG(*) AS total FROM dbo.USR_GRUPMOD_FRONT WITH (HOLDLOCK) WHERE IDGRUPMOD_FRONT=3 AND ACTIVO=1;
      SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WITH (HOLDLOCK) WHERE IDMODULO IN (11,2026) ORDER BY IDMODULO;
      SELECT f.CODIGO,f.ACTIVO,g.ACTIVO AS GRUPO_ACTIVO FROM dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK)
      JOIN dbo.MOD_FRONT f WITH (HOLDLOCK) ON f.IDMOD_FRONT=gm.IDMOD_FRONT
      JOIN dbo.GRUPMOD_FRONT g WITH (HOLDLOCK) ON g.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT
      WHERE gm.IDGRUPMOD_FRONT=3 AND gm.IDMOD_FRONT=7;`)).recordsets;
    const legacy = sets[0][0], roles = sets[1].map((r) => Number(r.IDROL));
    if (sets[0].length !== 1 || !legacy.ACTIVO || !legacy.GRUPO_ACTIVO || !legacy.CAN_READ || !legacy.CAN_CREATE || !legacy.CAN_UPDATE || !legacy.CAN_DELETE || JSON.stringify(roles) !== '[1,2]' || Number(sets[2][0].total) !== 0 || sets[3].length !== 2 || sets[3][0].CODIGO !== 'datart' || sets[3][1].CODIGO !== 'jrq' || sets[3].some((r) => !r.ACTIVO) || sets[4].length !== 1 || sets[4][0].CODIGO !== 'DAT_JAA_CAT' || !sets[4][0].ACTIVO || !sets[4][0].GRUPO_ACTIVO) throw new Error('Precondiciones de roles o catálogos cambiaron');
    if (before.length !== 2 || before.some((r) => !r.CAN_READ || !r.ACTIVO)) throw new Error('Preimagen incompatible');
    const assert = require('node:assert/strict');
    const triggers = (await req().query("SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') AND is_disabled=0")).recordset;
    assert.equal(triggers.length,0);
    let original;
    if (reversing) {
      const backup = JSON.parse(fs.readFileSync(path.join(dir, 'preimagen_apply.json'), 'utf8'));
      assert.deepEqual(backup.identity, identity);
      original = backup.before;
      assert.equal(original.length, 2);
      assert.ok(original.every(r => !r.CAN_CREATE && !r.CAN_UPDATE && !r.CAN_DELETE));
      const expected = original.map(r => ({...r,CAN_CREATE:true,CAN_UPDATE:true,CAN_DELETE:true}));
      assert.deepEqual([...before], expected);
      const post = path.join(dir, 'postflight_apply.json');
      if (fs.existsSync(post)) {
        const applied = JSON.parse(fs.readFileSync(post, 'utf8'));
        assert.deepEqual(applied.identity, identity);
        assert.deepEqual(applied.after, expected);
      }
      const result = await req().query(`UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_CREATE=0,CAN_UPDATE=0,CAN_DELETE=0 WHERE IDGRUPMOD_FRONT=3 AND IDMOD_FRONT=7 AND IDMODULO IN (11,2026) AND CAN_READ=1 AND CAN_CREATE=1 AND CAN_UPDATE=1 AND CAN_DELETE=1 AND ACTIVO=1`);
      if (result.rowsAffected[0] !== 2) throw new Error('Reversa incompleta');
    } else {
      if (before.some((r) => r.CAN_CREATE || r.CAN_UPDATE || r.CAN_DELETE)) throw new Error('Flags anteriores diferentes');
      fs.writeFileSync(path.join(dir, `preimagen_${action.slice(2)}.json`), JSON.stringify({ identity, utc: new Date().toISOString(), before, legacy: sets[0], roles }, null, 2) + '\n', { flag: 'wx' });
      const result = await req().query(`UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_CREATE=1,CAN_UPDATE=1,CAN_DELETE=1 WHERE IDGRUPMOD_FRONT=3 AND IDMOD_FRONT=7 AND IDMODULO IN (11,2026) AND CAN_READ=1 AND CAN_CREATE=0 AND CAN_UPDATE=0 AND CAN_DELETE=0 AND ACTIVO=1`);
      if (result.rowsAffected[0] !== 2) throw new Error('Actualización incompleta');
    }
    const during = (await req().query(select)).recordset;
    if (during.length !== 2 || during.some((r) => !r.CAN_READ || !r.ACTIVO || r.CAN_CREATE !== !reversing || r.CAN_UPDATE !== !reversing || r.CAN_DELETE !== !reversing)) throw new Error('Postcondición incorrecta');
    if (reversing) assert.deepEqual([...during], original);
    if (dry) await tx.rollback(); else await tx.commit();
    const after = (await pool.request().query(select)).recordset;
    if (JSON.stringify(after) !== JSON.stringify(dry ? before : during)) throw new Error('Postflight no coincide');
    fs.writeFileSync(path.join(dir, `postflight_${output}.json`), JSON.stringify({ identity, utc: new Date().toISOString(), action, after }, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify({ action, identity, rows: after.length }) + '\n');
  } catch (error) { try { await tx.rollback(); } catch (_) {} throw error; }
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
