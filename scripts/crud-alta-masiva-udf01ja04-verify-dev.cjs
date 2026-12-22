require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const { AccessService } = require('../dist/modules/access/access.service');
const { DatArtAccess } = require('../dist/modules/datart/datart-access');
const { AltaMasivaController } = require('../dist/modules/articulos/alta-masiva/alta-masiva.controller');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function query(text, params = []) { if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT'); const req = pool.request(); params.forEach((v, i) => req.input(String(i), v)); return (await req.query(text)).recordset; }
async function main() {
  await pool.connect();
  const identity = (await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const rows = await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE IDUSUARIO=1003 AND USERNAME='udf01ja04' AND ESTATUS='ACTIVO'");
  if (rows.length !== 1) throw new Error('Usuario cambió');
  const userRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1', [where.IDUSUARIO]) };
  const roleRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1', [where.IDROL]) };
  const access = new DatArtAccess(new AccessService({}, {}, {}, {}, {}, {}, { manager: { query } }, roleRepo, userRepo, {}, {}));
  const user = { sub: rows[0].IDUSUARIO, roleId: rows[0].IDROL, username: rows[0].USERNAME, suc: rows[0].SUC };
  const expected = ['000','DF01','DF04','DF05','DF06','DF14','DF16'];
  const scope = await access.resolve(user, 'canCreate');
  if (JSON.stringify(scope) !== JSON.stringify(expected)) throw new Error('Alcance o permiso C distintos a los esperados');
  const controller = new AltaMasivaController({ commit: async (_id, granted) => granted }, access);
  const resultScope = await controller.commit({ batchId: 'simulado' }, user);
  if (JSON.stringify(resultScope) !== JSON.stringify(expected)) throw new Error('Controlador no propagó alcance');
  try { access.assertBranch(scope, 'DF24'); throw new Error('Sucursal DF24 no denegada'); } catch (e) { if (e.getStatus?.() !== 403) throw e; }
  const result = { identity, utc: new Date().toISOString(), scope, createAllowed: true, branch000OnlyExplicit: true, branchDF24Denied: true, limitations: 'Resolver y controlador reales con permisos DEV; commit, usuario de sesión y escritura simulados; sin JWT/HTTP ni SP.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_datart_udf01ja04_sucursales_dev_20261219', 'verify_controller.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
