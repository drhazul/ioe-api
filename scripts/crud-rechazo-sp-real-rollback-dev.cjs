const fs=require('node:fs'),path=require('node:path'),sql=require('mssql'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const file=path.join(root,'sql','2026-10-16_ordenes_trabajo_regresar_tienda_rechazo.sql'),name='dbo.sp_ordenes_trabajo_regresar_tienda_rechazar_lote';
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function main(){await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const definition=fs.readFileSync(file,'utf8').replace(/^\s*GO\s*$/gmi,'').trim();const expected=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_rechazo_sp_ensayo_dev.json'),'utf8'));if(hashDefinition(definition)!==expected.sha256)throw Error('Definición cambió');
 const exists=async()=>Boolean((await pool.request().query(`SELECT OBJECT_ID('${name}','P') id`)).recordset[0].id);if(await exists())throw Error('SP ya existe');
 const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let before,histBefore,iord,identityBefore,identityAfter,changed;
 try{const req=()=>new sql.Request(tx);if((await req().query(`SELECT OBJECT_ID('${name}','P') id`)).recordset[0].id)throw Error('SP apareció');
  const rows=(await req().query("SELECT TOP(1) o.IORD,o.SUC FROM dbo.PV_CTR_ORDS o WITH (UPDLOCK,HOLDLOCK) WHERE o.SUC='DF01' AND o.IORD LIKE 'DF01%' AND TRY_CONVERT(float,o.ESTSEGU)=9 AND UPPER(LTRIM(RTRIM(ISNULL(o.TIPO,'')))) IN ('TALLADO','TALLER','BISELADO','BISEL') AND (SELECT COUNT(*) FROM dbo.PV_CTR_ORDS x WHERE x.IORD=o.IORD)=1 ORDER BY o.IORD")).recordset;if(rows.length!==1)throw Error('Sin orden candidata única');iord=rows[0].IORD;
  const order=()=>req().input('iord',sql.NVarChar(255),iord).query('SELECT * FROM dbo.PV_CTR_ORDS WITH (UPDLOCK,HOLDLOCK) WHERE IORD=@iord');
  const hist=()=>req().input('iord',sql.NVarChar(255),iord).query('SELECT * FROM dbo.PV_CTR_ORDS_FLUJO_HIST WITH (HOLDLOCK) WHERE IORD=@iord ORDER BY ID');
  before=(await order()).recordset;histBefore=(await hist()).recordset;identityBefore=(await req().query("SELECT CONVERT(varchar(40),IDENT_CURRENT('dbo.PV_CTR_ORDS_FLUJO_HIST')) value")).recordset[0].value;
  await req().batch(definition);
  await req().input('IORDS',sql.NVarChar(sql.MAX),iord).input('MOTIVO',sql.NVarChar(500),'ensayo tecnico rollback').input('IS_ADMIN',sql.Bit,0).input('ALLOWED_SUCS',sql.NVarChar(sql.MAX),'DF01').execute(name);
  changed=(await order()).recordset;if(changed.length!==1||Number(changed[0].ESTSEGU)!==5)throw Error('Flujo no cambió a 5');
  await tx.rollback();
 }catch(e){try{await tx.rollback()}catch(_){}throw e;}
 const after=(await pool.request().input('iord',sql.NVarChar(255),iord).query('SELECT * FROM dbo.PV_CTR_ORDS WHERE IORD=@iord')).recordset;
 const histAfter=(await pool.request().input('iord',sql.NVarChar(255),iord).query('SELECT * FROM dbo.PV_CTR_ORDS_FLUJO_HIST WHERE IORD=@iord ORDER BY ID')).recordset;
 identityAfter=(await pool.request().query("SELECT CONVERT(varchar(40),IDENT_CURRENT('dbo.PV_CTR_ORDS_FLUJO_HIST')) value")).recordset[0].value;
 if(hash(before)!==hash(after)||hash(histBefore)!==hash(histAfter)||await exists())throw Error('Rollback o ausencia del SP no verificados');
 const result={identity,utc:new Date().toISOString(),flowDuring:5,orderRestored:true,historyRestored:true,procedureAbsent:true,identityBefore,identityAfter,limitations:'Una orden DEV real y SP temporal; rollback restaura filas, IDENTITY no transaccional puede avanzar y lectura es global. No prueba sucursal ajena, concurrencia ni UAT.'};fs.writeFileSync(path.join(root,'outputs','crud_rechazo_sp_real_rollback_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
function hashDefinition(s){return crypto.createHash('sha256').update(s).digest('hex')}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
