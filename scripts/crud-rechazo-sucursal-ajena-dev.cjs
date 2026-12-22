const fs=require('node:fs'),path=require('node:path'),sql=require('mssql'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const name='dbo.sp_ordenes_trabajo_regresar_tienda_rechazar_lote';const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function main(){await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const definition=fs.readFileSync(path.join(root,'sql','2026-10-16_ordenes_trabajo_regresar_tienda_rechazo.sql'),'utf8').replace(/^\s*GO\s*$/gmi,'').trim();const expected=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_rechazo_sp_ensayo_dev.json'),'utf8'));if(crypto.createHash('sha256').update(definition).digest('hex')!==expected.sha256)throw Error('Definición cambió');
 const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let before,iord,error;
 try{const req=()=>new sql.Request(tx);if((await req().query(`SELECT OBJECT_ID('${name}','P') id`)).recordset[0].id)throw Error('SP ya existe');
  const candidates=(await req().query("SELECT TOP(1) o.IORD FROM dbo.PV_CTR_ORDS o WITH (UPDLOCK,HOLDLOCK) LEFT JOIN dbo.DAT_LAB l ON l.ID=o.LABOR WHERE o.SUC='DF01' AND o.IORD LIKE 'DF01%' AND ISNULL(UPPER(LTRIM(RTRIM(l.SUC))),'')<>'DF24' AND TRY_CONVERT(float,o.ESTSEGU)=9 AND UPPER(LTRIM(RTRIM(ISNULL(o.TIPO,'')))) IN ('TALLADO','TALLER','BISELADO','BISEL') AND (SELECT COUNT(*) FROM dbo.PV_CTR_ORDS x WHERE x.IORD=o.IORD)=1 ORDER BY o.IORD")).recordset;if(candidates.length!==1)throw Error('Sin orden candidata');iord=candidates[0].IORD;
  before=(await req().input('iord',sql.NVarChar(255),iord).query('SELECT * FROM dbo.PV_CTR_ORDS WITH (HOLDLOCK) WHERE IORD=@iord')).recordset;
  await req().batch(definition);
  try{await req().input('IORDS',sql.NVarChar(sql.MAX),iord).input('MOTIVO',sql.NVarChar(500),'ensayo tecnico').input('IS_ADMIN',sql.Bit,0).input('ALLOWED_SUCS',sql.NVarChar(sql.MAX),'DF24').execute(name);throw Error('Se permitió sucursal ajena')}catch(e){if(e.number!==58342)throw e;error=e.number;}
 }finally{try{await tx.rollback()}catch(e){if(!/aborted|rolled back/i.test(e.message))throw e;}}
 const after=(await pool.request().input('iord',sql.NVarChar(255),iord).query('SELECT * FROM dbo.PV_CTR_ORDS WHERE IORD=@iord')).recordset;const object=(await pool.request().query(`SELECT OBJECT_ID('${name}','P') id`)).recordset[0].id;
 if(hash(before)!==hash(after)||object)throw Error('Orden modificada o SP persiste');
 const result={identity,utc:new Date().toISOString(),error,orderUnchanged:true,procedureAbsent:true,limitations:'Una orden real DF01 cuyo laboratorio no es DF24, sin UPDATE; no prueba concurrencia ni UAT.'};fs.writeFileSync(path.join(root,'outputs','crud_rechazo_sucursal_ajena_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
