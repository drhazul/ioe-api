require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const { AccessService } = require('../dist/modules/access/access.service');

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
  let before;
  try {
    let pending = Promise.resolve();
    const query = (text, params = []) => {
      if (!/^\s*SELECT\b/i.test(text) && !/^\s*UPDATE dbo\.GRUPMOD_FRONT_PERM SET CAN_READ/i.test(text)) throw new Error('SQL fuera del ensayo permitido');
      const work = pending.then(async () => {
        const req = new sql.Request(tx);
        params.forEach((value, index) => req.input(String(index), value));
        return (await req.query(text)).recordset || [];
      });
      pending = work.then(() => undefined, () => undefined);
      return work;
    };
    const manager = { query, transaction: async (fn) => fn(manager) };
    const modRepo = { find: () => query('SELECT IDMODULO,CODIGO,NOMBRE,ACTIVO FROM dbo.MODULO') };
    const service = new AccessService(modRepo, {}, {}, {}, {}, {}, { manager }, {}, {}, {}, {});
    service.getGrupoFrontMods = async (id) => {
      if (id !== 8003) throw new Error('Grupo fuera del ensayo');
      return query(`SELECT mf.IDMOD_FRONT AS idModFront,mf.CODIGO AS codigo,mf.NOMBRE AS nombre,mf.DEPTO AS depto,mf.ACTIVO AS activo
        FROM dbo.GRUPMOD_FRONT_MOD gm JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT=gm.IDMOD_FRONT WHERE gm.IDGRUPMOD_FRONT=@0`, [id]);
    };
    before = await query(selectGroup);
    const target = before.filter((r) => r.IDMOD_FRONT === 20008);
    if (target.length !== 2 || target.some((r) => !r.CAN_READ || !r.CAN_CREATE || !r.CAN_UPDATE || r.CAN_DELETE || !r.ACTIVO)) throw new Error('Preimagen QUADRUM no coincide');
    const expectedPermisos = before.map((r) => ({ idModFront: r.IDMOD_FRONT, idModulo: r.IDMODULO, canRead: r.CAN_READ, canCreate: r.CAN_CREATE, canUpdate: r.CAN_UPDATE, canDelete: r.CAN_DELETE, activo: r.ACTIVO }));
    await service.setSingleFrontCrudPermissions(8003, { idModFront: 20008, canRead: true, canCreate: false, canUpdate: true, canDelete: false, activo: true, expectedPermisos });
    const during = await query(selectGroup);
    if (during.length !== before.length || during.filter((r) => r.IDMOD_FRONT === 20008).some((r) => r.CAN_CREATE)) throw new Error('Expansión no aplicada a ambos Backend');
    if (JSON.stringify(before.filter((r) => r.IDMOD_FRONT !== 20008)) !== JSON.stringify(during.filter((r) => r.IDMOD_FRONT !== 20008))) throw new Error('Otro Front fue modificado');
    await tx.rollback();
  } catch (error) { try { await tx.rollback(); } catch (_) {} throw error; }
  const after = (await pool.request().query(selectGroup)).recordset;
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Postflight difiere de preimagen');
  const result = { identity, utc: new Date().toISOString(), group: 8003, front: 20008, pairCount: 2, groupRows: before.length, rollbackEqual: true, service: 'AccessService.setSingleFrontCrudPermissions', note: 'Ensayo transaccional revertido; sin HTTP ni JWT.' };
  const out = path.join(root, 'outputs', 'crud_front_service_rollback_dev.json');
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
