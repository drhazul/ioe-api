const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env'))),action=process.argv[2];
if(!['--ensayo','--apply','--rollback'].includes(action))throw Error('Uso: --ensayo, --apply o --rollback');
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO'||!env.DB_USER||!env.DB_PASS)throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const dir=path.join(root,'outputs','crud_entregadas_garantia_dev_20261219');
const select=`SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK) WHERE IDMOD_FRONT=8006 AND IDMODULO=2028 ORDER BY IDGRUPMOD_FRONT`;
async function main(){
 await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');fs.mkdirSync(dir,{recursive:true});
 const evidence=path.join(dir,`postflight_${action.slice(2)}.json`);if(fs.existsSync(evidence))throw Error('Acción ya registrada');if(action==='--apply'&&!fs.existsSync(path.join(dir,'postflight_ensayo.json')))throw Error('Falta ensayo');
 const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
 try{const req=()=>new sql.Request(tx),before=(await req().query(select)).recordset;
  const checks=(await req().query(`SELECT g.IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT g WITH (UPDLOCK,HOLDLOCK) JOIN dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK) ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT JOIN dbo.MOD_FRONT f WITH (HOLDLOCK) ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE g.ACTIVO=1 AND f.IDMOD_FRONT=8006 AND f.CODIGO='DAT_JAO_ORD_ENTREGADAS' AND f.ACTIVO=1 ORDER BY g.IDGRUPMOD_FRONT;
   SELECT IDMODULO FROM dbo.MODULO WITH (HOLDLOCK) WHERE IDMODULO=2028 AND CODIGO='ordenes-trabajo' AND ACTIVO=1;
   SELECT IDUSUARIO,IDROL FROM dbo.USUARIO WITH (HOLDLOCK) WHERE IDUSUARIO IN (12018,16024) AND ESTATUS='ACTIVO' ORDER BY IDUSUARIO;
   SELECT IDROL,CODIGO FROM dbo.ROL WITH (HOLDLOCK) WHERE IDROL=7002 AND UPPER(CODIGO)='JEF_TALLER';
   SELECT u.IDUSUARIO FROM dbo.USUARIO u WITH (HOLDLOCK) WHERE u.IDUSUARIO IN (12018,16024) AND EXISTS (
     SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WITH (HOLDLOCK) WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1 AND ug.IDGRUPMOD_FRONT=CASE WHEN u.IDUSUARIO=12018 THEN 7003 ELSE 10006 END
     UNION ALL SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rg WITH (HOLDLOCK) WHERE rg.IDROL=u.IDROL AND rg.ACTIVO=1 AND rg.IDGRUPMOD_FRONT=CASE WHEN u.IDUSUARIO=12018 THEN 7003 ELSE 10006 END AND NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug WITH (HOLDLOCK) WHERE ug.IDUSUARIO=u.IDUSUARIO AND ug.ACTIVO=1)) ORDER BY u.IDUSUARIO;`)).recordsets;
  if(JSON.stringify(checks[0].map(r=>r.IDGRUPMOD_FRONT))!==JSON.stringify([4003,6003,7003,10006])||checks[1].length!==1||checks[2].length!==2||checks[2].some(r=>r.IDROL!==7002)||checks[3].length!==1||JSON.stringify(checks[4].map(r=>r.IDUSUARIO))!==JSON.stringify([12018,16024]))throw Error('Catálogos, usuarios, roles o asignaciones cambiaron');
  if(before.length!==4||before.some(r=>!r.ACTIVO||!r.CAN_READ||r.CAN_CREATE||r.CAN_DELETE))throw Error('Preimagen incompatible');
  if(action==='--rollback'){const applied=JSON.parse(fs.readFileSync(path.join(dir,'postflight_apply.json'),'utf8'));if(JSON.stringify(before)!==JSON.stringify(applied.after))throw Error('Postimagen cambió');}
  else if(before.some(r=>r.CAN_UPDATE))throw Error('U cambió');
  fs.writeFileSync(path.join(dir,`preimagen_${action.slice(2)}.json`),JSON.stringify({identity,utc:new Date().toISOString(),before},null,2)+'\n',{flag:'wx'});
  const target=action==='--rollback'?0:1,changed=await req().input('target',sql.Bit,target).query(`UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_UPDATE=@target WHERE IDMOD_FRONT=8006 AND IDMODULO=2028 AND IDGRUPMOD_FRONT IN (7003,10006) AND CAN_UPDATE=${target?0:1}`);
  if(changed.rowsAffected[0]!==2)throw Error('No se actualizaron dos filas');const during=(await req().query(select)).recordset;
  if(during.length!==4||during.some(r=>Number(r.CAN_UPDATE)!==([7003,10006].includes(r.IDGRUPMOD_FRONT)?target:0)))throw Error('Postcondición inesperada');
  if(action==='--ensayo')await tx.rollback();else await tx.commit();const after=(await pool.request().query(select.replace(' WITH (UPDLOCK,HOLDLOCK)',''))).recordset;if(JSON.stringify(after)!==JSON.stringify(action==='--ensayo'?before:during))throw Error('Postflight no coincide');
  fs.writeFileSync(evidence,JSON.stringify({identity,utc:new Date().toISOString(),action,after},null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify({identity,action,updatedGroups:action==='--ensayo'?[]:[7003,10006]})+'\n');
 }catch(e){try{await tx.rollback();}catch(_){}throw e;}
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1;}).finally(()=>pool.close());
