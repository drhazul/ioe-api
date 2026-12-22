require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { Test } = require('@nestjs/testing');
const { PassportModule } = require('@nestjs/passport');
const { ValidationPipe } = require('@nestjs/common');
const { ConfigService } = require('@nestjs/config');
const { AccessService } = require('../dist/modules/access/access.service');
const { AccessController } = require('../dist/modules/access/access.controller');
const { JwtStrategy } = require('../dist/modules/auth/jwt.strategy');
const { SessionTimeoutService } = require('../dist/modules/auth/session-timeout.service');
const { UsersService } = require('../dist/modules/users/users.service');
const { AuditService } = require('../dist/modules/audit/audit.service');
const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });
const selectGroup = `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=8003 ORDER BY IDMOD_FRONT,IDMODULO`;
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let before, app;
  try {
    let pending = Promise.resolve();
    const query = (text, params = []) => {
      if (!/^\s*SELECT\b/i.test(text) && !/^\s*UPDATE dbo\.GRUPMOD_FRONT_PERM SET CAN_READ/i.test(text)) throw new Error('SQL fuera del ensayo permitido');
      const work = pending.then(async () => { const req = new sql.Request(tx); params.forEach((v, i) => req.input(String(i), v)); return (await req.query(text)).recordset || []; });
      pending = work.then(() => undefined, () => undefined);
      return work;
    };
    const manager = { query, transaction: async (fn) => fn(manager) };
    const service = new AccessService({ find: () => query('SELECT IDMODULO,CODIGO,NOMBRE,ACTIVO FROM dbo.MODULO') }, {}, {}, {}, {}, {}, { manager },
      { find: ({where}) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL]) },
      { find: ({where}) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO]) }, {}, {});
    const actors = await query(`SELECT u.IDUSUARIO sub,u.IDROL roleId,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT d WHERE d.ACTIVO=1 AND d.IDUSUARIO=u.IDUSUARIO)
      THEN CASE WHEN EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT d WHERE d.ACTIVO=1 AND d.IDUSUARIO=u.IDUSUARIO AND d.IDGRUPMOD_FRONT=0) THEN 1 ELSE 0 END
      ELSE CASE WHEN EXISTS (SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT r WHERE r.ACTIVO=1 AND r.IDROL=u.IDROL AND r.IDGRUPMOD_FRONT=0) THEN 1 ELSE 0 END END hasTotal
      FROM dbo.USUARIO u WHERE u.ESTATUS='ACTIVO' AND u.IDROL>0`);
    const reader=actors.find(a=>a.hasTotal===1), denied=actors.find(a=>a.hasTotal===0);
    if(!reader || !denied) throw Error('Sin perfiles de contraste DEV');
    service.getGrupoFrontMods = async (id) => {
      if (id !== 8003) throw new Error('Grupo fuera del ensayo');
      return query(`SELECT mf.IDMOD_FRONT AS idModFront,mf.CODIGO AS codigo,mf.NOMBRE AS nombre,mf.DEPTO AS depto,mf.ACTIVO AS activo
        FROM dbo.GRUPMOD_FRONT_MOD gm JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT=gm.IDMOD_FRONT WHERE gm.IDGRUPMOD_FRONT=@0`, [id]);
    };
    await new sql.Request(tx).query('SET LOCK_TIMEOUT 3000');
    if((await query("SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') AND is_disabled=0")).length) throw Error('Trigger activo');
    before = await query(selectGroup);
    const target = before.filter((r) => r.IDMOD_FRONT === 20008);
    if (target.length !== 2 || target.some((r) => !r.CAN_READ || !r.CAN_CREATE || !r.CAN_UPDATE || r.CAN_DELETE || !r.ACTIVO)) throw new Error('Preimagen QUADRUM no coincide');
    const expectedPermisos = before.map((r) => ({ idModFront: r.IDMOD_FRONT, idModulo: r.IDMODULO, canRead: r.CAN_READ, canCreate: r.CAN_CREATE, canUpdate: r.CAN_UPDATE, canDelete: r.CAN_DELETE, activo: r.ACTIVO }));
    const secret = require('node:crypto').randomBytes(32).toString('hex');
    process.env.ADMIN_ROLE_IDS = '0';
    delete process.env.ADMIN_ROLE_ID; delete process.env.ADMIN_NIVELES; delete process.env.ADMIN_NIVEL;
    const module = await Test.createTestingModule({ imports: [PassportModule.register({ defaultStrategy: 'jwt' })], controllers: [AccessController], providers: [JwtStrategy,
      { provide: AccessService, useValue: service }, { provide: ConfigService, useValue: { getOrThrow: () => secret } },
      { provide: UsersService, useValue: { findAuthById: async id => ({ IDUSUARIO: id, ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }) } },
      { provide: AuditService, useValue: { log: async () => {} } }, { provide: SessionTimeoutService, useValue: { assertActiveSession: async () => {} } },
    ] }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true }, forbidNonWhitelisted: true }));
    await app.init();
    const token = jwt.sign({ sub: 9, username: 'TEST', roleId: 0, nivel: 77777, sid: 'test' }, secret);
    const body = { idModFront: 20008, canRead: true, canCreate: false, canUpdate: true, canDelete: false, activo: true, expectedPermisos };
    const url='/access/grupos-front/8003/permisos-crud-front';
    const http=request(app.getHttpServer());
    const signActor = actor => jwt.sign({sub:actor.sub,roleId:actor.roleId,username:'TEST',nivel:77777,sid:'test'},secret);
    const readUrl='/access/grupos-front/8003/relaciones-crud-candidatas';
    await http.get(readUrl).set('Authorization','Bearer '+signActor(reader)).expect(200);
    await http.get(readUrl).set('Authorization','Bearer '+signActor(denied)).expect(403);
    await http.put(url).set('Authorization','Bearer '+signActor(reader)).send(body).expect(403);
    await http.put(url).send(body).expect(401);
    const response = await request(app.getHttpServer()).put('/access/grupos-front/8003/permisos-crud-front').set('Authorization', `Bearer ${token}`).send(body);
    if (response.status !== 200) throw new Error(`HTTP esperado 200, recibido ${response.status}: ${JSON.stringify(response.body)}`);
    const during = await query(selectGroup);
    await http.put(url).set('Authorization','Bearer '+token).send(body).expect(409);
    if(JSON.stringify(await query(selectGroup))!==JSON.stringify(during)) throw Error('Cambio tras conflicto');
    if (during.length !== before.length || during.filter((r) => r.IDMOD_FRONT === 20008).some((r) => r.CAN_CREATE)) throw new Error('Expansión no aplicada');
    if (JSON.stringify(before.filter((r) => r.IDMOD_FRONT !== 20008)) !== JSON.stringify(during.filter((r) => r.IDMOD_FRONT !== 20008))) throw new Error('Otro Front fue modificado');
    await tx.rollback();
  } catch (error) { try { await tx.rollback(); } catch (_) {} throw error; }
  finally { if (app) await app.close(); }
  const after = (await pool.request().query(selectGroup)).recordset;
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Postflight difiere de preimagen');
  const result = { identity, utc: new Date().toISOString(), group: 8003, front: 20008, pairCount: 2, groupRows: before.length, httpStatus: 200, get:200, noTotal:403, totalWithoutAdminWrite:403, unauthenticated:401, stale:409, rollbackEqual: true, note: 'HTTP in-process y JWT de prueba; servicio real con adaptador SQL en transacción revertida; membresías DEV para lectura, ADMIN y sesiones simulados.' };
  fs.writeFileSync(path.join(root, 'outputs', `crud_front_http_rollback_dev_${Date.now()}.json`), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
