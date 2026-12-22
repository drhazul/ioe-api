const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env'))),action=process.argv[2];
if(!['--ensayo','--apply','--rollback'].includes(action))throw Error('Uso: --ensayo, --apply o --rollback');
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO'||!env.DB_USER||!env.DB_PASS)throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const dir=path.join(root,'outputs','crud_entregadas_garantia_scope_dev_20261219');
const actors=[
 {id:12018,user:'udf01jeftaller',own:'DF01',group:7003,branches:['DF04','DF05','DF10','DF14','DF24']},
 {id:15024,user:'udf01ad02TALLER',own:'DF01',group:7003,branches:['DF01','DF03','DF04','DF05','DF06','DF10','DF14','DF16','DF24']},
 {id:16024,user:'udf01auxjef',own:'DF01',group:10006,branches:['DF01','DF04','DF05','DF06','DF14','DF16','DF24']},
 {id:17031,user:'udf10jefedetaller@ioebusiness.com.mx',own:'DF10',group:7003,branches:['DF01','DF02','DF04','DF05','DF06','DF10','DF14','DF16','DF24']},
];
const names="'udf01jeftaller','udf01ad02TALLER','udf01auxjef','udf10jefedetaller@ioebusiness.com.mx'";
const target=`SELECT MODULO,USUARIO,SUC,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.USR_MOD_SUC WITH (UPDLOCK,HOLDLOCK) WHERE MODULO='DAT_JAO_ORD_ENTREGADAS' AND USUARIO IN (${names}) ORDER BY USUARIO,SUC`;
const key=(user,suc)=>`${String(user).trim().toUpperCase()}|${String(suc).trim().toUpperCase()}`;
async function main(){
 await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');fs.mkdirSync(dir,{recursive:true});
 const evidence=path.join(dir,`postflight_${action.slice(2)}.json`);if(fs.existsSync(evidence))throw Error('Acción ya registrada');if(action==='--apply'&&!fs.existsSync(path.join(dir,'postflight_ensayo.json')))throw Error('Falta ensayo');
 const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
 try{const req=()=>new sql.Request(tx),before=(await req().query(target)).recordset;
  const checks=(await req().query(`SELECT IDUSUARIO,USERNAME,IDROL,SUC FROM dbo.USUARIO WITH (HOLDLOCK) WHERE IDUSUARIO IN (12018,15024,16024,17031) AND ESTATUS='ACTIVO' ORDER BY IDUSUARIO;
   SELECT USUARIO,SUC,ACTIVO FROM dbo.USR_MOD_SUC WITH (UPDLOCK,HOLDLOCK) WHERE MODULO='DAT_JAO_ORD' AND USUARIO IN (${names}) ORDER BY USUARIO,SUC;
   SELECT IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT_PERM WITH (HOLDLOCK) WHERE IDMOD_FRONT=8006 AND IDMODULO=2028 AND IDGRUPMOD_FRONT IN (7003,10006) AND ACTIVO=1 AND CAN_READ=1 AND CAN_UPDATE=1 ORDER BY IDGRUPMOD_FRONT;
   SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.USR_MOD_SUC') AND is_disabled=0;
   SELECT COUNT(*) AS total FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID('dbo.USR_MOD_SUC') AND is_disabled=0 AND is_not_trusted=0;
   SELECT u.IDUSUARIO FROM dbo.USUARIO u WITH (HOLDLOCK) WHERE u.IDUSUARIO IN (12018,15024,16024,17031) AND EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WITH (HOLDLOCK) WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1 AND ug.IDGRUPMOD_FRONT=CASE WHEN u.IDUSUARIO=16024 THEN 10006 ELSE 7003 END UNION ALL SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rg WITH (HOLDLOCK) WHERE rg.IDROL=u.IDROL AND rg.ACTIVO=1 AND rg.IDGRUPMOD_FRONT=CASE WHEN u.IDUSUARIO=16024 THEN 10006 ELSE 7003 END AND NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WITH (HOLDLOCK) WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1)) ORDER BY u.IDUSUARIO;`)).recordsets;
  if(checks[0].length!==4||checks[0].some((r,i)=>r.IDUSUARIO!==actors[i].id||r.IDROL!==7002||key(r.USERNAME,r.SUC)!==key(actors[i].user,actors[i].own))||JSON.stringify(checks[2].map(r=>r.IDGRUPMOD_FRONT))!==JSON.stringify([7003,10006])||checks[3].length||checks[4][0].total!==2||JSON.stringify(checks[5].map(r=>r.IDUSUARIO))!==JSON.stringify(actors.map(a=>a.id)))throw Error('Usuarios, grupos, permisos o esquema cambiaron');
  const expectedSource=actors.flatMap(a=>a.branches.map(s=>key(a.user,s))).sort();
  const actualSource=checks[1].filter(r=>r.ACTIVO).map(r=>key(r.USUARIO,r.SUC)).sort();
  if(JSON.stringify(actualSource)!==JSON.stringify(expectedSource)||checks[1].some(r=>!r.ACTIVO))throw Error('Asignaciones de origen cambiaron');
  const desired=actors.flatMap(a=>[...new Set([...a.branches,a.own])].map(s=>({user:a.user,suc:s})));
  if(desired.length!==31)throw Error('Conteo inesperado');
  if(action==='--rollback'){const applied=JSON.parse(fs.readFileSync(path.join(dir,'postflight_apply.json'),'utf8'));if(JSON.stringify(before)!==JSON.stringify(applied.after))throw Error('Postimagen cambió');}
  else if(before.length)throw Error('Ya existen asignaciones de destino; conciliar');
  fs.writeFileSync(path.join(dir,`preimagen_${action.slice(2)}.json`),JSON.stringify({identity,utc:new Date().toISOString(),before,source:checks[1],desired},null,2)+'\n',{flag:'wx'});
  let changed;
  if(action==='--rollback')changed=await req().query(`DELETE FROM dbo.USR_MOD_SUC WHERE MODULO='DAT_JAO_ORD_ENTREGADAS' AND USUARIO IN (${names})`);
  else {const request=req(),values=desired.map((r,i)=>{request.input(`u${i}`,sql.NVarChar(60),r.user);request.input(`s${i}`,sql.NVarChar(10),r.suc);return `('DAT_JAO_ORD_ENTREGADAS',@u${i},@s${i},1)`}).join(',');changed=await request.query(`INSERT INTO dbo.USR_MOD_SUC (MODULO,USUARIO,SUC,ACTIVO) VALUES ${values}`);}
  if(changed.rowsAffected[0]!==31)throw Error('No se modificaron 31 filas');const during=(await req().query(target)).recordset;
  if(action==='--rollback'?during.length!==0:during.length!==31||JSON.stringify(during.map(r=>key(r.USUARIO,r.SUC)).sort())!==JSON.stringify(desired.map(r=>key(r.user,r.suc)).sort())||during.some(r=>!r.ACTIVO))throw Error('Postcondición inesperada');
  if(action==='--ensayo')await tx.rollback();else await tx.commit();const after=(await pool.request().query(target.replace(' WITH (UPDLOCK,HOLDLOCK)',''))).recordset;if(JSON.stringify(after)!==JSON.stringify(action==='--ensayo'?before:during))throw Error('Postflight no coincide');
  fs.writeFileSync(evidence,JSON.stringify({identity,utc:new Date().toISOString(),action,after},null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify({identity,action,rows:after.length})+'\n');
 }catch(e){try{await tx.rollback();}catch(_){}throw e;}
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1}).finally(()=>pool.close());
