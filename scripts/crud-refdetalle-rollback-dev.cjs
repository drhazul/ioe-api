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
  const { RefDetalleEntity } = require('../dist/modules/refdetalle/refdetalle.entity');
  const { RefDetalleService } = require('../dist/modules/refdetalle/refdetalle.service');
  const assert = require('node:assert/strict');
  const ds = new DataSource({
    type: 'mssql',
    host: env.DB_HOST.trim(),
    port: 1434,
    database: identity.db,
    username: env.DB_USER,
    password: env.DB_PASS,
    options: { encrypt: false, trustServerCertificate: true },
    entities: [...entities, RefDetalleEntity],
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
    const candidates = await ds.query(`
      SELECT u.IDUSUARIO sub,u.IDROL roleId,u.USERNAME username,u.SUC suc
      FROM dbo.USUARIO u WHERE u.ESTATUS='ACTIVO' AND u.SUC='DF01'
      ORDER BY u.IDUSUARIO`);
    let actor;
    for (const user of candidates) {
      const flags = await api.getEffectiveCrudPermissions(user,'PV_CAJAS','refdetalle',true);
      const scope = await api.getUserBranchScope(user,'PV_CAJAS');
      if (!scope.accesoTotal && flags.canRead && flags.canCreate && flags.canUpdate && flags.canDelete &&
          (!scope.sucursales.length || scope.sucursales.includes(user.suc))) {
        actor = user;
        break;
      }
    }
    assert(actor, 'Falta actor DF01 no total');
    const [folio] = await ds.query(`SELECT TOP 1 IDFOL idfol,CLIEN idc FROM dbo.PV_CTR_FOL_ASVR
      WHERE SUC='DF01' AND CLIEN>1 AND IDFOL IS NOT NULL ORDER BY IDFOL DESC`);
    assert(folio);
    const idref = 'DEV-REF-' + require('node:crypto').randomUUID();
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction('SERIALIZABLE');
    try {
      const [pre] = await runner.query(`SELECT DB_NAME() db,@@SERVERNAME servidor,
        (SELECT COUNT(*) FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.REF_DETALLE') AND is_disabled=0) triggers`);
      assert(pre.db===identity.db && pre.servidor===identity.servidor && pre.triggers===0);
      const repo = runner.manager.getRepository(RefDetalleEntity);
      const service = new RefDetalleService(repo, {
        transaction: (...args) => args.at(-1)(runner.manager),
        createQueryRunner: () => ({
          query: runner.query.bind(runner), connect: async()=>{}, startTransaction: async()=>{},
          commitTransaction: async()=>{}, rollbackTransaction: async()=>{}, release: async()=>{},
        }),
      }, api);
      const dto = {...folio,idref,suc:actor.suc,rfcEmisor:'XAXX010101000',tipo:'TARJETA',impt:1};
      await service.createForPv(dto,actor);
      const list = await service.findByFolioForPv({...folio,tipo:dto.tipo},actor);
      assert(list.some(r=>r.IDREF===idref));
      await service.assignForPv({idref,idfol:folio.idfol},actor);
      assert.equal((await service.findOne(idref,actor)).ESTATUS,'PROCESADO');
      await assert.rejects(service.update(idref,{SUC:'ZZ99'},actor),e=>e.status===403);
      await service.removeForPv(idref,folio.idfol,actor);
      assert.equal(await repo.countBy({IDREF:idref}),0);
      await service.create({IDREF:idref,SUC:'DF01',IDFOL:folio.idfol,IMPT:1},actor);
      const direct = await service.findAll(actor);
      assert(direct.some(row => row.IDREF === idref));
      await service.update(idref,{IMPT:2},actor);
      assert.equal(Number((await service.findOne(idref,actor)).IMPT),2);
      await service.remove(idref,actor);
      assert.equal(await repo.countBy({IDREF:idref}),0);
    } finally {
      try { await runner.rollbackTransaction(); } finally { await runner.release(); }
    }
    assert.equal(await ds.getRepository(RefDetalleEntity).countBy({IDREF:idref}),0);
    console.log({identity, pv:'RCUD', direct:'RCUD + list', outside:403, rollback:true});
  } finally {
    await ds.destroy();
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.close());
