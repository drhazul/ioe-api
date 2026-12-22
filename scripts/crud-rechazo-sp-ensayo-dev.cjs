const fs=require('node:fs'),path=require('node:path'),sql=require('mssql'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const file=path.join(root,'sql','2026-10-16_ordenes_trabajo_regresar_tienda_rechazo.sql');
const name='dbo.sp_ordenes_trabajo_regresar_tienda_rechazar_lote';
async function main(){await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')) .recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const exists=async()=>Boolean((await pool.request().query(`SELECT OBJECT_ID('${name}','P') id`)).recordset[0].id);
 if(await exists())throw Error('Procedimiento existe; no sobrescribir');
 const definition=fs.readFileSync(file,'utf8').replace(/^\s*GO\s*$/gmi,'').trim();
 const cases=[{name:'sin_sucursales',admin:0,allowed:'',expected:58345},{name:'sucursal_ajena',admin:0,allowed:'DF24',expected:58342},{name:'total_sin_lista',admin:1,allowed:'',expected:58342}];
 const results=[];
 for(const c of cases){const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let caught;
  try{const req=()=>new sql.Request(tx);const check=(await req().query(`SELECT OBJECT_ID('${name}','P') id`)).recordset[0];if(check.id)throw Error('Procedimiento apareció durante ensayo');
   await req().batch(definition);
   try{await req().input('IORDS',sql.NVarChar(sql.MAX),'ORD_INEXISTENTE_PRUEBA').input('MOTIVO',sql.NVarChar(500),'ensayo tecnico').input('IS_ADMIN',sql.Bit,c.admin).input('ALLOWED_SUCS',sql.NVarChar(sql.MAX),c.allowed).execute(name);throw Error('Se esperaba rechazo');}catch(e){if(e.number!==c.expected)throw e;caught=e.number;}
  }finally{try{await tx.rollback()}catch(e){if(!/aborted|rolled back/i.test(e.message))throw e;}}
  if(await exists())throw Error('Procedimiento persistió tras rollback');results.push({case:c.name,error:caught,objectAbsent:true});
 }
 const result={identity,utc:new Date().toISOString(),sha256:crypto.createHash('sha256').update(definition).digest('hex'),results,limitations:'DDL temporal por transacción, órdenes inexistentes y rollback; no ejecuta UPDATE ni prueba trigger, alcance para registros reales, concurrencia o UAT.'};
 fs.writeFileSync(path.join(root,'outputs','crud_rechazo_sp_ensayo_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
