require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const {AccessService}=require('../dist/modules/access/access.service');
const {OrdenesTrabajoService}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function query(text,params=[]){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');const r=pool.request();params.forEach((v,i)=>r.input(String(i),v));return(await r.query(text)).recordset;}
async function main(){
 await pool.connect();const identity=(await query('SELECT DB_NAME() db, @@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const baseline=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_regresar_tienda_audiencia_readonly_dev.json'),'utf8'));
 const users=await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO' AND IDROL IN (1,7002,9002) ORDER BY IDUSUARIO");
 const ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])};
 const rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),service=Object.create(OrdenesTrabajoService.prototype);service.access=access;service.dataSource={query};service.config={get:()=>undefined};
 const results=[];
 for(const u of users){const old=baseline.audience.find(a=>a.id===u.IDUSUARIO);if(!old)throw Error('Audiencia cambió');
  const user={sub:u.IDUSUARIO,roleId:u.IDROL,username:u.USERNAME,suc:u.SUC};
  await service.assertActionPermission('REGRESAR_TIENDA',user);await service.assertRegresarTiendaPermission(user,'read');await service.assertRegresarTiendaPermission(user,'update');
  const source=await service.resolveSucScope(user,null,'DAT_JAO_ORD'),target=await service.resolveSucScope(user,null,'DAT_JAO_ORD_REGRESAR_TIENDA');
  if(source.isAdmin!==target.isAdmin||JSON.stringify([...source.allowedSucs].sort())!==JSON.stringify([...target.allowedSucs].sort()))throw Error(`Alcance distinto para ${u.IDUSUARIO}`);
  let flow,sp;service.validateOrdByRequiredFlow=async(_code,_user,opts)=>{flow=opts.scopeFrontCode};service.executeLoteAction=async(_dto,_user,_ip,opts)=>{sp=opts.scopeFrontCode;return {ok:true}};
  await service.validarRegresarTiendaOrd({code:'TEST'},user);await service.regresarTiendaLote({iords:['TEST']},user,null);
  if(flow!=='DAT_JAO_ORD_REGRESAR_TIENDA'||sp!=='DAT_JAO_ORD_REGRESAR_TIENDA')throw Error('Contexto incorrecto');
  results.push({id:u.IDUSUARIO,total:target.isAdmin,branches:target.allowedSucs.length,roleAndCrud:true,flowAndSpContext:true});
 }
 if(results.length!==14)throw Error('Audiencia cambió');
 const result={identity,utc:new Date().toISOString(),results,limitations:'Resolver CRUD, regla de rol y sucursales DEV reales; usuario simulado, validación y SP simulados. No prueba login, regreso HTTP ni UAT.'};
 fs.writeFileSync(path.join(root,'outputs','crud_regresar_tienda_crud_scope_dev_20261219','verify_resolver.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
