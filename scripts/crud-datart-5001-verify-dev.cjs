require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const { AccessService } = require('../dist/modules/access/access.service');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function query(text, params = []) {
  if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT');
  const req = pool.request();
  params.forEach((value, index) => req.input(String(index), value));
  return (await req.query(text)).recordset;
}
async function main() {
  await pool.connect();
  const identity = (await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const rows = await query("SELECT IDUSUARIO,IDROL,USERNAME FROM dbo.USUARIO WHERE IDUSUARIO=5003 AND USERNAME='5001' AND ESTATUS='ACTIVO'");
  if (rows.length !== 1) throw new Error('Usuario cambió');
  const userRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1', [where.IDUSUARIO]) };
  const roleRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1', [where.IDROL]) };
  const service = new AccessService({}, {}, {}, {}, {}, {}, { manager: { query } }, roleRepo, userRepo, {}, {});
  const user = { sub: rows[0].IDUSUARIO, roleId: rows[0].IDROL };
  const datart = await service.getEffectiveCrudPermissions(user, 'DAT_JAA_CAT', 'datart', true);
  const jrq = await service.getEffectiveCrudPermissions(user, 'DAT_JAA_CAT', 'jrq', true);
  const ventas = await service.getEffectiveCrudPermissions(user, 'MOD_VENTAS', 'MOD_VENTAS', true);
  for (const flags of [datart, jrq]) if (!flags.canRead || !flags.canUpdate || flags.canCreate || flags.canDelete) throw new Error('Permisos de catálogo no coinciden');
  if (!ventas.canRead || ventas.canCreate || ventas.canUpdate || ventas.canDelete) throw new Error('Ventas no coincide con lectura esperada');
  const result = { identity, utc: new Date().toISOString(), userId: 5003, datart, jrq, ventas, limitations: 'Resolver local y datos DEV; no prueba endpoint, JWT, sucursales ni UAT. Datart sigue sin guard conectado.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_datart_jefe_operaciones_update_dev_20261219', 'verify_effective.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
