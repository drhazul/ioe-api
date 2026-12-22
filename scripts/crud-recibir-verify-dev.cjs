require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const {AccessService}=require('../dist/modules/access/access.service'),{OrdenesTrabajoService}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function query(text,params=[]){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');const r=pool.request();params.forEach((v,i)=>r.input(String(i),v));return(await r.query(text)).recordset;}
async function main(){await pool.connect();const identity=(await query('SELECT DB_NAME() db, @@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const users=await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO' AND (IDROL IN (1,7002,9002,9003,9004) OR IDUSUARIO=29037) ORDER BY IDUSUARIO");
 const ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])},rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),service=Object.create(OrdenesTrabajoService.prototype);service.access=access;service.dataSource={query};service.config={get:()=>undefined};
 const results=[];let condecalDenied=false;
 for(const u of users){const user={sub:u.IDUSUARIO,roleId:u.IDROL,username:u.USERNAME,suc:u.SUC};await service.assertRecibirPermission(user,'read');await service.assertRecibirPermission(user,'update');
  if(u.IDUSUARIO===29037){try{await service.assertActionPermission('SCAN_RECIBIR',user);throw Error('CONDECAL recibió autorización por rol');}catch(e){if(e.getStatus?.()!==403)throw e;condecalDenied=true;}continue;}
  await service.assertActionPermission('SCAN_RECIBIR',user);
  const source=await service.resolveSucScope(user,null,'DAT_JAO_ORD'),target=await service.resolveSucScope(user,null,'DAT_JAO_ORD_RECIBIR');
  if(source.isAdmin!==target.isAdmin||JSON.stringify([...source.allowedSucs].sort())!==JSON.stringify([...target.allowedSucs].sort()))throw Error(`Alcance distinto ${u.IDUSUARIO}`);
  let context;service.validateOrdByRequiredFlow=async(_code,_user,options)=>{context=options.scopeFrontCode};await service.validarRecibirOrd({code:'TEST'},user);if(context!=='DAT_JAO_ORD_RECIBIR')throw Error('Contexto inválido');
  results.push({id:u.IDUSUARIO,total:target.isAdmin,branches:target.allowedSucs.length});
 }
 if(results.length!==20||!condecalDenied)throw Error('Audiencia cambió');
 const result={identity,utc:new Date().toISOString(),users:results,condecalCrudGranted:true,condecalRoleDenied:true,limitations:'CRUD, roles y sucursales DEV reales; usuario de sesión y validación de ORD simulados, sin SP ni UAT.'};
 fs.writeFileSync(path.join(root,'outputs','crud_recibir_crud_scope_dev_20261219','verify_resolver.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
