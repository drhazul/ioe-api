const fs=require('node:fs'),path=require('node:path'),sql=require('mssql'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env'))),action=process.argv[2];
if(!['--apply','--verify','--rollback'].includes(action))throw Error('Uso: --apply, --verify, --rollback');
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO'||!env.DB_USER||!env.DB_PASS)throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const dir=path.join(root,'outputs','crud_rechazo_sp_instalacion_dev_20261219'),name='dbo.sp_ordenes_trabajo_regresar_tienda_rechazar_lote';
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const definition=fs.readFileSync(path.join(root,'sql','2026-10-16_ordenes_trabajo_regresar_tienda_rechazo.sql'),'utf8').replace(/^\s*GO\s*$/gmi,'').trim();
const trial=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_rechazo_sp_ensayo_dev.json'),'utf8'));if(digest(definition)!==trial.sha256)throw Error('Definición distinta al ensayo');
const positive=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_rechazo_sp_real_rollback_dev.json'),'utf8'));
const denied=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_rechazo_sucursal_ajena_dev.json'),'utf8'));
if(!positive.orderRestored||!positive.historyRestored||!positive.procedureAbsent||denied.error!==58342||!denied.orderUnchanged||!denied.procedureAbsent)throw Error('Ensayos incompletos');
async function main(){await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 fs.mkdirSync(dir,{recursive:true});const evidence=path.join(dir,`postflight_${action.slice(2)}.json`);if(fs.existsSync(evidence))throw Error('Acción ya registrada');
 const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let during;
 try{const req=()=>new sql.Request(tx);const lock=await req().query("SELECT OBJECT_ID('dbo.sp_ordenes_trabajo_regresar_tienda_rechazar_lote','P') id, OBJECT_DEFINITION(OBJECT_ID('dbo.sp_ordenes_trabajo_regresar_tienda_rechazar_lote','P')) definition");const before=lock.recordset[0];
  if(action==='--apply'){if(before.id)throw Error('SP existente: no sobrescribir');fs.writeFileSync(path.join(dir,'preimagen_apply.json'),JSON.stringify({identity,before,sourceHash:digest(definition)},null,2)+'\n',{flag:'wx'});await req().batch(definition);}
  else {const applied=JSON.parse(fs.readFileSync(path.join(dir,'postflight_apply.json'),'utf8'));if(!before.id||digest(before.definition)!==applied.definitionHash)throw Error('Definición cambió; no revertir');
   if(action==='--rollback'){const dependencies=await req().query("SELECT OBJECT_NAME(referencing_id) name FROM sys.sql_expression_dependencies WHERE referenced_id=OBJECT_ID('dbo.sp_ordenes_trabajo_regresar_tienda_rechazar_lote')");if(dependencies.recordset.length)throw Error('Existen dependencias registradas; no revertir');await req().batch(`DROP PROCEDURE ${name}`);}}
  during=(await req().query(`SELECT OBJECT_ID('${name}','P') id, OBJECT_DEFINITION(OBJECT_ID('${name}','P')) definition`)).recordset[0];if(action==='--rollback'?during.id:!during.id)throw Error('Postcondición inesperada');await tx.commit();
 }catch(e){try{await tx.rollback()}catch(_){}throw e;}
 const after=(await pool.request().query(`SELECT OBJECT_ID('${name}','P') id, OBJECT_DEFINITION(OBJECT_ID('${name}','P')) definition`)).recordset[0];if((after.id||null)!==(during.id||null)||(after.definition||null)!==(during.definition||null))throw Error('Postflight difiere');
 const result={identity,utc:new Date().toISOString(),action,objectExists:!!after.id,definitionHash:after.definition?digest(after.definition):null,sourceHash:digest(definition),limitations:'Reversa comprueba definición y dependencias SQL registradas; no detecta SQL dinámico ni clientes externos.'};fs.writeFileSync(evidence,JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
