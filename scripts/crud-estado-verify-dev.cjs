require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const {AccessService}=require('../dist/modules/access/access.service'),{OrdenesTrabajoService}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true}});
async function query(text,params=[]){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');const r=pool.request();params.forEach((v,i)=>r.input(String(i),v));return(await r.query(text)).recordset;}
async function main(){await pool.connect();const identity=(await query('SELECT DB_NAME() db, @@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const users=await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE IDUSUARIO IN (12018,16024,29037) AND ESTATUS='ACTIVO' ORDER BY IDUSUARIO");if(users.length!==3)throw Error('Usuarios cambiaron');
 const ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])},rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),service=Object.create(OrdenesTrabajoService.prototype);service.access=access;
 const results=[];for(const u of users){const user={sub:u.IDUSUARIO,roleId:u.IDROL,username:u.USERNAME,suc:u.SUC};const flags=await access.getEffectiveCrudPermissions(user,'DAT_JAO_ORD_ESTADO','ordenes-trabajo',true);if(!flags.canRead||flags.canCreate||flags.canUpdate||flags.canDelete)throw Error(`Permisos inesperados ${u.IDUSUARIO}`);
  const scope=await service.resolveSucScope(user,null,'DAT_JAO_ORD_ESTADO');if(scope.isAdmin||scope.allowedSucs.length!==1||scope.allowedSucs[0]!==String(u.SUC).trim().toUpperCase())throw Error(`Alcance inesperado ${u.IDUSUARIO}`);
  try{await service.resolveSucScope(user,'DF24','DAT_JAO_ORD_ESTADO');throw Error('Sucursal ajena permitida')}catch(e){if(e.getStatus?.()!==403)throw e;}
  results.push({id:u.IDUSUARIO,readOnly:true,ownBranch:true,outsideDenied:true});}
 const result={identity,utc:new Date().toISOString(),users:results,limitations:'Resolver CRUD y sucursales reales DEV; identidad de sesión simulada; sin HTTP, consulta de órdenes ni UAT.'};fs.writeFileSync(path.join(root,'outputs','dajo_ord_estado_crud_dev_20261219','verify_resolver.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
