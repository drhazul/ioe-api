const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function read(t){if(!/^\s*SELECT\b/i.test(t))throw Error('Solo SELECT');return(await pool.request().query(t)).recordset;}
async function main(){await pool.connect();const identity=(await read('SELECT DB_NAME() db,@@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const modules=await read("SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WHERE CODIGO IN ('dat-suc','sucursales') ORDER BY CODIGO");
 const front=await read("SELECT IDMOD_FRONT,CODIGO,ACTIVO FROM dbo.MOD_FRONT WHERE CODIGO='SUCURSALES'");
 const groups=await read("SELECT g.IDGRUPMOD_FRONT,g.NOMBRE,g.ACTIVO FROM dbo.GRUPMOD_FRONT g JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE f.CODIGO='SUCURSALES'");
 const audits=await read("SELECT TOP (30) IDUSUARIO,ACTION,MODULO,ENTIDAD,FCNR FROM dbo.AUDIT_LOG WHERE MODULO IN ('dat-suc','sucursales') AND ACTION IN ('POST','PATCH','DELETE')");
 const result={identity,utc:new Date().toISOString(),modules,front,groups,audits,limitations:'Muestra de auditoría TOP 30 sin orden; no demuestra ausencia de uso, clientes externos o llamadas no auditadas. Solo SELECT.'};fs.writeFileSync(path.join(root,'outputs','crud_sucursales_preflight_readonly_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
