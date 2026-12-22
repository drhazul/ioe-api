/* DEV only: catalogue entries, without grants or membership changes. */
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const env = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', '.env')));
const dir = path.join(__dirname, '..', 'outputs', 'dat_form_catalog_dev');
const mode = process.argv[2];
if (!['preflight', 'apply', 'verify', 'rollback'].includes(mode)) throw Error('preflight|apply|verify|rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({server:'172.16.100.40', port:1434, database:'IOEDESARROLLO', user:env.DB_USER, password:env.DB_PASS, options:{encrypt:false,trustServerCertificate:true}});
function write(name, data) { fs.mkdirSync(dir,{recursive:true}); fs.writeFileSync(path.join(dir,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'}); }
async function identity(request) { const r=(await request.query('SELECT DB_NAME() db, @@SERVERNAME serverName')).recordset[0]; if(r.db!=='IOEDESARROLLO'||r.serverName!=='dd7842d7ba7e') throw Error('Identidad DEV incorrecta'); return r; }
async function rows(request) { return (await request.query("SELECT 'front' kind, IDMOD_FRONT id, CODIGO code, NOMBRE name, ACTIVO active FROM dbo.MOD_FRONT WHERE UPPER(LTRIM(RTRIM(CODIGO)))='ADMIN_DAT_FORM' UNION ALL SELECT 'backend', IDMODULO, CODIGO, NOMBRE, ACTIVO FROM dbo.MODULO WHERE UPPER(LTRIM(RTRIM(CODIGO)))='DAT-FORM' ORDER BY kind")).recordset; }
async function main(){ await pool.connect(); const id=await identity(pool.request());
 if(mode==='preflight'){const state=await rows(pool.request());if(state.length)throw Error('Códigos existentes');write('preflight.json',{identity:id,at:new Date().toISOString(),rows:state});console.log('preflight OK');return;}
 if(mode==='apply'){
  const pre=JSON.parse(fs.readFileSync(path.join(dir,'preflight.json'),'utf8')); if(pre.identity.db!==id.db||pre.identity.serverName!==id.serverName||pre.rows.length!==0||Date.now()-Date.parse(pre.at)>3600000)throw Error('Preflight inválido o vencido');
  write('apply-intent.json',{identity:id,at:new Date().toISOString(),codes:['ADMIN_DAT_FORM','dat-form']});
  const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let committed=false;
  try{const req=new sql.Request(tx); await identity(req);if((await rows(req)).length)throw Error('Códigos existentes; abortado');
   const front=(await req.query("INSERT INTO dbo.MOD_FRONT (CODIGO,NOMBRE,ACTIVO,FCNR) OUTPUT INSERTED.IDMOD_FRONT id,INSERTED.CODIGO code,CONVERT(varchar(33),INSERTED.FCNR,126) stamp VALUES (N'ADMIN_DAT_FORM',N'Administración de formas de pago',1,SYSUTCDATETIME())")).recordset[0];
   const backend=(await req.query("INSERT INTO dbo.MODULO (CODIGO,NOMBRE,ACTIVO,FCNR) OUTPUT INSERTED.IDMODULO id,INSERTED.CODIGO code,CONVERT(varchar(33),INSERTED.FCNR,126) stamp VALUES (N'dat-form',N'Administración de formas de pago',1,SYSUTCDATETIME())")).recordset[0];
   await tx.commit();committed=true;write('apply.json',{identity:id,at:new Date().toISOString(),front,backend});
  }catch(err){if(!committed)try{await tx.rollback()}catch(rollback){throw Error('Resultado incierto: '+err.message+'; rollback: '+rollback.message)}throw err;}
 }
 const applied=JSON.parse(fs.readFileSync(path.join(dir,'apply.json'),'utf8'));const state=await rows(pool.request());if(state.length!==2||!state.some(x=>x.kind==='front'&&x.id===applied.front.id&&x.active)||!state.some(x=>x.kind==='backend'&&x.id===applied.backend.id&&x.active))throw Error('Postflight difiere');
 const counts=(await pool.request().input('f',sql.Int,applied.front.id).input('b',sql.Int,applied.backend.id).query('SELECT (SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_MOD WHERE IDMOD_FRONT=@f) links,(SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=@f OR IDMODULO=@b) grants,(SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_MODULO WHERE IDMODULO=@b) legacyLinks')).recordset[0];
 if(Number(counts.links)||Number(counts.grants)||Number(counts.legacyLinks))throw Error('Postflight encontró referencias');
 if(mode==='rollback'){
  write('rollback-intent.json',{identity:id,at:new Date().toISOString(),front:applied.front,backend:applied.backend});
  const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let committed=false;
  try{const req=new sql.Request(tx);await identity(req);const current=await rows(req);if(JSON.stringify(current)!==JSON.stringify(state))throw Error('Catálogo cambió');
   req.input('f',sql.Int,applied.front.id).input('b',sql.Int,applied.backend.id).input('fs',sql.VarChar(33),applied.front.stamp).input('bs',sql.VarChar(33),applied.backend.stamp);
   await req.query("DELETE FROM dbo.MODULO WHERE IDMODULO=@b AND CODIGO=N'dat-form' AND NOMBRE=N'Administración de formas de pago' AND ACTIVO=1 AND CONVERT(varchar(33),FCNR,126)=@bs AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@b) AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_MODULO WHERE IDMODULO=@b); IF @@ROWCOUNT<>1 THROW 51001,'Backend cambió o tiene referencias',1; DELETE FROM dbo.MOD_FRONT WHERE IDMOD_FRONT=@f AND CODIGO=N'ADMIN_DAT_FORM' AND NOMBRE=N'Administración de formas de pago' AND ACTIVO=1 AND DEPTO IS NULL AND CONVERT(varchar(33),FCNR,126)=@fs AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_MOD WHERE IDMOD_FRONT=@f) AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=@f); IF @@ROWCOUNT<>1 THROW 51002,'Front cambió o tiene referencias',1;");
   await tx.commit();committed=true;write('rollback.json',{identity:id,at:new Date().toISOString(),front:applied.front,backend:applied.backend});
  }catch(err){if(!committed)try{await tx.rollback()}catch(rollback){throw Error('Resultado incierto: '+err.message+'; rollback: '+rollback.message)}throw err;}
  if((await rows(pool.request())).length)throw Error('Postflight rollback no vacío');console.log('rollback OK');return;
 }
 if(mode==='verify')write('verify.json',{identity:id,at:new Date().toISOString(),rows:state,counts});console.log(JSON.stringify({mode,rows:state,counts}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.close());
