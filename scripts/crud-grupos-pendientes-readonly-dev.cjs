const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function main(){await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const rows=(await pool.request().query(`SELECT g.IDGRUPMOD_FRONT grupo,g.NOMBRE grupo_nombre,f.CODIGO front,
  COUNT(p.IDMODULO) permisos
 FROM dbo.GRUPMOD_FRONT g JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
 JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT
 LEFT JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT=gm.IDGRUPMOD_FRONT AND p.IDMOD_FRONT=gm.IDMOD_FRONT AND p.ACTIVO=1
 LEFT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1
 WHERE g.ACTIVO=1 AND f.ACTIVO=1 GROUP BY g.IDGRUPMOD_FRONT,g.NOMBRE,f.CODIGO
 HAVING SUM(CASE WHEN m.IDMODULO IS NOT NULL THEN 1 ELSE 0 END)=0 ORDER BY f.CODIGO,g.IDGRUPMOD_FRONT`)).recordset;
 const result={identity,utc:new Date().toISOString(),rows,limitations:'Pares activos sin filas CRUD activas con Backend activo; no demuestra uso, autorización de negocio ni consumidores externos.'};const suffix=process.argv[2]||'dev';if(!/^[a-z0-9_-]+$/i.test(suffix))throw Error('Nombre de corte inválido');const outputPath=path.join(root,'outputs',`crud_grupos_pendientes_readonly_${suffix}.json`);fs.writeFileSync(outputPath,JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify({outputPath,...result})+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
