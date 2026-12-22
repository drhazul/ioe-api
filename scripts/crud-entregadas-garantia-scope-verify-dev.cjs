require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const {AccessService}=require('../dist/modules/access/access.service');
const {OrdenesTrabajoService}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function query(text,params=[]){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');const req=pool.request();params.forEach((v,i)=>req.input(String(i),v));return(await req.query(text)).recordset;}
async function main(){
 await pool.connect();const identity=(await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const users=await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE IDUSUARIO IN (12018,15024,16024,17031) AND ESTATUS='ACTIVO' ORDER BY IDUSUARIO");if(users.length!==4)throw Error('Usuarios cambiaron');
 const branches=await query('SELECT SUC FROM dbo.DAT_SUC');
 const ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])};
 const rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),service=Object.create(OrdenesTrabajoService.prototype);service.access=access;
 service.assertActionPermission=async()=>undefined;let seenFlow,seenSp;
 service.validateOrdByRequiredFlow=async(_i,_u,opts)=>{seenFlow=opts.scopeFrontCode};service.executeSimpleAction=async(...args)=>{seenSp=args[8];return {ok:true}};
 const resultUsers=[];
 for(const u of users){const user={sub:u.IDUSUARIO,roleId:u.IDROL,username:u.USERNAME,suc:u.SUC};
  const previous=await access.getUserBranchScope(user,'DAT_JAO_ORD'),scope=await service.resolveSucScope(user,null,'DAT_JAO_ORD_ENTREGADAS');
  const expected=[...new Set([...previous.sucursales.map(s=>s.trim().toUpperCase()),String(u.SUC).trim().toUpperCase()])].sort();
  if(scope.isAdmin||JSON.stringify([...scope.allowedSucs].sort())!==JSON.stringify(expected))throw Error(`Alcance inesperado para usuario ${u.IDUSUARIO}`);
  const outside=branches.map(r=>String(r.SUC).trim().toUpperCase()).find(s=>!expected.includes(s));if(!outside)throw Error('Sin sucursal ajena disponible');
  try{await service.resolveSucScope(user,outside,'DAT_JAO_ORD_ENTREGADAS');throw Error('Sucursal ajena permitida');}catch(e){if(e.getStatus?.()!==403)throw e;}
  seenFlow=undefined;seenSp=undefined;await service.garantia('TEST',{},user,null);if(seenFlow!=='DAT_JAO_ORD_ENTREGADAS'||seenSp!=='DAT_JAO_ORD_ENTREGADAS')throw Error('Garantía usa scope incorrecto');
  resultUsers.push({id:u.IDUSUARIO,previousAssigned:previous.sucursales.length,targetBranches:scope.allowedSucs.length,ownIncluded:scope.allowedSucs.includes(String(u.SUC).trim().toUpperCase()),outsideDenied:true});
 }
 const result={identity,utc:new Date().toISOString(),users:resultUsers,limitations:'Permisos y scopes reales DEV; usuario, rol de negocio, validación de flujo y SP simulados; no JWT ni UAT.'};
 fs.writeFileSync(path.join(root,'outputs','crud_entregadas_garantia_scope_dev_20261219','verify_resolver.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1}).finally(()=>pool.close());
