require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
const {AccessService}=require('../dist/modules/access/access.service');
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function query(text,params=[]){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');const req=pool.request();params.forEach((v,i)=>req.input(String(i),v));return(await req.query(text)).recordset;}
async function main(){
 await pool.connect();const identity=(await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const userRepo={find:async()=>[{IDGRUPMOD_FRONT:9006}]},roleRepo={find:async()=>[]};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},roleRepo,userRepo,{},{}),user={sub:999999,roleId:999999};
 const datart=await access.getEffectiveCrudPermissions(user,'DAT_JAO_ORD','datart',true),orders=await access.getEffectiveCrudPermissions(user,'DAT_JAO_ORD','ordenes-trabajo',true),legacy=await access.getEffectiveCrudPermissions(user,'DAT_JAO_ORD','access',true),catalog=await access.getEffectiveCrudPermissions(user,'DAT_JAA_CAT','datart',true);
 for(const flags of [datart,orders,legacy])if(!flags.canRead||!flags.canCreate||!flags.canUpdate||!flags.canDelete)throw Error('Unión incompleta');
 if(catalog.canRead||catalog.canCreate||catalog.canUpdate||catalog.canDelete)throw Error('Permisos de otro Front se mezclaron');
 const result={identity,utc:new Date().toISOString(),datart,orders,legacy,catalog,limitations:'Membresía de grupo simulada; permisos reales DEV. No prueba usuario real, endpoints de órdenes ni UAT.'};
 fs.writeFileSync(path.join(root,'outputs','crud_taller_9006_union_dev_20261219','verify_resolver.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1}).finally(()=>pool.close());
