const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO' ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  throw new Error('Configuración no coincide con desarrollo autorizado');
}
const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  connectionTimeout: 10000,
  requestTimeout: 30000,
});

async function main() {
  await pool.connect();
  const identity = (
    await pool
      .request()
      .query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')
  ).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e')
    throw new Error('Identidad DEV no coincide');
  const assert = require('node:assert/strict');
  const read = (name) =>
    JSON.parse(fs.readFileSync(path.join(root, 'outputs', name), 'utf8'));
  const baseline = read('crud_front_preflight_readonly_actual.json');
  assert.deepEqual(baseline.identity, identity);
  const flags = ['CAN_READ', 'CAN_CREATE', 'CAN_UPDATE', 'CAN_DELETE'];
  const [users, direct, roles, current] = (
    await pool.request().query(`
    SELECT IDUSUARIO,IDROL FROM dbo.USUARIO WHERE ESTATUS='ACTIVO' ORDER BY IDUSUARIO;
    SELECT IDUSUARIO,IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE ACTIVO=1;
    SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO=1;
    SELECT p.IDGRUPMOD_FRONT,f.CODIGO AS front,m.CODIGO AS backend,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE
    FROM dbo.GRUPMOD_FRONT_PERM p
    JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT AND g.ACTIVO=1
    JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT=p.IDMOD_FRONT
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT AND f.ACTIVO=1
    JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1
    WHERE p.ACTIVO=1 ORDER BY p.IDGRUPMOD_FRONT,f.CODIGO,m.CODIGO;`)
  ).recordsets;
  const old = baseline.permisos.filter((p) => p.ACTIVO);
  const same = (x, y) => x.front === y.front && x.backend === y.backend;
  const members = users.map((u) => {
    assert(Number.isInteger(u.IDROL) && u.IDROL >= 0);
    const own = direct.filter((x) => x.IDUSUARIO === u.IDUSUARIO);
    const groups = new Set(
      (own.length ? own : roles.filter((x) => x.IDROL === u.IDROL)).map(
        (x) => x.IDGRUPMOD_FRONT,
      ),
    );
    return { id: u.IDUSUARIO, groups };
  });
  const changes = [];
  for (const row of current) {
    const group = row.IDGRUPMOD_FRONT;
    const prior = old.filter(
      (p) => p.IDGRUPMOD_FRONT === group && p.front === row.front,
    );
    const audience = members.filter((u) => u.groups.has(group));
    for (const flag of flags) {
      if (!row[flag] || prior.some((p) => same(p, row) && p[flag])) continue;
      const origin = !prior.length
        ? 'newPair'
        : prior.some((p) => p[flag])
          ? 'inherited'
          : 'expanded';
      const total = [],
        other = [],
        gain = [];
      for (const u of audience) {
        if (u.groups.has(0)) total.push(u.id);
        else if (
          old.some(
            (p) => u.groups.has(p.IDGRUPMOD_FRONT) && same(p, row) && p[flag],
          )
        )
          other.push(u.id);
        else gain.push(u.id);
      }
      changes.push({
        group,
        front: row.front,
        backend: row.backend,
        flag,
        origin,
        total,
        other,
        gain,
      });
    }
  }
  function summarize(rows) {
    const count = (k) => new Set(rows.flatMap((r) => r[k])).size;
    const grants = new Set(
      rows.flatMap((r) =>
        r.gain.map((id) => [id, r.front, r.backend, r.flag].join('/')),
      ),
    );
    return {
      flags: rows.length,
      withoutAudience: rows.filter(
        (r) => !r.gain.length && !r.total.length && !r.other.length,
      ).length,
      totalUsers: count('total'),
      otherGroupUsers: count('other'),
      gainUsers: count('gain'),
      distinctGains: grants.size,
    };
  }
  const byOrigin = Object.fromEntries(
    ['newPair', 'inherited', 'expanded'].map((o) => [
      o,
      summarize(changes.filter((r) => r.origin === o)),
    ]),
  );
  const newPairs = changes.filter((r) => r.origin === 'newPair');
  const byFront = Object.fromEntries(
    [...new Set(newPairs.map((r) => r.front))].map((f) => [
      f,
      summarize(newPairs.filter((r) => r.front === f)),
    ]),
  );
  const result = {
    identity,
    utc: new Date().toISOString(),
    baseline: baseline.utc,
    active: users.length,
    byOrigin,
    byFront,
    changes,
  };
  const file = 'crud_audience_delta_' + Date.now() + '.json';
  fs.writeFileSync(
    path.join(root, 'outputs', file),
    JSON.stringify(result, null, 2),
    { flag: 'wx' },
  );
  console.log(
    JSON.stringify({
      file,
      byOrigin,
      byFront: Object.entries(byFront).map(([f, x]) => [
        f,
        x.gainUsers,
        x.distinctGains,
      ]),
    }),
  );
}
main()
  .catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
