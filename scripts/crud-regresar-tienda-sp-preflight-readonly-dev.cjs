const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function read(text){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');return(await pool.request().query(text)).recordset;}
async function main(){await pool.connect();const identity=(await read('SELECT DB_NAME() db, @@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const objects=await read("SELECT name,type_desc FROM sys.objects WHERE schema_id=SCHEMA_ID('dbo') AND name IN ('sp_ordenes_trabajo_regresar_tienda_lote','sp_ordenes_trabajo_regresar_tienda_rechazar_lote','PV_CTR_ORDS','DAT_LAB') ORDER BY name");
 const front=await read("SELECT IDMOD_FRONT,CODIGO,NOMBRE,ACTIVO FROM dbo.MOD_FRONT WHERE CODIGO='DAT_JAO_ORD_REGRESAR_TIENDA'");
 const grants=await read("SELECT p.IDGRUPMOD_FRONT,m.CODIGO backend,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO WHERE f.CODIGO='DAT_JAO_ORD_REGRESAR_TIENDA'");
 const counts=await read("SELECT MODULO,COUNT_BIG(*) total FROM dbo.USR_MOD_SUC WHERE MODULO IN ('DAT_JAO_ORD','DAT_JAO_ORD_REGRESAR_TIENDA') AND ACTIVO=1 GROUP BY MODULO");
 const result={identity,utc:new Date().toISOString(),objects,front,grants,counts,limitations:'Catálogo DEV y asignaciones actuales; no prueba consumidores SQL externos, ejecución de procedimientos ni producción. Solo SELECT.'};fs.writeFileSync(path.join(root,'outputs','crud_regresar_tienda_sp_preflight_readonly_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
