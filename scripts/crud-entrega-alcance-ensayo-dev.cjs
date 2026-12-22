const fs=require('node:fs'),path=require('node:path'),sql=require('mssql'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const hash=s=>crypto.createHash('sha256').update(s).digest('hex'),name='dbo.sp_ordenes_trabajo_entregar_lote';
async function main(){await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const old=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_entregar_sp_preflight_readonly_dev.json'),'utf8')).objects.find(x=>x.name==='sp_ordenes_trabajo_entregar_lote').sha256;
 const patch=fs.readFileSync(path.join(root,'sql','2026-12-19_entregar_lote_alcance_dev.sql'),'utf8');
 const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let error;
 try{const req=()=>new sql.Request(tx);const before=(await req().query(`SELECT OBJECT_DEFINITION(OBJECT_ID('${name}')) definition`)).recordset[0].definition;if(hash(before)!==old)throw Error('Definición anterior cambió');await req().batch(patch);
  try{await req().input('IORDS',sql.NVarChar(sql.MAX),'ORD_INEXISTENTE_PRUEBA').input('FIRMA_CLIENTE',sql.NVarChar(sql.MAX),'firma-tecnica').input('IS_ADMIN',sql.Bit,0).input('ALLOWED_SUCS',sql.NVarChar(sql.MAX),'').execute(name);throw Error('Acceso vacío permitido');}catch(e){if(e.number!==58224)throw e;error=e.number;}
 }finally{try{await tx.rollback()}catch(e){if(!/aborted|rolled back/i.test(e.message))throw e;}}
 const after=(await pool.request().query(`SELECT OBJECT_DEFINITION(OBJECT_ID('${name}')) definition`)).recordset[0].definition;if(hash(after)!==old)throw Error('Definición no restaurada');
 const result={identity,utc:new Date().toISOString(),error,oldHash:old,patchHash:hash(patch),originalRestored:true,limitations:'ALTER temporal revertido; prueba solo lista vacía sin total y orden inexistente. No cubre clientes externos, acceso permitido, firma real ni UAT.'};fs.writeFileSync(path.join(root,'outputs','crud_entrega_alcance_ensayo_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
