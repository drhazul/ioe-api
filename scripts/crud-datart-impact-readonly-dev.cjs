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
async function query(text, params = []) {
  if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo consultas SELECT');
  const req = pool.request();
  params.forEach((value, index) => req.input(String(index), value));
  return (await req.query(text)).recordset;
}
async function main() {
  await pool.connect();
  const identity = (await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const users = await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO'");
  const catalogGroups = new Set((await query(`SELECT g.IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT g
    JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT
    WHERE g.ACTIVO=1 AND f.ACTIVO=1 AND f.CODIGO='DAT_JAA_CAT'`)).map((r) => Number(r.IDGRUPMOD_FRONT)));
  const massUsers = new Set((await query("SELECT DISTINCT UPPER(LTRIM(RTRIM(USUARIO_CARGA))) AS usuario FROM dbo.DAT_ART_MASIVA_TMP WHERE USUARIO_CARGA IS NOT NULL")).map((r) => r.usuario));
  const auditRows = await query("SELECT IDUSUARIO,ACTION,COUNT_BIG(*) AS eventos FROM dbo.AUDIT_LOG WHERE MODULO='datart' AND ACTION IN ('POST','PATCH','DELETE') GROUP BY IDUSUARIO,ACTION");
  const userRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1', [where.IDUSUARIO]) };
  const roleRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1', [where.IDROL]) };
  const service = new AccessService({}, {}, {}, {}, {}, {}, { manager: { query } }, roleRepo, userRepo, {}, {});
  const count = { read: 0, create: 0, update: 0, delete: 0, scopeTotal: 0, scopeAssigned: 0, scopeOwnFallback: 0, scopeNone: 0 };
  const catalog = { assignedOrTotal: 0, withoutRead: 0, withoutCreate: 0, withoutUpdate: 0, withoutDelete: 0 };
  const massive = { distinctRecordedIdentities: massUsers.size, activeMatched: 0, activeMatchedWithoutUpdate: 0, unmatchedIdentities: massUsers.size };
  const audit = { totalEvents: 0, activeMatchedEvents: 0, activeMatchedEventsWithoutFlag: 0, activeMatchedUsersWithoutFlag: 0 };
  const affected = [];
  for (const item of auditRows) audit.totalEvents += Number(item.eventos);
  for (const row of users) {
    const user = { sub: row.IDUSUARIO, idUsuario: row.IDUSUARIO, roleId: row.IDROL, username: row.USERNAME, suc: row.SUC };
    const flags = await service.getEffectiveCrudPermissions(user, 'DAT_JAA_CAT', 'datart', true);
    let missingLoggedOperation = false;
    for (const entry of auditRows.filter((item) => Number(item.IDUSUARIO) === Number(row.IDUSUARIO))) {
      const amount = Number(entry.eventos);
      audit.activeMatchedEvents += amount;
      const permitted = entry.ACTION === 'POST' ? (flags.canCreate && flags.canUpdate) : entry.ACTION === 'PATCH' ? flags.canUpdate : flags.canDelete;
      if (!flags.canRead || !permitted) {
        audit.activeMatchedEventsWithoutFlag += amount;
        missingLoggedOperation = true;
      }
    }
    if (missingLoggedOperation) audit.activeMatchedUsersWithoutFlag++;
    const own = await userRepo.find({ where: { IDUSUARIO: row.IDUSUARIO } });
    const groups = own.length ? own : await roleRepo.find({ where: { IDROL: row.IDROL } });
    if (missingLoggedOperation) affected.push({ idUsuario: row.IDUSUARIO, username: row.USERNAME, idRol: row.IDROL, assignmentSource: own.length ? 'usuario' : 'rol', groupIds: groups.map((g) => Number(g.IDGRUPMOD_FRONT)), flags, events: auditRows.filter((item) => Number(item.IDUSUARIO) === Number(row.IDUSUARIO)).map((item) => ({ action: item.ACTION, count: Number(item.eventos) })) });
    if (groups.some((r) => Number(r.IDGRUPMOD_FRONT) === 0 || catalogGroups.has(Number(r.IDGRUPMOD_FRONT)))) {
      catalog.assignedOrTotal++;
      if (!flags.canRead) catalog.withoutRead++;
      if (!flags.canRead || !flags.canCreate) catalog.withoutCreate++;
      if (!flags.canRead || !flags.canUpdate) catalog.withoutUpdate++;
      if (!flags.canRead || !flags.canDelete) catalog.withoutDelete++;
    }
    const username = String(row.USERNAME ?? '').trim().toUpperCase();
    if (massUsers.has(username)) {
      massive.activeMatched++;
      if (!flags.canRead || !flags.canUpdate) massive.activeMatchedWithoutUpdate++;
      massUsers.delete(username);
    }
    for (const [name, key] of [['read', 'canRead'], ['create', 'canCreate'], ['update', 'canUpdate'], ['delete', 'canDelete']]) if (flags.canRead && flags[key]) count[name]++;
    const scope = await service.getUserBranchScope(user, 'DAT_JAA_CAT');
    if (scope.accesoTotal) count.scopeTotal++;
    else if (scope.sucursales.length) count.scopeAssigned++;
    else if (typeof row.SUC === 'string' && row.SUC.trim() && row.SUC.trim() !== '000' && !row.SUC.includes(',')) count.scopeOwnFallback++;
    else count.scopeNone++;
  }
  massive.unmatchedIdentities = massUsers.size;
  const result = { identity, utc: new Date().toISOString(), activeUsers: users.length, count, catalog, massive, audit, affected, flagsDefinition: 'Conteos por bandera exigen R y la operacion; no cruzan sucursal. POST de audit requiere C y U de manera conservadora pues puede ser carga masiva.', scopeDefinition: 'Simulacion de DatArtAccess: total explicito, asignaciones activas o sucursal propia distinta de 000 y sin comas', limitations: 'Corte de usuarios activos; historial de staging solo identifica cargas retenidas y no prueba exito ni uso individual actual. AUDIT_LOG puede ser incompleto y POST combina alta y carga; no comprueba sesiones JWT, consumidores externos ni autorizacion de una sucursal concreta. Las rutas actuales datart no aplican estas banderas.' };
  const out = path.join(root, 'outputs', 'crud_datart_impact_readonly_dev_v5.json');
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
