const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });
async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const sets = (await pool.request().query(`
    SELECT p.IDROL,p.IDGRUP_MODULO,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO
    FROM dbo.ROL_GRUP_MODULO_PERM p
    WHERE p.IDGRUP_MODULO=0 OR EXISTS (SELECT 1 FROM dbo.GRUPMOD_MODULO gm WHERE gm.IDGRUP_MODULO=p.IDGRUP_MODULO AND gm.IDMODULO=11)
    ORDER BY p.IDROL,p.IDGRUP_MODULO;
    SELECT gm.IDGRUP_MODULO,gm.IDMODULO FROM dbo.GRUPMOD_MODULO gm WHERE gm.IDMODULO=11 ORDER BY gm.IDGRUP_MODULO;
    SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO
    FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=7 AND IDMODULO IN (11,2026) ORDER BY IDGRUPMOD_FRONT,IDMODULO;
    SELECT q.IDROL,COUNT_BIG(*) AS activeUsers,SUM(q.directGroups) AS usersWithDirectGroups,SUM(q.effectiveGroup3) AS effectiveGroup3
    FROM (SELECT u.IDROL,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1) THEN 1 ELSE 0 END AS directGroups,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1 AND ug.IDGRUPMOD_FRONT=3)
        OR (NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1)
          AND EXISTS (SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rg WHERE rg.IDROL=u.IDROL AND rg.IDGRUPMOD_FRONT=3 AND rg.ACTIVO=1)) THEN 1 ELSE 0 END AS effectiveGroup3
      FROM dbo.USUARIO u WHERE u.ESTATUS='ACTIVO' AND u.IDROL IN (1,2,1002,15009)) q
    GROUP BY q.IDROL ORDER BY q.IDROL;`)).recordsets;
  const result = { identity, utc: new Date().toISOString(), legacyRolePerms: sets[0], legacyModuleLinks: sets[1], frontGrants: sets[2], roleCounts: sets[3], limitations: 'SELECT de configuración; no demuestra uso histórico ni autorización efectiva por usuario/sucursal. JWT en datart no consultaba estos permisos.' };
  const out = path.join(root, 'outputs', 'datart_legacy_permissions_readonly_dev_v3.json');
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify({ identity, utc: result.utc, legacyRolePerms: sets[0].length, activeLegacyRolePerms: sets[0].filter((r) => r.ACTIVO).length, legacyModuleLinks: sets[1].length, frontGrants: sets[2].length, roleCounts: sets[3], path: out }) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
