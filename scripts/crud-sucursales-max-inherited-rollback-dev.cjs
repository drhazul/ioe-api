require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const { AccessService } = require('../dist/modules/access/access.service');
const { getFrontBackendCandidates } = require('../dist/modules/access/front-backend-catalog');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
const select = "SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=1 ORDER BY IDMOD_FRONT,IDMODULO";
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw Error('Identidad DEV incorrecta');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let before;
  let seededBackend;
  try {
    let pending = Promise.resolve();
    const query = (text, params = []) => {
      if (!/^\s*(SELECT\b|INSERT INTO dbo\.GRUPMOD_FRONT_PERM\b|UPDATE dbo\.GRUPMOD_FRONT_PERM SET CAN_READ\b|DELETE FROM dbo\.GRUPMOD_FRONT_PERM\b)/i.test(text)) throw Error('SQL fuera del ensayo');
      const work = pending.then(async () => { const req = new sql.Request(tx); params.forEach((value, index) => req.input(String(index), value)); return (await req.query(text)).recordset || []; });
      pending = work.then(() => undefined, () => undefined);
      return work;
    };
    const manager = { query, transaction: async (fn) => fn(manager) };
    const modules = await query('SELECT IDMODULO,CODIGO,NOMBRE,ACTIVO FROM dbo.MODULO');
    const service = new AccessService({ find: async () => modules }, {}, {}, {}, {}, {}, { manager }, {}, {}, {}, {});
    service.getGrupoFrontMods = async (id) => {
      if (id !== 1) throw Error('Grupo inesperado');
      return query('SELECT mf.IDMOD_FRONT idModFront,mf.CODIGO codigo,mf.NOMBRE nombre,mf.DEPTO depto,mf.ACTIVO activo FROM dbo.GRUPMOD_FRONT_MOD gm JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT=gm.IDMOD_FRONT WHERE gm.IDGRUPMOD_FRONT=@0', [id]);
    };
    const membership = (await query('SELECT (SELECT COUNT(*) FROM dbo.USR_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=1)+(SELECT COUNT(*) FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=1) n'))[0].n;
    if (membership !== 0) throw Error('Grupo tiene membresías');
    before = await query(select);
    if (before.length) throw Error('Grupo tiene grants persistentes; aborta ensayo');
    const backendCodes = getFrontBackendCandidates('SUCURSALES');
    const frontRows = await query("SELECT IDMOD_FRONT FROM dbo.MOD_FRONT WHERE CODIGO='SUCURSALES' AND ACTIVO=1");
    if (frontRows.length !== 1) throw Error('Front SUCURSALES ambiguo/inactivo');
    const frontId = Number(frontRows[0].IDMOD_FRONT);
    const candidates = backendCodes.map((code) => {
      const found = modules.filter((row) => row.CODIGO.trim().toLowerCase() === code.toLowerCase() && Number(row.ACTIVO) === 1);
      if (found.length !== 1) throw Error(`Backend ${code} ambiguo/inactivo`);
      return { code, id: Number(found[0].IDMODULO) };
    });
    if (candidates.length < 2) throw Error('Ensayo requiere varios Backend para probar herencia');
    const seed = candidates[0];
    seededBackend = seed.code;
    await query('INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO) VALUES (1,@0,@1,1,0,1,0,1)', [frontId, seed.id]);
    const snapshot = (await query(select)).map((row) => ({ idModFront: Number(row.IDMOD_FRONT), idModulo: Number(row.IDMODULO), canRead: !!row.CAN_READ, canCreate: !!row.CAN_CREATE, canUpdate: !!row.CAN_UPDATE, canDelete: !!row.CAN_DELETE, activo: !!row.ACTIVO }));
    await service.setSingleFrontCrudPermissions(1, { idModFront: frontId, canRead: true, canCreate: false, canUpdate: false, canDelete: false, activo: true, expectedPermisos: snapshot });
    const after = (await query(select)).map((row) => ({ idModFront: Number(row.IDMOD_FRONT), idModulo: Number(row.IDMODULO), canRead: !!row.CAN_READ, canCreate: !!row.CAN_CREATE, canUpdate: !!row.CAN_UPDATE, canDelete: !!row.CAN_DELETE, activo: !!row.ACTIVO }));
    if (after.length !== candidates.length || after.some((row) => !row.activo || !row.canRead || row.canCreate || !row.canUpdate || row.canDelete) || candidates.some((backend) => !after.some((row) => row.idModulo === backend.id))) throw Error('No se propagó máximo R+U a todos los Backend');
    await tx.rollback();
  } catch (error) { try { await tx.rollback(); } catch (_) {} throw error; }
  const afterRollback = (await pool.request().query(select)).recordset;
  if (JSON.stringify(before) !== JSON.stringify(afterRollback)) throw Error('Postflight no coincide con estado previo');
  const result = { identity, utc: new Date().toISOString(), group: 1, front: 'SUCURSALES', seededBackend, requested: 'R', inheritedMaximum: 'R+U', allBackendsReceivedMaximum: true, persistentChanges: 0, rollbackEqual: true, limitations: 'Prueba lógica de ampliación de mapa Backend mediante servicio real; sin miembros ni grants persistentes. No prueba HTTP/JWT ni concurrencia.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_sucursales_max_inherited_rollback_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((error) => { process.stderr.write(error.message + '\n'); process.exitCode = 1; }).finally(() => pool.close());

