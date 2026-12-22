const fs = require('node:fs'),
  path = require('node:path'),
  sql = require('mssql');
const root = path.resolve(__dirname, '..'),
  env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO'
)
  throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  requestTimeout: 30000,
});
async function main() {
  await pool.connect();
  const identity = (
    await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')
  ).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e')
    throw Error('Identidad DEV incorrecta');
  const assert = require('node:assert/strict');
  const batches = [
    ['asignar_crud_scope', 'DAT_JAO_ORD_ASIGNAR', 41],
    ['datart_5001_sucursales', 'DAT_JAA_CAT', 5, '5001'],
    ['datart_udf01ja04_sucursales', 'DAT_JAA_CAT', 7, 'udf01ja04'],
    ['entregadas_garantia_scope', 'DAT_JAO_ORD_ENTREGADAS', 31],
    ['entregar_crud_scope', 'DAT_JAO_ORD_ENTREGAR', 46],
    ['enviar_crud_scope', 'DAT_JAO_ORD_ENVIAR', 46],
    ['recibir_crud_scope', 'DAT_JAO_ORD_RECIBIR', 57],
    ['regresar_tienda_crud_scope', 'DAT_JAO_ORD_REGRESAR_TIENDA', 46],
  ];
  const key = (user, suc) =>
    JSON.stringify([user.trim().toUpperCase(), suc.trim().toUpperCase()]);
  const live = (
    await pool
      .request()
      .query(
        'SELECT MODULO,USUARIO,SUC,ACTIVO,CONVERT(varchar(33),FCNR,126) FCNR FROM dbo.USR_MOD_SUC',
      )
  ).recordset;
  const results = [];
  const owned = { scopes: [], grants: [], links: [] };
  for (const [batch, mod, count, username] of batches) {
    const dir = path.join(root, 'outputs', 'crud_' + batch + '_dev_20261219');
    const read = (name) =>
      JSON.parse(fs.readFileSync(path.join(dir, name + '.json'), 'utf8'));
    const pre = read('preimagen_apply'),
      post = read('postflight_apply');
    assert.deepEqual(pre.identity, identity);
    assert.deepEqual(post.identity, identity);
    assert.equal(post.action, '--apply');
    assert.deepEqual(pre.scopes ?? pre.before, []);
    const applied = post.after.scopes ?? post.after;
    owned.scopes.push(...applied);
    const desired = new Set(
      username
        ? pre.expected.map((s) => key(username, s))
        : pre.desired.map((r) => key(r.user, r.suc)),
    );
    assert.equal(desired.size, count);
    assert.equal(applied.length, count);
    const subset = live.filter(
      (r) =>
        r.MODULO.trim().toUpperCase() === mod &&
        (!username ||
          r.USUARIO.trim().toUpperCase() === username.toUpperCase()),
    );
    const seen = new Set();
    let matched = 0;
    for (const row of applied) {
      const id = key(row.USUARIO, row.SUC);
      if (
        !desired.has(id) ||
        seen.has(id) ||
        row.MODULO !== mod ||
        !row.ACTIVO ||
        !row.FCNR
      )
        throw Error('Preimagen incompatible ' + batch);
      seen.add(id);
      const same = subset.filter((r) => key(r.USUARIO, r.SUC) === id);
      if (
        same.length === 1 &&
        Object.keys(row).every((k) => same[0][k] === row[k])
      )
        matched++;
    }
    let grants = 0;
    let links = 0;
    if (batch.endsWith('_crud_scope')) {
      const sets = (
        await pool.request().input('code', sql.NVarChar, mod).query(`
        SELECT p.IDGRUPMOD_FRONT,p.IDMOD_FRONT,p.IDMODULO,p.CAN_READ,p.CAN_CREATE,
          p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,CONVERT(varchar(33),p.FCNR,126) FCNR
        FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT
        WHERE f.CODIGO=@code ORDER BY p.IDGRUPMOD_FRONT,p.IDMODULO;
        SELECT gm.IDGRUPMOD_FRONT,gm.IDMOD_FRONT FROM dbo.GRUPMOD_FRONT_MOD gm
        JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT
        WHERE f.CODIGO=@code ORDER BY gm.IDGRUPMOD_FRONT`)
      ).recordsets;
      assert.deepEqual(
        [...sets[0]],
        post.after.grants,
        'Permisos distintos en ' + batch,
      );
      grants = sets[0].length;
      assert.deepEqual(pre.grants, []);
      owned.grants.push(...post.after.grants);
      if (mod === 'DAT_JAO_ORD_RECIBIR') {
        assert.deepEqual(
          [...sets[1]],
          post.after.links,
          'Vínculos de Recibir distintos',
        );
        links = sets[1].length;
        const added = post.after.links.filter(
          (r) => r.IDGRUPMOD_FRONT === 9003,
        );
        assert.deepEqual(added, [{ IDGRUPMOD_FRONT: 9003, IDMOD_FRONT: 9007 }]);
        assert.deepEqual(
          post.after.links.filter((r) => r.IDGRUPMOD_FRONT !== 9003),
          pre.links,
        );
        owned.links.push(...added);
      }
    }
    results.push({
      batch,
      grants,
      links,
      mod,
      count,
      matched,
      live: subset.length,
      exact: matched === count && subset.length === count,
    });
  }
  let rehearsal;
  if (process.argv.includes('--rehearse')) {
    assert.ok(
      results.every((r) => r.exact),
      'Diferencias en sucursales',
    );
    const {
      fingerprint,
    } = require('../sql/2026-12-17_capturas_crud_dev/manage-capturas-permissions-dev.cjs');
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(
          root,
          '.tmp',
          'capturas_crud_permissions_dev',
          'apply_manifest_20261218050326764-579b1bf1.json',
        ),
        'utf8',
      ),
    );
    assert.equal(manifest.target.database, identity.db);
    assert.equal(manifest.target.serverName, identity.servidor);
    for (const name of ['preimage', 'expectedPostimage']) {
      assert.equal(fingerprint(manifest[name]), manifest[name + 'Fingerprint']);
    }
    assert.deepEqual(manifest.preimage.umsModuleRows, []);
    assert.deepEqual(manifest.preimage.frontCrudScope, []);
    owned.scopes.push(...manifest.expectedPostimage.umsModuleRows);
    // El lote posterior de Capturas añadió U y D a las dos filas originales.
    // Componer únicamente la cadena documentada, nunca adoptar el valor vivo.
    const runId = 'd0d021fe-771e-4876-a60d-0415eea0e0d6';
    const evidence = fs.readFileSync(path.join(
      root, '..', 'auditoria_accesos_20261211',
      'capturas_crud_herencia_ud_dev_evidencia', 'apply-' + runId + '.json',
    ));
    assert.equal(
      require('node:crypto').createHash('sha256').update(evidence).digest('hex'),
      'eb332a24f7d99b1cc230c0c08e8a361df13c9b44e019626eb350726f480d71df',
      'Cambió la evidencia de herencia U/D de Capturas',
    );
    const applied = JSON.parse(evidence);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.runId, runId);
    const original = manifest.expectedPostimage.frontCrudScope;
    assert.deepEqual(applied.baseline.grants, original);
    const expected = original.map(row => ({ ...row, CAN_UPDATE: true, CAN_DELETE: true }));
    assert.deepEqual(applied.baseline.identity, identity);
    assert.deepEqual(applied.postimage, { ...applied.baseline, grants: expected });
    assert.deepEqual(applied.postflight, applied.postimage);
    owned.grants.push(...expected);
    rehearsal = await require('./crud-scope-rehearse.cjs')(pool, owned);
    rehearsal.capturasUpdateDeleteRun = runId;
  }
  const output = {
    rehearsal,
    identity,
    utc: new Date().toISOString(),
    results,
    total: results.reduce((n, r) => n + r.matched, 0),
    grants: results.reduce((n, r) => n + r.grants, 0),
    links: results.reduce((n, r) => n + r.links, 0),
  };
  const file = path.join(
    root,
    'outputs',
    'crud_scope_restore_preflight_' + Date.now() + '.json',
  );
  fs.writeFileSync(file, JSON.stringify(output, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(
    JSON.stringify({
      file,
      rehearsal,
      total: output.total,
      grants: output.grants,
      links: output.links,
      drift: results.filter((r) => !r.exact),
    }),
  );
  if (results.some((r) => !r.exact)) process.exitCode = 1;
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
