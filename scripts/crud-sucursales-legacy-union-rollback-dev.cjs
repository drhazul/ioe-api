require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),sql=require('mssql'),{AccessService}=require('../dist/modules/access/access.service');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
const select="SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) FCNR FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=1 ORDER BY IDMOD_FRONT,IDMODULO";
async function main(){await pool.connect();const identity=(await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')).recordset[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const tx=new sql.Transaction(pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);let before,during;
 try{let pending=Promise.resolve();const query=(text,params=[])=>{if(!/^\s*(SELECT\b|INSERT INTO dbo\.GRUPMOD_FRONT_PERM\b|UPDATE dbo\.GRUPMOD_FRONT_PERM SET CAN_READ\b)/i.test(text))throw Error('SQL fuera de ensayo');const work=pending.then(async()=>{const r=new sql.Request(tx);params.forEach((v,i)=>r.input(String(i),v));return(await r.query(text)).recordset||[]});pending=work.then(()=>undefined,()=>undefined);return work};
  const manager={query,transaction:async fn=>fn(manager)},modRepo={find:()=>query('SELECT IDMODULO,CODIGO,NOMBRE,ACTIVO FROM dbo.MODULO')},service=new AccessService(modRepo,{},{},{},{},{},{manager},{},{},{},{});
  service.getGrupoFrontMods=async id=>{if(id!==1)throw Error('Grupo inesperado');return query('SELECT mf.IDMOD_FRONT idModFront,mf.CODIGO codigo,mf.NOMBRE nombre,mf.DEPTO depto,mf.ACTIVO activo FROM dbo.GRUPMOD_FRONT_MOD gm JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT=gm.IDMOD_FRONT WHERE gm.IDGRUPMOD_FRONT=@0',[id])};
  const pre=(await query("SELECT (SELECT COUNT(*) FROM dbo.USR_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=1)+(SELECT COUNT(*) FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=1) n"))[0];if(pre.n!==0)throw Error('Grupo tiene membresías');before=await query(select);if(before.length)throw Error('Grupo tiene permisos');
  await query('INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO) VALUES (1,3,5,1,1,0,0,1),(1,3,2038,1,0,1,1,1)');
  const initial=await query(select);const expectedPermisos=initial.map(r=>({idModFront:r.IDMOD_FRONT,idModulo:r.IDMODULO,canRead:r.CAN_READ,canCreate:r.CAN_CREATE,canUpdate:r.CAN_UPDATE,canDelete:r.CAN_DELETE,activo:r.ACTIVO}));
  try{await service.setLegacyFrontCrudPermissions(1,{expectedPermisos,permisos:expectedPermisos.map(r=>({...r,canRead:true,canCreate:false,canUpdate:true,canDelete:false,activo:true}))});throw Error('Se permitió reducción de permisos');}catch(e){if(e.getStatus?.()!==409)throw e;}
  await service.setLegacyFrontCrudPermissions(1,{expectedPermisos,permisos:expectedPermisos.map(r=>({...r,canRead:true,canCreate:true,canUpdate:true,canDelete:true,activo:true}))});during=await query(select);
  if(during.length!==2||during.some(r=>!r.CAN_READ||!r.CAN_CREATE||!r.CAN_UPDATE||!r.CAN_DELETE||!r.ACTIVO)||during.map(r=>r.IDMODULO).join(',')!=='5,2038')throw Error('Unión incompleta');
  await tx.rollback();
 }catch(e){try{await tx.rollback()}catch(_){}throw e;}
 const after=(await pool.request().query(select)).recordset;if(JSON.stringify(before)!==JSON.stringify(after))throw Error('Postflight difiere');
 const result={identity,utc:new Date().toISOString(),group:1,front:'SUCURSALES',backendIds:[5,2038],reductionDenied:true,flagsAfter:'R+C+U+D',rollbackEqual:true,limitations:'Filas divergentes artificiales dentro de transacción; no hubo miembros ni permisos persistentes. No prueba HTTP, concurrencia ni UAT.'};fs.writeFileSync(path.join(root,'outputs','crud_sucursales_legacy_union_sin_perdida_rollback_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());

