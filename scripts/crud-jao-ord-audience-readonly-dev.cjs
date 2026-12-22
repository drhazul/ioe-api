const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(
  fs.readFileSync(path.join(root, '.env')),
);

if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO' ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  throw new Error('Configuración no coincide con DEV autorizado');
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

async function select(statement) {
  if (!/^\s*SELECT\b/i.test(statement)) throw new Error('Solo SELECT');
  return (await pool.request().query(statement)).recordset;
}

async function main() {
  await pool.connect();
  const identity = (
    await select('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')
  )[0];
  if (
    identity.db !== 'IOEDESARROLLO' ||
    identity.servidor !== 'dd7842d7ba7e'
  ) {
    throw new Error('Identidad DEV incorrecta');
  }

  const [groups, grants, users, direct, byRole] = await Promise.all([
    select(`SELECT DISTINCT g.IDGRUPMOD_FRONT,g.NOMBRE,g.ACTIVO
      FROM dbo.GRUPMOD_FRONT g
      JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
      JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT
      WHERE f.CODIGO='DAT_JAO_ORD'
      ORDER BY g.IDGRUPMOD_FRONT`),
    select(`SELECT p.IDGRUPMOD_FRONT,m.CODIGO AS backend,
        p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO
      FROM dbo.GRUPMOD_FRONT_PERM p
      JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT
      JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
      WHERE f.CODIGO='DAT_JAO_ORD'
      ORDER BY p.IDGRUPMOD_FRONT,m.CODIGO`),
    select(`SELECT u.IDUSUARIO,u.IDROL,u.SUC,
        UPPER(LTRIM(RTRIM(ISNULL(r.CODIGO,'')))) AS ROLE_CODE
      FROM dbo.USUARIO u
      LEFT JOIN dbo.ROL r ON r.IDROL=u.IDROL
      WHERE UPPER(LTRIM(RTRIM(ISNULL(u.ESTATUS,''))))='ACTIVO'`),
    select('SELECT IDUSUARIO,IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE ACTIVO=1'),
    select('SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO=1'),
  ]);

  const linkedGroups = new Set(
    groups
      .filter((group) => Number(group.ACTIVO) === 1)
      .map((group) => Number(group.IDGRUPMOD_FRONT)),
  );
  const directByUser = new Map();
  for (const row of direct) {
    const userId = Number(row.IDUSUARIO);
    const current = directByUser.get(userId) ?? [];
    current.push(Number(row.IDGRUPMOD_FRONT));
    directByUser.set(userId, current);
  }

  const counts = new Map();
  for (const user of users) {
    const userId = Number(user.IDUSUARIO);
    const ownGroups = directByUser.get(userId) ?? [];
    const assignments = ownGroups.length
      ? ownGroups
      : byRole
          .filter((row) => Number(row.IDROL) === Number(user.IDROL))
          .map((row) => Number(row.IDGRUPMOD_FRONT));
    for (const groupId of new Set(assignments)) {
      if (!linkedGroups.has(groupId)) continue;
      const current = counts.get(groupId) ?? {
        activeUsers: 0,
        byRole: {},
        byAssignmentSource: { usuario: 0, rol: 0 },
        usersWithoutOwnBranch: 0,
      };
      current.activeUsers += 1;
      const roleCode = String(user.ROLE_CODE || `IDROL_${user.IDROL}`);
      current.byRole[roleCode] = (current.byRole[roleCode] ?? 0) + 1;
      current.byAssignmentSource[ownGroups.length ? 'usuario' : 'rol'] += 1;
      if (!String(user.SUC ?? '').trim()) current.usersWithoutOwnBranch += 1;
      counts.set(groupId, current);
    }
  }

  const result = {
    identity,
    utc: new Date().toISOString(),
    front: 'DAT_JAO_ORD',
    backendRows: grants,
    groups: groups.map((group) => ({
      id: Number(group.IDGRUPMOD_FRONT),
      name: group.NOMBRE,
      active: Number(group.ACTIVO) === 1,
      audience: counts.get(Number(group.IDGRUPMOD_FRONT)) ?? {
        activeUsers: 0,
        byRole: {},
        byAssignmentSource: { usuario: 0, rol: 0 },
        usersWithoutOwnBranch: 0,
      },
    })),
    limitations:
      'Effective membership uses direct user groups when present; otherwise role groups. Aggregate only, no username output. SELECT-only; no changes.',
  };
  const output = path.join(
    root,
    'outputs',
    'crud_jao_ord_audience_readonly_dev_20261220.json',
  );
  fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, {
    flag: 'wx',
  });
  process.stdout.write(
    JSON.stringify({
      identity,
      output,
      groups: result.groups.map((group) => ({
        id: group.id,
        active: group.active,
        users: group.audience.activeUsers,
        roles: group.audience.byRole,
        grants: grants.filter(
          (grant) => Number(grant.IDGRUPMOD_FRONT) === group.id,
        ),
      })),
    }) + '\n',
  );
}

main()
  .catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
