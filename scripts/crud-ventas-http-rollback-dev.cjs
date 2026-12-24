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
    const [front, , linksRepo, rolesRepo, usersRepo] = entities.map((e) =>
      ds.getRepository(e),
    );
    const me = new MeService(
      linksRepo,
      rolesRepo,
      null,
      null,
      front,
      usersRepo,
    );
    const assert = require('node:assert/strict');
    const { Test } = require('@nestjs/testing');
    const { PassportModule } = require('@nestjs/passport');
    const { ConfigService } = require('@nestjs/config');
    const { ValidationPipe } = require('@nestjs/common');
    const jwt = require('jsonwebtoken'),
      request = require('supertest');
    const secret = require('node:crypto').randomBytes(32).toString('hex');
    const { JwtStrategy } = require('../dist/modules/auth/jwt.strategy');
    const {
      SessionTimeoutService,
    } = require('../dist/modules/auth/session-timeout.service');
    const { UsersService } = require('../dist/modules/users/users.service');
    const { AuditService } = require('../dist/modules/audit/audit.service');
    const {
      VentasController,
    } = require('../dist/modules/ventas/ventas.controller');
    const { VentasService } = require('../dist/modules/ventas/ventas.service');
    const {
      VentasPdfService,
    } = require('../dist/modules/ventas/ventas-pdf.service');
    const {
      VentasExcelService,
    } = require('../dist/modules/ventas/ventas-excel.service');
    const users = await ds.query(
      "SELECT IDUSUARIO,USERNAME,IDROL,NIVEL,SUC,ESTATUS,FORZAR_CAMBIO_PASS FROM dbo.USUARIO WHERE USERNAME IN ('5001','freddymh06') AND ESTATUS='ACTIVO' AND FORZAR_CAMBIO_PASS=0",
    );
    assert.equal(users.length, 2);
    const runner = ds.createQueryRunner();
    const report = {
      identity,
      utc: new Date().toISOString(),
      session: 'simulada',
      checks: {},
    };
    const snapshot =
      'SELECT ANIO,SUC,BASE,ACTUALIZADO_POR FROM dbo.VENTAS_PROYECCION_CONFIG WHERE ANIO=2099';
    let app;
    try {
      await runner.connect();
      let omitBranch;
      const ventas = new VentasService(
        {
          query: async (sql, params) => {
            const rows = await runner.manager.query(sql, params);
            if (omitBranch && /FROM dbo[.]USR_MOD_SUC/i.test(sql))
              return rows.filter((r) => r.SUC !== omitBranch);
            return rows;
          },
        },
        api,
      );
      const mod = await Test.createTestingModule({
        imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
        controllers: [VentasController],
        providers: [
          JwtStrategy,
          { provide: ConfigService, useValue: { getOrThrow: () => secret } },
          {
            provide: UsersService,
            useValue: {
              findAuthById: async (id) => users.find((u) => u.IDUSUARIO === id),
            },
          },
          {
            provide: SessionTimeoutService,
            useValue: { assertActiveSession: async () => {} },
          },
          { provide: AuditService, useValue: { log: async () => {} } },
          { provide: VentasService, useValue: ventas },
          { provide: AccessService, useValue: api },
          { provide: MeService, useValue: me },
          { provide: VentasPdfService, useValue: {} },
          { provide: VentasExcelService, useValue: new VentasExcelService(ventas) },
        ],
      }).compile();
      app = mod.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({ transform: true, whitelist: true }),
      );
      await app.init();
      const http = request(app.getHttpServer());
      await http.get('/ventas/sucursales').expect(401);
      const plan = [];
      for (const name of ['5001', 'freddymh06']) {
        const u = users.find((x) => x.USERNAME === name);
        const actor = {
          sub: u.IDUSUARIO,
          idUsuario: u.IDUSUARIO,
          username: name,
          roleId: u.IDROL,
          suc: u.SUC,
          nivel: u.NIVEL,
          sid: 'test',
        };
        const auth = 'Bearer ' + jwt.sign(actor, secret, { expiresIn: '3m' });
        const flags = await api.getEffectiveCrudPermissions(
          actor,
          'MOD_VENTAS',
          'MOD_VENTAS',
        );
        const scope = await api.getUserBranchScope(actor, 'MOD_VENTAS');
        assert(!scope.accesoTotal && scope.sucursales.length);
        const edit = name === 'freddymh06';
        assert(
          flags.canRead && flags.canCreate === edit && flags.canUpdate === edit,
        );
        const list = (
          await http
            .get('/ventas/sucursales')
            .set('Authorization', auth)
            .expect(200)
        ).body;
        await http
          .head('/ventas/sucursales')
          .set('Authorization', auth)
          .expect(200);
        const codes = list.map((x) => x.suc).filter((x) => x !== 'CORDOBA');
        // Contrato del corte DEV: las exclusiones de análisis no revocan asignaciones.
        const excluded = ['DF02', 'DF03', 'DF10', 'OM01'];
        const expected = scope.sucursales.filter((s) => !excluded.includes(s));
        assert.deepEqual([...codes].sort(), expected.sort());
        const cordoba = ['DF04', 'DF14', 'DF24'];
        assert(cordoba.every((s) => codes.includes(s)));
        assert.equal(list.filter((r) => r.suc === 'CORDOBA').length, 1);
        const outside =
          (
            await ds.query(
              "SELECT SUC FROM dbo.DAT_SUC WHERE SUC <> '000' ORDER BY SUC",
            )
          )
            .map((x) => x.SUC.trim().toUpperCase())
            .find((x) => x && !scope.sucursales.includes(x)) || 'NO_ASIGNADA';
        assert(codes.length > 1);
        plan.push({
          auth,
          name,
          edit,
          own: codes[0],
          outside,
          omitted: cordoba.find((s) => s !== codes[0]),
          codes,
        });
        report.checks[name] = {
          flags,
          assigned: scope.sucursales.length,
          listed: codes.length,
          outsideReal: outside !== 'NO_ASIGNADA',
        };
        const exported = await http
          .get('/ventas/export/excel')
          .query({ tipo: 'productos', desde: '2026-11-01', hasta: '2026-11-30', suc: codes[0] })
          .set('Authorization', auth)
          .buffer(true)
          .parse((response, callback) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => callback(null, Buffer.concat(chunks)));
          })
          .expect(200);
        assert.equal(exported.body.subarray(0, 2).toString(), 'PK');
        const ExcelJS = require('exceljs');
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(exported.body);
        const sheet = workbook.getWorksheet('Detalle por unidades');
        assert(sheet);
        sheet.eachRow((row) => {
          if (row.number > 8 && row.getCell(4).value) assert(codes.includes(String(row.getCell(4).value)));
        });
        report.checks[name].excel = { status: 200, alcanceValido: true };
      }
      await runner.startTransaction('SERIALIZABLE');
      await runner.query('SET LOCK_TIMEOUT 4000');
      assert.deepEqual(await runner.query(snapshot), []);
      assert.deepEqual(
        await runner.query(
          "SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.VENTAS_PROYECCION_CONFIG') AND is_disabled=0",
        ),
        [],
      );
      for (const { auth, name, edit, own, outside, omitted, codes } of plan) {
        const save = (suc, base) =>
          http
            .put('/ventas/proyeccion/configuracion')
            .set('Authorization', auth)
            .send({
              anioObjetivo: 2099,
              suc,
              crecimientoConservador: 0.05,
              crecimientoBase: base,
              crecimientoOptimista: 0.2,
            });
        omitBranch = omitted;
        try {
          const limited = await http
            .get('/ventas/sucursales')
            .set('Authorization', auth)
            .expect(200);
          assert.deepEqual(
            limited.body.map((r) => r.suc).sort(),
            codes.filter((s) => s !== omitted).sort(),
          );
          await save('CORDOBA', 0.1).expect(403);
          report.checks[name].partialCordoba = { hidden: true, put: 403 };
          await http
            .get('/ventas/resumen')
            .query({ desde: '2026-01-01', hasta: '2026-01-02', suc: omitted })
            .set('Authorization', auth)
            .expect(403);
          await save(omitted, 0.1).expect(403);
          report.checks[name].simulatedReducedScope = {
            hidden: true,
            get: 403,
            put: 403,
          };
        } finally {
          omitBranch = undefined;
        }
        await save(outside, 0.1).expect(403);
        await save('', 0.1).expect(403);
        assert.deepEqual(await runner.query(snapshot), []);
        for (const rate of [0.1, 0.12]) {
          await save(own, rate).expect(edit ? 200 : 403);
          const saved = await runner.query(snapshot);
          assert.equal(saved.length, edit ? 1 : 0);
          if (edit) {
            assert.equal(saved[0].SUC, own);
            assert.equal(Number(saved[0].BASE), rate);
            assert.equal(saved[0].ACTUALIZADO_POR, name);
          }
        }
        Object.assign(report.checks[name], {
          get: 200,
          head: 200,
          putAssigned: edit ? 200 : 403,
          putOutside: 403,
          putGlobal: 403,
        });
      }
    } finally {
      try {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
      } finally {
        await runner.release();
        if (app) await app.close();
      }
    }
    assert.deepEqual(await ds.query(snapshot), []);
    report.rollbackEqual = true;
    const file = 'crud_ventas_http_rollback_' + Date.now() + '.json';
    fs.writeFileSync(
      path.join(root, 'outputs', file),
      JSON.stringify(report, null, 2),
      { flag: 'wx' },
    );
    console.log(file, JSON.stringify(report));
  } finally {
    await ds.destroy();
  }
}
main()
  .catch((e) => {
    console.error(e.message, e.stack?.split('\n').slice(1, 3));
    process.exitCode = 1;
  })
  .finally(() => pool.close());
