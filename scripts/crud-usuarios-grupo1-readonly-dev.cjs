const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function read(t){if(!/^\s*SELECT\b/i.test(t))throw Error('Solo SELECT');return(await pool.request().query(t)).recordset;}
async function main(){await pool.connect();const identity=(await read('SELECT DB_NAME() db,@@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const group=await read("SELECT IDGRUPMOD_FRONT,NOMBRE,ACTIVO FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=1");
 const front=await read("SELECT f.IDMOD_FRONT,f.CODIGO,f.ACTIVO FROM dbo.GRUPMOD_FRONT_MOD gm JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE gm.IDGRUPMOD_FRONT=1 ORDER BY f.CODIGO");
 const users=await read('SELECT IDUSUARIO,IDGRUPMOD_FRONT,ACTIVO FROM dbo.USR_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=1 ORDER BY IDUSUARIO');
 const roles=await read('SELECT IDROL,IDGRUPMOD_FRONT,ACTIVO FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=1 ORDER BY IDROL');
 const grants=await read("SELECT p.IDGRUPMOD_FRONT,m.CODIGO backend,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO WHERE p.IDGRUPMOD_FRONT=1 AND f.CODIGO='USUARIOS'");
 const backend=await read("SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WHERE CODIGO='users'");
 const result={identity,utc:new Date().toISOString(),group,front,users,roles,grants,backend,limitations:'Membresías y catálogo actuales; no prueba asignaciones futuras, usuarios de otros ambientes ni uso externo. Solo SELECT.'};fs.writeFileSync(path.join(root,'outputs','crud_usuarios_grupo1_readonly_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
