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
  const actual = await query(`SELECT CAN_CREATE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=8003 AND IDMOD_FRONT=20008 AND IDMODULO=2022 AND ACTIVO=1`);
  if (actual.length !== 1 || !actual[0].CAN_CREATE) throw new Error('Permiso aplicado no coincide');
  const users = await query("SELECT IDUSUARIO,IDROL FROM dbo.USUARIO WHERE ESTATUS='ACTIVO'");
  const userRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1', [where.IDUSUARIO]) };
  const roleRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1', [where.IDROL]) };
  const service = new AccessService({}, {}, {}, {}, {}, {}, { manager: { query } }, roleRepo, userRepo, {}, {});
  let effective8003 = 0, expanded = 0, unchanged = 0;
  for (const user of users) {
    const own = await userRepo.find({ where: { IDUSUARIO: user.IDUSUARIO } });
    const assignments = own.length ? own : await roleRepo.find({ where: { IDROL: user.IDROL } });
    const ids = [...new Set(assignments.map((r) => Number(r.IDGRUPMOD_FRONT)))];
    if (!ids.includes(8003)) continue;
    effective8003++;
    const flags = await service.getEffectiveCrudPermissions({ idUsuario: user.IDUSUARIO, roleId: user.IDROL }, 'FACTURA_QUADRUM', 'cfdi_correo', true);
    let priorCreate = ids.includes(0);
    const otherIds = ids.filter((id) => id !== 0 && id !== 8003);
    if (!priorCreate && otherIds.length) {
      const params = otherIds.map((_, i) => `@${i}`).join(',');
      const rows = await query(`SELECT TOP (1) p.CAN_CREATE FROM dbo.GRUPMOD_FRONT_PERM p
        JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT
        JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT=p.IDMOD_FRONT
        JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
        WHERE p.IDGRUPMOD_FRONT IN (${params}) AND p.ACTIVO=1 AND g.ACTIVO=1 AND f.ACTIVO=1 AND m.ACTIVO=1
        AND f.CODIGO='FACTURA_QUADRUM' AND m.CODIGO='cfdi_correo' AND p.CAN_CREATE=1`, otherIds);
      priorCreate = rows.length > 0;
    }
    if (flags.canCreate && !priorCreate) expanded++;
    else if (flags.canCreate === priorCreate) unchanged++;
    else throw new Error('Posible pérdida inesperada; revisar');
  }
  const result = { identity, utc: new Date().toISOString(), activeUsers: users.length, effectiveGroup8003: effective8003, gainedCreate: expanded, unchangedCreate: unchanged, source: 'AccessService explicitTotalOnly=true; comparación hipotética pre-cambio', limitations: 'Solo CAN_CREATE de cfdi_correo; no comprueba sucursales, endpoint ni permisos especiales.' };
  const out = path.join(root, 'outputs', 'crud_quadrum_effective_readonly_dev.json');
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
