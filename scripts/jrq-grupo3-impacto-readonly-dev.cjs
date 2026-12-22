const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server:'172.16.100.40', port:1434, database:'IOEDESARROLLO', user:env.DB_USER, password:env.DB_PASS, options:{encrypt:false,trustServerCertificate:true}, connectionTimeout:10000, requestTimeout:30000 });
async function main() {
  await pool.connect();
  const identity=(await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e') throw new Error('Identidad incorrecta');
  const result=await pool.request().query(`
    WITH active_users AS (SELECT IDUSUARIO,IDROL FROM dbo.USUARIO WHERE ESTATUS='ACTIVO'),
    assignments AS (
      SELECT u.IDUSUARIO,u.IDROL,ug.IDGRUPMOD_FRONT FROM active_users u JOIN dbo.USR_GRUPMOD_FRONT ug ON ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1
      UNION ALL
      SELECT u.IDUSUARIO,u.IDROL,rg.IDGRUPMOD_FRONT FROM active_users u JOIN dbo.ROL_GRUPMOD_FRONT rg ON rg.IDROL=u.IDROL AND rg.ACTIVO=1
      WHERE NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1)
    ), effective AS (
      SELECT u.IDUSUARIO,u.IDROL,
      MAX(CASE WHEN a.IDGRUPMOD_FRONT=3 THEN 1 ELSE 0 END) AS group3,
      MAX(CASE WHEN a.IDGRUPMOD_FRONT=0 THEN 1 ELSE 0 END) AS total_explicit,
      MAX(CASE WHEN a.IDGRUPMOD_FRONT<>3 AND p.CAN_CREATE=1 THEN 1 ELSE 0 END) AS other_c,
      MAX(CASE WHEN a.IDGRUPMOD_FRONT<>3 AND p.CAN_UPDATE=1 THEN 1 ELSE 0 END) AS other_u,
      MAX(CASE WHEN a.IDGRUPMOD_FRONT<>3 AND p.CAN_DELETE=1 THEN 1 ELSE 0 END) AS other_d
      FROM active_users u LEFT JOIN assignments a ON a.IDUSUARIO=u.IDUSUARIO
      LEFT JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=a.IDGRUPMOD_FRONT AND g.ACTIVO=1
      LEFT JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT=7
      LEFT JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT AND p.IDMOD_FRONT=gm.IDMOD_FRONT AND p.IDMODULO=2026 AND p.ACTIVO=1
      LEFT JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT=p.IDMOD_FRONT AND mf.ACTIVO=1
      LEFT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1
      WHERE p.IDMODULO IS NULL OR (mf.IDMOD_FRONT IS NOT NULL AND m.IDMODULO IS NOT NULL)
      GROUP BY u.IDUSUARIO,u.IDROL
    )
    SELECT COUNT_BIG(*) AS usuarios_grupo3,
      SUM(CASE WHEN total_explicit=0 AND other_c=0 THEN 1 ELSE 0 END) AS potencial_nuevo_c,
      SUM(CASE WHEN total_explicit=0 AND other_u=0 THEN 1 ELSE 0 END) AS potencial_nuevo_u,
      SUM(CASE WHEN total_explicit=0 AND other_d=0 THEN 1 ELSE 0 END) AS potencial_nuevo_d,
      SUM(total_explicit) AS con_total_explicito
    FROM effective WHERE group3=1;`);
  const output={identity,utc:new Date().toISOString(),counts:result.recordset[0],limitations:'Compara asignaciones actuales con preimagen R-only del grupo 3; no verifica históricos de membresía, sesión real, sucursal ni reglas adicionales. Rutas JRQ no exponen borrado en el editor.'};
  fs.writeFileSync(path.join(root,'outputs','jrq_grupo3_impacto_readonly_dev.json'),JSON.stringify(output,null,2)+'\n',{flag:'wx'});
  process.stdout.write(JSON.stringify(output)+'\n');
}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
