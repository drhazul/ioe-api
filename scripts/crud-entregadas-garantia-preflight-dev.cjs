const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function query(t){if(!/^\s*SELECT\b/i.test(t))throw Error('Solo SELECT');return(await pool.request().query(t)).recordset;}
async function main(){
 await pool.connect();const identity=(await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const roles=await query("SELECT IDROL,CODIGO,NOMBRE FROM dbo.ROL WHERE UPPER(LTRIM(RTRIM(CODIGO))) IN ('JEF_TALLER','ADMIN')");
 const assignments=await query('SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO=1 AND IDGRUPMOD_FRONT IN (4003,6003,7003,10006) ORDER BY IDGRUPMOD_FRONT,IDROL');
 const audit=await query(`SELECT TOP (20) a.IDUSUARIO,u.USERNAME,u.IDROL,a.FCNR FROM dbo.AUDIT_LOG a LEFT JOIN dbo.USUARIO u ON u.IDUSUARIO=a.IDUSUARIO WHERE a.MODULO='ordenes-trabajo' AND a.ACTION='POST' AND CASE WHEN ISJSON(a.METADATA_JSON)=1 THEN JSON_VALUE(a.METADATA_JSON,'$.url') ELSE NULL END LIKE '/ordenes-trabajo/%/garantia'`);
 const result={identity,utc:new Date().toISOString(),roles,assignments,audit,limitations:'Muestra limitada a 20 sin orden; AUDIT_LOG puede ser incompleto. Roles y membresías actuales no prueban uso vigente ni autorización histórica exacta. Solo SELECT.'};
 fs.writeFileSync(path.join(root,'outputs','crud_entregadas_garantia_preflight_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1}).finally(()=>pool.close());
