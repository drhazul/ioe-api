const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env'))),action=process.argv[2];
if(!['--ensayo','--apply','--rollback'].includes(action))throw Error('Uso: --ensayo, --apply o --rollback');
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO'||!env.DB_USER||!env.DB_PASS)throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const dir=path.join(root,'outputs','crud_taller_lectura_datart_dev_20261219');
const groups=[3,7003,9003,9004,9005,10006,13007];
const select=`SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) AS FCNR FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK) WHERE IDMOD_FRONT=17 ORDER BY IDGRUPMOD_FRONT,IDMODULO`;
async function main(){
  await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');fs.mkdirSync(dir,{recursive:true});
  const evidence=path.join(dir,`postflight_${action.slice(2)}.json`);if(fs.existsSync(evidence))throw Error('Acción ya registrada');
  if(action==='--apply'&&!fs.existsSync(path.join(dir,'postflight_ensayo.json')))throw Error('Falta ensayo');
  const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try{
    const req=()=>new sql.Request(tx),before=(await req().query(select)).recordset;
    const checks=(await req().query(`SELECT g.IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT g WITH (UPDLOCK,HOLDLOCK) JOIN dbo.GRUPMOD_FRONT_MOD gm WITH (HOLDLOCK) ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT JOIN dbo.MOD_FRONT f WITH (HOLDLOCK) ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE g.ACTIVO=1 AND f.IDMOD_FRONT=17 AND f.CODIGO='DAT_JAO_ORD' AND f.ACTIVO=1 ORDER BY g.IDGRUPMOD_FRONT;
      SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WITH (HOLDLOCK) WHERE IDMODULO IN (6,11,2028) ORDER BY IDMODULO;`)).recordsets;
    if(JSON.stringify(checks[0].map(r=>r.IDGRUPMOD_FRONT))!==JSON.stringify([3,7003,9003,9004,9005,9006,10006,13007])||JSON.stringify(checks[1].map(r=>r.CODIGO))!==JSON.stringify(['access','datart','ordenes-trabajo'])||checks[1].some(r=>!r.ACTIVO))throw Error('Catálogos o enlaces cambiaron');
    const legacy=before.filter(r=>r.IDGRUPMOD_FRONT===9006&&r.IDMODULO===6);
    if(legacy.length!==1||!legacy[0].ACTIVO||!legacy[0].CAN_READ||!legacy[0].CAN_CREATE||!legacy[0].CAN_UPDATE||!legacy[0].CAN_DELETE)throw Error('Permiso legacy cambió');
    if(action==='--rollback'){const applied=JSON.parse(fs.readFileSync(path.join(dir,'postflight_apply.json'),'utf8'));if(JSON.stringify(before)!==JSON.stringify(applied.after))throw Error('Postimagen cambió');}
    else if(before.length!==1)throw Error('Existen permisos adicionales; conciliar antes de sembrar');
    fs.writeFileSync(path.join(dir,`preimagen_${action.slice(2)}.json`),JSON.stringify({identity,utc:new Date().toISOString(),before,groups},null,2)+'\n',{flag:'wx'});
    const changed=action==='--rollback'?await req().query('DELETE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT IN (3,7003,9003,9004,9005,10006,13007) AND IDMOD_FRONT=17 AND IDMODULO IN (11,2028)'):
      await req().query(`INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO)
        SELECT g.IDGRUPMOD_FRONT,17,b.IDMODULO,1,0,0,0,1 FROM dbo.GRUPMOD_FRONT g CROSS JOIN (SELECT 11 AS IDMODULO UNION ALL SELECT 2028) b WHERE g.IDGRUPMOD_FRONT IN (3,7003,9003,9004,9005,10006,13007)`);
    if(changed.rowsAffected[0]!==14)throw Error('No se modificaron 14 filas');const during=(await req().query(select)).recordset;
    if(during.length!==(action==='--rollback'?1:15))throw Error('Postcondición inesperada');
    if(action==='--ensayo')await tx.rollback();else await tx.commit();
    const after=(await pool.request().query(select.replace(' WITH (UPDLOCK,HOLDLOCK)',''))).recordset;
    if(JSON.stringify(after)!==JSON.stringify(action==='--ensayo'?before:during))throw Error('Postflight no coincide');
    fs.writeFileSync(evidence,JSON.stringify({identity,utc:new Date().toISOString(),action,after},null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify({identity,action,rows:after.length})+'\n');
  }catch(e){try{await tx.rollback();}catch(_){}throw e;}
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1;}).finally(()=>pool.close());
