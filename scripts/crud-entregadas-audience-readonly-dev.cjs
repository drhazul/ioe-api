const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function query(t){if(!/^\s*SELECT\b/i.test(t))throw Error('Solo SELECT');return(await pool.request().query(t)).recordset;}
async function main(){await pool.connect();const identity=(await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const users=await query("SELECT IDUSUARIO,USERNAME,IDROL,SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO'");
 const direct=await query('SELECT IDUSUARIO,IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE ACTIVO=1');
 const roles=await query('SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO=1');
 const audience=users.flatMap(u=>{const own=direct.filter(x=>Number(x.IDUSUARIO)===Number(u.IDUSUARIO)),effective=own.length?own:roles.filter(x=>Number(x.IDROL)===Number(u.IDROL)),ids=effective.map(x=>Number(x.IDGRUPMOD_FRONT)),matched=ids.filter(x=>[4003,6003,7003,10006].includes(x));return matched.length?[{id:u.IDUSUARIO,username:u.USERNAME,role:u.IDROL,groups:matched,total:ids.includes(0)}]:[]});
 const result={identity,utc:new Date().toISOString(),audience,limitations:'Membresía actual con precedencia por usuario; no valida sesiones, roles de negocio ni actividad histórica.'};fs.writeFileSync(path.join(root,'outputs','crud_entregadas_audience_readonly_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1}).finally(()=>pool.close());
