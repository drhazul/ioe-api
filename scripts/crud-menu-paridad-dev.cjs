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
  const { DataSource } = require('typeorm');
  const { AccessService } = require('../dist/modules/access/access.service');
  const {
    getFrontBackendCandidates,
  } = require('../dist/modules/access/front-backend-catalog');
  const entities = [
    'mod-front',
    'grupmod-front',
    'grupmod-front-mod',
    'rol-grupmod-front',
    'usr-grupmod-front',
  ].map(
    (name) =>
      Object.values(
        require('../dist/modules/me/entities/' + name + '.entity'),
      )[0],
  );
  entities.push(require('../dist/modules/roles/rol.entity').RolEntity);
  const ds = new DataSource({
    type: 'mssql',
    host: env.DB_HOST.trim(),
    port: 1434,
    database: identity.db,
    username: env.DB_USER,
    password: env.DB_PASS,
    options: { encrypt: false, trustServerCertificate: true },
    entities,
    synchronize: false,
    migrationsRun: false,
  });
  await ds.initialize();
  try {
    const [check] = await ds.query('SELECT DB_NAME() db,@@SERVERNAME servidor');
    if (check.db !== identity.db || check.servidor !== identity.servidor)
      throw Error('Identidad ORM');
    const api = new AccessService(
      null,
      null,
      null,
      null,
      ...entities.map((e) => ds.getRepository(e)),
    );
    const { MeService } = require('../dist/modules/me/me.service');
    const [front, , linksRepo, rolesRepo, usersRepo] = entities.map(e => ds.getRepository(e));
    const me = new MeService(linksRepo, rolesRepo, null, null, front, usersRepo);
    const users = await ds.query(
      "SELECT IDUSUARIO,IDROL FROM dbo.USUARIO WHERE ESTATUS='ACTIVO'",
    );
    const direct = await ds.query(
      'SELECT IDUSUARIO,IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE ACTIVO=1',
    );
    const roles = await ds.query(
      'SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO=1',
    );
    const links =
      await ds.query(`SELECT gm.IDGRUPMOD_FRONT gid,f.CODIGO code,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE
FROM dbo.GRUPMOD_FRONT_MOD gm JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT AND g.ACTIVO=1
JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT AND f.ACTIVO=1
LEFT JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT AND p.IDMOD_FRONT=f.IDMOD_FRONT AND p.ACTIVO=1
AND EXISTS(SELECT 1 FROM dbo.MODULO m WHERE m.IDMODULO=p.IDMODULO AND m.ACTIVO=1)`);
    const all = (
      await ds.query('SELECT CODIGO FROM dbo.MOD_FRONT WHERE ACTIVO=1')
    ).map((x) => x.CODIGO);
    // Reproduce los permisos históricos sobre las membresías de hoy.
    // El corte anterior no incluye identidades individuales ni alcance de sucursal.
    const baseline = process.argv[2]
      ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
      : null;
    const historical = [];
    if (baseline) {
      if (baseline.identity?.db !== identity.db || baseline.identity?.servidor !== identity.servidor)
        throw Error('Identidad histórica incorrecta');
      const oldFronts = new Map(baseline.front.filter(f => f.ACTIVO).map(f => [f.IDMOD_FRONT, f.CODIGO]));
      const oldLinks = new Set(baseline.grupos_front.map(g => g.IDGRUPMOD_FRONT + '/' + oldFronts.get(g.IDMOD_FRONT)));
      const oldBackends = new Set(baseline.backend.filter(b => b.ACTIVO).map(b => b.CODIGO));
      for (const row of baseline.permisos) {
        if (row.ACTIVO && oldLinks.has(row.IDGRUPMOD_FRONT + '/' + row.front) && oldBackends.has(row.backend))
          historical.push(row);
      }
    }
    const summary = {
      baselineUtc: baseline?.utc,
      historicalFlags: 0, historicalUsers: 0, historicalLost: {}, historicalUnmapped: {},
      identity,
      utc: new Date().toISOString(),
      active: users.length,
      invalidRole: 0,
      total: 0,
      queries: 0,
      extra: {},
      hidden: {},
      withoutRead: {},
      unmapped: {},
      mismatch: {},
      meMismatch: 0,
    };
    const add = (obj, key) => (obj[key] = (obj[key] || 0) + 1);
    for (const { IDUSUARIO: id, IDROL: roleId } of users) {
      if (!Number.isInteger(roleId) || roleId < 0) {
        summary.invalidRole++;
        continue;
      }
      const own = direct.filter((x) => x.IDUSUARIO === id);
      const groups = (
        own.length ? own : roles.filter((x) => x.IDROL === roleId)
      ).map((x) => x.IDGRUPMOD_FRONT);
      const total = groups.includes(0);
      if (total) summary.total++;
      const prior = historical.filter(row => groups.includes(row.IDGRUPMOD_FRONT));
      if (prior.length && !total) summary.historicalUsers++;
      const grants = links.filter((x) => groups.includes(x.gid));
      const expected = new Set(total ? all : grants.map((x) => x.code));
      const menu = new Set(
        (await api.getFrontMenu(id, roleId)).map((x) => x.codigo),
      );
      const meResult = await me.getRoleDatmodulos(id, roleId);
      const meCodes = new Set(meResult.modulos.filter(m => m.activo).map(m => m.codigo));
      if (meResult.accesoTotal !== total || menu.size !== meCodes.size ||
          [...menu].some(code => !meCodes.has(code))) summary.meMismatch++;
      for (const code of menu)
        if (!expected.has(code)) add(summary.extra, code);
      for (const code of expected)
        if (!menu.has(code)) add(summary.hidden, code);
      const historicalFronts = total ? [] : prior.map(row => row.front);
      for (const row of total ? [] : prior) {
        if (!getFrontBackendCandidates(row.front).includes(row.backend))
          add(summary.historicalUnmapped, row.front + '/' + row.backend);
      }
      for (const code of new Set([...menu, ...expected, ...historicalFronts])) {
        const back = getFrontBackendCandidates(code);
        if (!back.length) {
          add(summary.unmapped, code);
          continue;
        }
        const flags = ['READ', 'CREATE', 'UPDATE', 'DELETE'].map(
          (f) => total || grants.some((x) => x.code === code && x['CAN_' + f]),
        );
        if (!flags[0] && menu.has(code)) add(summary.withoutRead, code);
        for (const b of back) {
          const p = await api.getEffectiveCrudPermissions(
            { idUsuario: id, roleId },
            code,
            b,
          );
          summary.queries++;
          if (!total && baseline) {
            const old = prior.filter(row => row.front === code && row.backend === b);
            const actual = [p.canRead, p.canCreate, p.canUpdate, p.canDelete];
            ['READ','CREATE','UPDATE','DELETE'].forEach((flag, index) => {
              if (!old.some(row => row['CAN_' + flag])) return;
              summary.historicalFlags++;
              if (!actual[index]) add(summary.historicalLost, code + '/' + b + '/' + flag);
            });
          }
          if (
            [p.canRead, p.canCreate, p.canUpdate, p.canDelete].some(
              (v, i) => v !== flags[i],
            )
          )
            add(summary.mismatch, code + '/' + b);
        }
      }
    }
    console.log(JSON.stringify(summary));
    if (summary.meMismatch || summary.invalidRole ||
        [summary.historicalLost, summary.historicalUnmapped, summary.mismatch, summary.hidden, summary.extra, summary.withoutRead]
          .some(rows => Object.keys(rows).length)) process.exitCode = 1;
  } finally {
    await ds.destroy();
  }
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
