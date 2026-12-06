// Ensayo de DDL en esquema sintético y transacción revertida en IOEDESARROLLO.
require('dotenv').config({ path: '../../ioe-api/.env' });
const fs=require('fs'),path=require('path'),sql=require('mssql');
async function main(){
 if(process.env.DB_HOST!=='172.16.100.40'||Number(process.env.DB_PORT)!==1434||process.env.DB_NAME!=='IOEDESARROLLO')throw Error('DESTINO_INCORRECTO');
 const p=await new sql.ConnectionPool({server:process.env.DB_HOST,port:Number(process.env.DB_PORT),user:process.env.DB_USER,password:process.env.DB_PASS,database:process.env.DB_NAME,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000}).connect();
 const tx=new sql.Transaction(p);let active=false;const schema='qa_rifa_release';
 try{
  const pre=(await p.request().query("SELECT DB_NAME() db,@@SERVERNAME servidor,SCHEMA_ID('qa_rifa_release') esquema")).recordset[0];
  if(pre.db!=='IOEDESARROLLO'||pre.servidor!=='dd7842d7ba7e'||pre.esquema!=null)throw Error('PREFLIGHT_INCOMPATIBLE');
  await tx.begin();active=true;
  await new sql.Request(tx).query(`EXEC('CREATE SCHEMA ${schema}');
    CREATE TABLE ${schema}.PV_CTR_FOL_ASVR(IDFOL nvarchar(255) NOT NULL PRIMARY KEY);
    CREATE TABLE ${schema}.DAT_CTRL_CTAS(NDOC nvarchar(255) NOT NULL PRIMARY KEY,IDFOL nvarchar(255),CLIENT float,CTA nvarchar(255),IMPT decimal(19,4),CLSD int,FCND datetime);
    CREATE TABLE ${schema}.EMPRESA(idempresa int NOT NULL PRIMARY KEY,razon_social nvarchar(255));
    INSERT ${schema}.EMPRESA VALUES(1,N'IOE BUSINESS');
    CREATE TABLE ${schema}.DAT_SUC(SUC nvarchar(10) NOT NULL PRIMARY KEY,[DESC] nvarchar(255));
    INSERT ${schema}.DAT_SUC(SUC) VALUES('000'),('DF01'),('DF02'),('DF03'),('DF04'),('DF05'),('DF06'),('DF10'),('DF14'),('DF16'),('DF24'),('OM01');`);
  const dir=path.join(process.cwd(),'sql','2026-12-05_rifa_produccion_borrador');
  const files=['01_configuracion.sql','02_emisiones.sql','05_lineas.sql','06_precio_unitario.sql','07_evento_credito.sql','08_formas_pago.sql','09_devolucion_previa.sql','04_devolucion.sql','07_emitir_credito.sql','10_revision.sql','11_control_credito.sql','15_configuracion_1.sql','15_configuracion_2.sql','15_configuracion_3.sql','15_configuracion_4.sql','16_configuracion_inicial.sql','12_credito_preparar.sql','13_credito_confirmar.sql','14_sp_ps_pago_finalize.sql'];
  for(const file of files){
   let ddl=fs.readFileSync(path.join(dir,file),'utf8').replace(/IOELOCAL/g,'IOEDESARROLLO')
    .replace(/dbo\.PROMO_RIFA_/g,`${schema}.PROMO_RIFA_`)
    .replace(/dbo\.sp_promo_rifa_/g,`${schema}.sp_promo_rifa_`)
    .replace(/dbo\.sp_ps_creditos_preparar\b/g,`${schema}.sp_ps_creditos_preparar`)
    .replace(/dbo\.sp_ps_creditos_confirmar\b/g,`${schema}.sp_ps_creditos_confirmar`)
    .replace(/dbo\.sp_ps_pago_finalize\b/g,`${schema}.sp_ps_pago_finalize`)
    .replace(/dbo\.PV_CRED_FECHA_AUDIT/g,`${schema}.PV_CRED_FECHA_AUDIT`)
    .replace(/dbo\.PV_CRED_ABONO_REL/g,`${schema}.PV_CRED_ABONO_REL`);
   ddl=ddl.replace(/dbo\.IOE_CREDITOS_RELEASE_CFG\b/g,`${schema}.IOE_CREDITOS_RELEASE_CFG`);
   if(file==='11_control_credito.sql'||file.startsWith('15_configuracion_')||file==='16_configuracion_inicial.sql'){
    ddl=ddl.replace(/dbo\.PV_CTR_FOL_ASVR/g,`${schema}.PV_CTR_FOL_ASVR`).replace(/dbo\.DAT_CTRL_CTAS/g,`${schema}.DAT_CTRL_CTAS`)
      .replace(/dbo\.DAT_SUC\b/g,`${schema}.DAT_SUC`).replace(/dbo\.EMPRESA\b/g,`${schema}.EMPRESA`)
      .replace(/dbo\.DAT_CFG_DEF\b/g,`${schema}.DAT_CFG_DEF`).replace(/dbo\.EMPRESA_CFG_AUDIT\b/g,`${schema}.EMPRESA_CFG_AUDIT`)
      .replace(/dbo\.EMPRESA_CFG\b/g,`${schema}.EMPRESA_CFG`)
      .replace(/dbo\.fn_creditos_config_efectiva\b/g,`${schema}.fn_creditos_config_efectiva`)
      .replace(/dbo\.sp_creditos_config_get\b/g,`${schema}.sp_creditos_config_get`)
      .replace(/dbo\.sp_creditos_config_sucursal_set\b/g,`${schema}.sp_creditos_config_sucursal_set`)
      .replace(/dbo\.sp_creditos_config_set\b/g,`${schema}.sp_creditos_config_set`);
   }
   if(file==='14_sp_ps_pago_finalize.sql')ddl=ddl.replace('CONVERT(datetime, dbo.fn_ioe_business_datetime(SYSUTCDATETIME()))',"CONVERT(datetime, SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)')");
   await new sql.Request(tx).query(ddl);
   const state=(await new sql.Request(tx).query('SELECT @@TRANCOUNT n, XACT_STATE() estado')).recordset[0];
   if(state.n!==1||state.estado!==1)throw Error(`TRANSACCION_INCONSISTENTE ${file}`);
  }
  const check=(await new sql.Request(tx).query(`SELECT
   OBJECT_ID('${schema}.PROMO_RIFA_REVISION','U') revision,
   OBJECT_ID('${schema}.PV_CRED_ABONO_REL','U') abonos,
   OBJECT_ID('${schema}.sp_promo_rifa_emitir','P') emisor,
   COL_LENGTH('${schema}.PV_CTR_FOL_ASVR','FCNPGOCRED') fecha`)).recordset[0];
  if(Object.values(check).some(v=>v==null))throw Error('POSTFLIGHT_INCOMPLETO');
  await tx.rollback();active=false;
  const post=(await p.request().query("SELECT SCHEMA_ID('qa_rifa_release') esquema")).recordset[0];
  if(post.esquema!=null)throw Error('ROLLBACK_NO_CONFIRMADO');
  console.log(`PASS: ${files.length} borradores DDL en esquema sintético, transacción y rollback; sin datos persistentes.`);
 }finally{if(active)await tx.rollback();await p.close();}
}
main().catch(e=>{console.error('QA_DDL_ERROR',e.code||e.name,e.message);process.exitCode=1;});
