require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const { AccessService } = require('../dist/modules/access/access.service');
const { DatArtAccess } = require('../dist/modules/datart/datart-access');
const { DatArtController } = require('../dist/modules/datart/datart.controller');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function query(text, params = []) {
  if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT');
  const req = pool.request(); params.forEach((v, i) => req.input(String(i), v)); return (await req.query(text)).recordset;
}
async function main() {
  await pool.connect();
  const identity = (await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const userRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1', [where.IDUSUARIO]) };
  const roleRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1', [where.IDROL]) };
  const access = new DatArtAccess(new AccessService({}, {}, {}, {}, {}, {}, { manager: { query } }, roleRepo, userRepo, {}, {}));
  const calls = [];
  const fakeService = { update: async (...args) => { calls.push(args); return { ok: true }; }, create: async () => { throw new Error('Create no debe ejecutarse'); } };
  const controller = new DatArtController(fakeService, access);
  const user = { sub: 5003, roleId: 12008, username: '5001', suc: 'DF01' };
  const scope = await access.resolve(user, 'canUpdate');
  const expected = ['DF01', 'DF04', 'DF05', 'DF06', 'DF14'];
  if (JSON.stringify(scope) !== JSON.stringify(expected)) throw new Error('Alcance distinto al esperado');
  for (const branch of expected) await controller.update(branch, 'TEST', 'TEST', {}, user);
  const denied = async (fn) => { try { await fn(); } catch (e) { if (e.getStatus?.() === 403) return true; throw e; } throw new Error('No denegó operación'); };
  await denied(() => controller.update('DF24', 'TEST', 'TEST', {}, user));
  await denied(() => controller.create({ SUC: 'DF01', ART: 'TEST', UPC: 'TEST' }, user));
  if (calls.length !== 5) throw new Error('Número inesperado de escrituras simuladas');
  const result = { identity, utc: new Date().toISOString(), scope, allowedUpdatesSimulated: calls.length, deniedOutsideScope: true, deniedCreate: true, limitations: 'Controlador y resolver reales con consultas DEV, servicio escritor simulado; sin HTTP/JWT ni escrituras comerciales.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_datart_5001_sucursales_dev_20261219', 'verify_controller.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
