require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const sql = require('mssql');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { Test } = require('@nestjs/testing');
const { ConfigService } = require('@nestjs/config');
const { PassportModule } = require('@nestjs/passport');
const { JwtStrategy } = require('../dist/modules/auth/jwt.strategy');
const { UsersService } = require('../dist/modules/users/users.service');
const { AuditService } = require('../dist/modules/audit/audit.service');
const { SessionTimeoutService } = require('../dist/modules/auth/session-timeout.service');
const { AccessService } = require('../dist/modules/access/access.service');
const { DatArtAccess } = require('../dist/modules/datart/datart-access');
const { DatArtController } = require('../dist/modules/datart/datart.controller');
const { DatArtService } = require('../dist/modules/datart/datart.service');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function query(text, params = []) { if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT'); const req = pool.request(); params.forEach((v, i) => req.input(String(i), v)); return (await req.query(text)).recordset; }
async function main() {
  await pool.connect();
  const identity = (await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const userRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1', [where.IDUSUARIO]) };
  const roleRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1', [where.IDROL]) };
  const access = new AccessService({}, {}, {}, {}, {}, {}, { manager: { query } }, roleRepo, userRepo, {}, {});
  const secret = randomBytes(32).toString('hex');
  let writes = 0;
  const module = await Test.createTestingModule({ imports: [PassportModule.register({ defaultStrategy: 'jwt' })], controllers: [DatArtController], providers: [JwtStrategy, DatArtAccess,
    { provide: AccessService, useValue: access },
    { provide: ConfigService, useValue: { getOrThrow: () => secret } },
    { provide: UsersService, useValue: { findAuthById: async () => ({ IDUSUARIO: 5003, USERNAME: '5001', ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }) } },
    { provide: SessionTimeoutService, useValue: { assertActiveSession: async () => undefined } },
    { provide: AuditService, useValue: { log: async () => undefined } },
    { provide: DatArtService, useValue: { update: async () => { writes++; return { ok: true }; }, create: async () => { throw new Error('Alta indebida'); } } },
  ] }).compile();
  const app = module.createNestApplication();
  try {
    await app.init();
    const payload = { sub: 5003, idUsuario: 5003, username: '5001', roleId: 12008, suc: 'DF01', sid: 'simulated-session' };
    const token = jwt.sign(payload, secret, { expiresIn: '2m' });
    const badToken = jwt.sign(payload, randomBytes(32).toString('hex'), { expiresIn: '2m' });
    const http = request(app.getHttpServer());
    await http.patch('/datart/DF01/TEST/TEST').send({}).expect(401);
    await http.patch('/datart/DF01/TEST/TEST').set('Authorization', `Bearer ${badToken}`).send({}).expect(401);
    await http.patch('/datart/DF04/TEST/TEST').set('Authorization', `Bearer ${token}`).send({}).expect(200);
    await http.patch('/datart/DF24/TEST/TEST').set('Authorization', `Bearer ${token}`).send({}).expect(403);
    await http.post('/datart').set('Authorization', `Bearer ${token}`).send({ SUC: 'DF01', ART: 'TEST', UPC: 'TEST' }).expect(403);
    if (writes !== 1) throw new Error('Número inesperado de escrituras simuladas');
    const result = { identity, utc: new Date().toISOString(), validSignatureAllowed: true, invalidSignatureDenied: true, absentTokenDenied: true, outsideBranchDenied: true, createDenied: true, writesSimulated: writes, limitations: 'JWT firmado y estrategia reales con secreto efímero; usuario, sesión y escritor simulados. Permisos y sucursales consultados en DEV; no es login ni escritura real.' };
    fs.writeFileSync(path.join(root, 'outputs', 'crud_datart_jwt_http_verify_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    process.stdout.write(JSON.stringify(result) + '\n');
  } finally { await app.close(); }
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
