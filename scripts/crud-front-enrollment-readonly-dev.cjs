const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });

async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const before = JSON.parse(fs.readFileSync(path.join(root, '..', 'auditoria_accesos_20261211', 'INVENTARIO_RELACIONES_DEV_READONLY.json'), 'utf8'));
  if (before.identity?.db !== identity.db || before.identity?.servidor !== identity.servidor) throw new Error('Preimagen de identidad diferente');
  const sets = (await pool.request().query(`
    SELECT IDROL,IDGRUPMOD_FRONT,ACTIVO FROM dbo.ROL_GRUPMOD_FRONT ORDER BY IDROL,IDGRUPMOD_FRONT;
    SELECT IDGRUPMOD_FRONT,ACTIVO,COUNT_BIG(*) AS total FROM dbo.USR_GRUPMOD_FRONT GROUP BY IDGRUPMOD_FRONT,ACTIVO ORDER BY IDGRUPMOD_FRONT,ACTIVO;
    SELECT MODULO,ACTIVO,COUNT_BIG(*) AS total FROM dbo.USR_MOD_SUC GROUP BY MODULO,ACTIVO ORDER BY MODULO,ACTIVO;`)).recordsets;
  const rolesKey = (rows) => rows.map((r) => `${Number(r.IDROL)}:${Number(r.IDGRUPMOD_FRONT)}:${Number(r.ACTIVO)}`).sort();
  const userKey = (rows) => rows.map((r) => `${Number(r.IDGRUPMOD_FRONT)}:${Number(r.ACTIVO)}:${Number(r.total)}`).sort();
  const previousUsers = userKey(before.usuarios_totales), currentUsers = userKey(sets[1]);
  const sameRoles = JSON.stringify(rolesKey(before.roles)) === JSON.stringify(rolesKey(sets[0]));
  const sameUserTotals = JSON.stringify(previousUsers) === JSON.stringify(currentUsers);
  const result = { identity, utc: new Date().toISOString(), comparedTo: before.utc, roleRowsBefore: before.roles.length, roleRowsAfter: sets[0].length, sameRoles, sameUserTotals, userTotalsBeforeOnly: previousUsers.filter((v) => !currentUsers.includes(v)), userTotalsAfterOnly: currentUsers.filter((v) => !previousUsers.includes(v)), branchTotals: sets[2], limitations: 'Conteos de usuario por grupo no verifican identidad individual; sucursales son línea base actual sin comparación previa.' };
  const out = path.join(root, 'outputs', 'crud_front_enrollment_readonly_dev_v2.json');
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify({ identity, utc: result.utc, comparedTo: result.comparedTo, roleRowsBefore: result.roleRowsBefore, roleRowsAfter: result.roleRowsAfter, sameRoles, sameUserTotals, userTotalsBeforeOnly: result.userTotalsBeforeOnly, userTotalsAfterOnly: result.userTotalsAfterOnly, branchCategories: sets[2].length }) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
