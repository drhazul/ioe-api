require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
const {AccessService}=require('../dist/modules/access/access.service');
const {OrdenesTrabajoService}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service');
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000});
async function query(text,params=[]){if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');const req=pool.request();params.forEach((v,i)=>req.input(String(i),v));return(await req.query(text)).recordset;}
async function main(){
 await pool.connect();const identity=(await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const rows=await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE IDUSUARIO=12018 AND ESTATUS='ACTIVO'");if(rows.length!==1)throw Error('Usuario cambió');
 const ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])};
 const rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),u=rows[0],user={sub:u.IDUSUARIO,roleId:u.IDROL,username:u.USERNAME,suc:u.SUC};
 const flags=await access.getEffectiveCrudPermissions(user,'DAT_JAO_ORD_ENTREGADAS','ordenes-trabajo',true);
 if(!flags.canRead||flags.canCreate||!flags.canUpdate||flags.canDelete)throw Error('Flags inesperados');
 const service=Object.create(OrdenesTrabajoService.prototype);service.access=access;
 const scope=await service.resolveSucScope(user,null,'DAT_JAO_ORD_ENTREGADAS');
 if(scope.isAdmin||JSON.stringify(scope.allowedSucs)!==JSON.stringify(['DF01']))throw Error('Alcance inesperado');
 try{await service.resolveSucScope(user,'DF04','DAT_JAO_ORD_ENTREGADAS');throw Error('Sucursal ajena permitida');}catch(e){if(e.getStatus?.()!==403)throw e;}
 service.loadDetailWithScope=async(_id,_user,s)=>({scope:s.allowedSucs});
 const detail=await service.getEntregadasDetail('TEST',user);if(JSON.stringify(detail.scope)!==JSON.stringify(['DF01']))throw Error('Detalle no usó alcance propio');
 service.assertActionPermission=async()=>undefined;service.validateOrdByRequiredFlow=async()=>undefined;service.executeSimpleAction=async()=>({ok:true});
 const warranty=await service.garantia('TEST',{},user,null);if(!warranty.ok)throw Error('Garantía simulada no autorizada');
 const result={identity,utc:new Date().toISOString(),userId:u.IDUSUARIO,flags,scope:scope.allowedSucs,otherBranchDenied:true,warrantySimulated:true,limitations:'Permiso, resolver y scope reales DEV; detalle, rol, flujo y escritura de garantía simulados. No prueba JWT ni UAT.'};
 fs.writeFileSync(path.join(root,'outputs','crud_entregadas_garantia_dev_20261219','verify_resolver.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1}).finally(()=>pool.close());
