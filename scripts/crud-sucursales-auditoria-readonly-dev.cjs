const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function read(t){if(!/^\s*SELECT\b/i.test(t))throw Error('Solo SELECT');return(await pool.request().query(t)).recordset;}
async function main(){await pool.connect();const identity=(await read('SELECT DB_NAME() db,@@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const rows=await read("SELECT a.IDUSUARIO,u.IDROL,u.NIVEL,u.ESTATUS,a.ACTION,COUNT_BIG(*) total,MIN(a.FCNR) primera,MAX(a.FCNR) ultima FROM dbo.AUDIT_LOG a LEFT JOIN dbo.USUARIO u ON u.IDUSUARIO=a.IDUSUARIO WHERE a.MODULO='sucursales' AND a.ACTION IN ('POST','PATCH','DELETE') GROUP BY a.IDUSUARIO,u.IDROL,u.NIVEL,u.ESTATUS,a.ACTION ORDER BY a.IDUSUARIO,a.ACTION");
 const result={identity,utc:new Date().toISOString(),rows,limitations:'AUDIT_LOG disponible en DEV; no captura clientes sin auditoría, usuarios externos, retención anterior o ambientes distintos. No prueba autorización actual.'};fs.writeFileSync(path.join(root,'outputs','crud_sucursales_auditoria_readonly_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
