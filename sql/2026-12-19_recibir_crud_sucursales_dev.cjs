const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const action = process.argv[2];
if (!['--ensayo','--apply','--rollback'].includes(action)) throw Error('Uso: --ensayo, --apply o --rollback');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) throw Error('Destino DEV incorrecto');
const baseline = JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_recibir_preflight_readonly_dev.json'),'utf8'));
const impact = JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_recibir_impacto_grupos_readonly_dev.json'),'utf8'));
if (baseline.identity.db !== 'IOEDESARROLLO' || baseline.identity.servidor !== 'dd7842d7ba7e') throw Error('Preflight incorrecto');
const pool = new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const dir = path.join(root,'outputs','crud_recibir_crud_scope_dev_20261219');
const norm = v => String(v || '').trim().toUpperCase();
const key = (u,s) => `${norm(u)}|${norm(s)}`;
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const groups = [7003,9004,9005,10006];
const audience = baseline.audience.filter(a => !a.total);
const desired = audience.flatMap(a => a.scopes.filter(s => s.MODULO === 'DAT_JAO_ORD' && s.ACTIVO).map(s => ({user:s.USUARIO,suc:s.SUC})));
if (baseline.audience.length !== 20 || audience.length !== 16 || desired.length !== 57 || baseline.audience.filter(a=>!a.total&&!a.linked.length).some(a=>!a.groups.includes(9003)) || baseline.audience.some(a=>a.scopes.some(s=>s.MODULO==='DAT_JAO_ORD_RECIBIR'))) throw Error('Preflight requiere conciliación');
const grantQuery = `SELECT p.IDGRUPMOD_FRONT,p.IDMOD_FRONT,p.IDMODULO,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,CONVERT(varchar(33),p.FCNR,126) FCNR FROM dbo.GRUPMOD_FRONT_PERM p WITH (UPDLOCK,HOLDLOCK) JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT WHERE f.CODIGO='DAT_JAO_ORD_RECIBIR' ORDER BY p.IDGRUPMOD_FRONT,p.IDMODULO`;
const scopeQuery = `SELECT MODULO,USUARIO,SUC,ACTIVO,CONVERT(varchar(33),FCNR,126) FCNR FROM dbo.USR_MOD_SUC WITH (UPDLOCK,HOLDLOCK) WHERE MODULO='DAT_JAO_ORD_RECIBIR' ORDER BY USUARIO,SUC`;
const linkQuery = `SELECT gm.IDGRUPMOD_FRONT,gm.IDMOD_FRONT FROM dbo.GRUPMOD_FRONT_MOD gm WITH (UPDLOCK,HOLDLOCK) JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE f.CODIGO='DAT_JAO_ORD_RECIBIR' ORDER BY gm.IDGRUPMOD_FRONT`;
async function main() {
 await pool.connect();
 const identity=(await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];
 if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e') throw Error('Identidad DEV incorrecta');
 fs.mkdirSync(dir,{recursive:true});
 const evidence=path.join(dir,`postflight_${action.slice(2)}.json`);
 if(fs.existsSync(evidence)) throw Error('Acción ya registrada');
 if(action==='--apply'&&!fs.existsSync(path.join(dir,'postflight_ensayo.json'))) throw Error('Falta ensayo');
 const tx=new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
 try {
  const req=()=>new sql.Request(tx);
  const grants=(await req().query(grantQuery)).recordset;
  const scopes=(await req().query(scopeQuery)).recordset;
  const links=(await req().query(linkQuery)).recordset;
  const checks=(await req().query(`SELECT g.IDGRUPMOD_FRONT,f.IDMOD_FRONT FROM dbo.GRUPMOD_FRONT g WITH (HOLDLOCK) JOIN dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK) ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT JOIN dbo.MOD_FRONT f WITH (HOLDLOCK) ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE g.ACTIVO=1 AND f.ACTIVO=1 AND f.CODIGO='DAT_JAO_ORD_RECIBIR' ORDER BY g.IDGRUPMOD_FRONT;
   SELECT IDMODULO FROM dbo.MODULO WITH (HOLDLOCK) WHERE CODIGO='ordenes-trabajo' AND ACTIVO=1;
   SELECT IDUSUARIO,USERNAME,IDROL,SUC FROM dbo.USUARIO WITH (HOLDLOCK) WHERE ESTATUS='ACTIVO' AND IDROL IN (1,7002,9002,9003,9004) ORDER BY IDUSUARIO;
   SELECT IDUSUARIO,IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WITH (HOLDLOCK) WHERE ACTIVO=1;
   SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WITH (HOLDLOCK) WHERE ACTIVO=1;
   SELECT USUARIO,SUC,ACTIVO FROM dbo.USR_MOD_SUC WITH (UPDLOCK,HOLDLOCK) WHERE MODULO='DAT_JAO_ORD' ORDER BY USUARIO,SUC;
   SELECT name FROM sys.triggers WHERE parent_id IN (OBJECT_ID('dbo.USR_MOD_SUC'),OBJECT_ID('dbo.GRUPMOD_FRONT_PERM'),OBJECT_ID('dbo.GRUPMOD_FRONT_MOD')) AND is_disabled=0;
   SELECT parent_object_id,COUNT(*) total FROM sys.foreign_keys WHERE parent_object_id IN (OBJECT_ID('dbo.USR_MOD_SUC'),OBJECT_ID('dbo.GRUPMOD_FRONT_PERM')) AND is_disabled=0 AND is_not_trusted=0 GROUP BY parent_object_id;`)).recordsets;
  const expectedGroups=action==='--rollback'?[7003,9003,9004,9005,10006]:groups;
  if(!equal(checks[0].map(x=>x.IDGRUPMOD_FRONT),expectedGroups)||new Set(checks[0].map(x=>x.IDMOD_FRONT)).size!==1||checks[1].length!==1||checks[1][0].IDMODULO!==2028||checks[6].length||checks[7].length!==2||checks[7].some(x=>x.total!==2)) throw Error('Catálogo o esquema cambió');
  const front=checks[0][0].IDMOD_FRONT;
  const allUsers=(await req().query("SELECT IDUSUARIO,IDROL FROM dbo.USUARIO WITH (HOLDLOCK) WHERE ESTATUS='ACTIVO' ORDER BY IDUSUARIO")).recordset;
  const currentGroup=allUsers.filter(u=>{const own=checks[3].filter(x=>x.IDUSUARIO===u.IDUSUARIO);return (own.length?own:checks[4].filter(x=>x.IDROL===u.IDROL)).some(x=>x.IDGRUPMOD_FRONT===9003)}).map(u=>({id:u.IDUSUARIO,role:u.IDROL}));
  const expectedGroup=impact.audience.filter(a=>a.affected.includes(9003)).map(a=>({id:a.id,role:a.role}));
  if(!equal(currentGroup,expectedGroup))throw Error('Audiencia de grupo 9003 cambió');
  const current=checks[2].map(u=>{const direct=checks[3].filter(x=>x.IDUSUARIO===u.IDUSUARIO);const assigned=direct.length?direct:checks[4].filter(x=>x.IDROL===u.IDROL);return {id:u.IDUSUARIO,username:u.USERNAME,role:u.IDROL,suc:u.SUC,source:direct.length?'usuario':'rol',groups:assigned.map(x=>x.IDGRUPMOD_FRONT).sort((a,b)=>a-b)};});
  const expected=baseline.audience.map(a=>({id:a.id,username:a.username,role:a.role,suc:a.suc,source:a.source,groups:[...a.groups].sort((a,b)=>a-b)}));
  if(!equal(current,expected)) throw Error('Usuarios o membresías cambiaron');
  const expectedSource=baseline.audience.flatMap(a=>a.scopes.filter(s=>s.MODULO==='DAT_JAO_ORD').map(s=>({k:key(s.USUARIO,s.SUC),active:!!s.ACTIVO}))).sort((a,b)=>a.k.localeCompare(b.k));
  const names=new Set(baseline.audience.map(a=>norm(a.username)));
  const currentSource=checks[5].filter(s=>names.has(norm(s.USUARIO))).map(s=>({k:key(s.USUARIO,s.SUC),active:!!s.ACTIVO})).sort((a,b)=>a.k.localeCompare(b.k));
  if(!equal(currentSource,expectedSource)) throw Error('Asignaciones de origen cambiaron');
  if(action==='--rollback') {const applied=JSON.parse(fs.readFileSync(path.join(dir,'postflight_apply.json'),'utf8'));if(!equal({grants,scopes,links},applied.after))throw Error('Postimagen cambió');}
  else if(grants.length||scopes.length) throw Error('Destino tiene filas; conciliar');
  fs.writeFileSync(path.join(dir,`preimagen_${action.slice(2)}.json`),JSON.stringify({identity,utc:new Date().toISOString(),grants,scopes,links,expectedSource,desired},null,2)+'\n',{flag:'wx'});
  let changedGrants,changedScopes;
  if(action==='--rollback') {
   changedScopes=await req().query("DELETE FROM dbo.USR_MOD_SUC WHERE MODULO='DAT_JAO_ORD_RECIBIR'");
   const r=req().input('front',sql.Int,front); changedGrants=await r.query('DELETE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=@front AND IDMODULO=2028 AND IDGRUPMOD_FRONT IN (7003,9003,9004,9005,10006)');
   const linkDelete=await req().input('front',sql.Int,front).query('DELETE FROM dbo.GRUPMOD_FRONT_MOD WHERE IDGRUPMOD_FRONT=9003 AND IDMOD_FRONT=@front');if(linkDelete.rowsAffected[0]!==1)throw Error('Vínculo no eliminado');
  } else {
   const linkInsert=await req().input('front',sql.Int,front).query('INSERT INTO dbo.GRUPMOD_FRONT_MOD (IDGRUPMOD_FRONT,IDMOD_FRONT) VALUES (9003,@front)');if(linkInsert.rowsAffected[0]!==1)throw Error('Vínculo no insertado');
   const r=req().input('front',sql.Int,front);changedGrants=await r.query('INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO) SELECT IDGRUPMOD_FRONT,@front,2028,1,0,1,0,1 FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN (7003,9003,9004,9005,10006)');
   const request=req(), values=desired.map((x,i)=>{request.input(`u${i}`,sql.NVarChar(60),x.user);request.input(`s${i}`,sql.NVarChar(10),x.suc);return `('DAT_JAO_ORD_RECIBIR',@u${i},@s${i},1)`}).join(',');
   changedScopes=await request.query(`INSERT INTO dbo.USR_MOD_SUC (MODULO,USUARIO,SUC,ACTIVO) VALUES ${values}`);
  }
  if(changedGrants.rowsAffected[0]!==5||changedScopes.rowsAffected[0]!==57) throw Error('Conteo modificado incorrecto');
  const during={grants:(await req().query(grantQuery)).recordset,scopes:(await req().query(scopeQuery)).recordset,links:(await req().query(linkQuery)).recordset};
  if(action==='--rollback' ? during.grants.length||during.scopes.length : during.grants.length!==5||during.grants.some(x=>!x.ACTIVO||!x.CAN_READ||x.CAN_CREATE||!x.CAN_UPDATE||x.CAN_DELETE)||!equal(during.scopes.map(x=>key(x.USUARIO,x.SUC)).sort(),desired.map(x=>key(x.user,x.suc)).sort())||during.scopes.some(x=>!x.ACTIVO)) throw Error('Postcondición inesperada');
  if(action==='--ensayo') await tx.rollback(); else await tx.commit();
  const clean=q=>q.replace(' WITH (UPDLOCK,HOLDLOCK)','');
  const after={grants:(await pool.request().query(clean(grantQuery))).recordset,scopes:(await pool.request().query(clean(scopeQuery))).recordset,links:(await pool.request().query(clean(linkQuery))).recordset};
  if(!equal(after,action==='--ensayo'?{grants,scopes,links}:during))throw Error('Postflight no coincide');
  fs.writeFileSync(evidence,JSON.stringify({identity,utc:new Date().toISOString(),action,after},null,2)+'\n',{flag:'wx'});
  process.stdout.write(JSON.stringify({identity,action,grants:after.grants.length,scopes:after.scopes.length})+'\n');
 } catch(e) {try{await tx.rollback();}catch(_){}throw e;}
}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1;}).finally(()=>pool.close());
