const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function read(text){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');return(await pool.request().query(text)).recordset;}
async function main(){await pool.connect();const identity=(await read('SELECT DB_NAME() db, @@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const columns=await read("SELECT OBJECT_NAME(c.object_id) tabla,c.name columna,TYPE_NAME(c.user_type_id) tipo,c.is_nullable nullable FROM sys.columns c WHERE c.object_id IN (OBJECT_ID('dbo.PV_CTR_ORDS'),OBJECT_ID('dbo.DAT_LAB')) AND c.name IN ('IORD','IDFOL','SUC','TIPO','ESTSEGU','ESTATUS','FCNMOD','LABOR','ID') ORDER BY tabla,columna");
 const triggers=await read("SELECT OBJECT_NAME(parent_id) tabla,name,is_disabled FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.PV_CTR_ORDS') ORDER BY name");
 const objects=await read("SELECT OBJECT_NAME(referencing_id) consumidor,referenced_entity_name referencia FROM sys.sql_expression_dependencies WHERE referenced_entity_name='sp_ordenes_trabajo_regresar_tienda_rechazar_lote' ORDER BY consumidor");
 const db=(await read("SELECT compatibility_level,CONVERT(varchar(128),SERVERPROPERTY('ProductVersion')) version FROM sys.databases WHERE name=DB_NAME()"))[0];
 const result={identity,utc:new Date().toISOString(),db,columns,triggers,objects,limitations:'Metadatos registrados no detectan SQL dinámico o clientes externos. No se ejecutó ni instaló el procedimiento.'};fs.writeFileSync(path.join(root,'outputs','crud_rechazo_dependencias_readonly_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
