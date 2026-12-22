require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto');
const {DataSource}=require('typeorm'),{Test}=require('@nestjs/testing'),{PassportModule}=require('@nestjs/passport'),{ConfigService}=require('@nestjs/config');
const request=require('supertest'),jwt=require('jsonwebtoken');
const {JwtStrategy}=require('../dist/modules/auth/jwt.strategy'),{UsersService}=require('../dist/modules/users/users.service');
const {AuditService}=require('../dist/modules/audit/audit.service'),{SessionTimeoutService}=require('../dist/modules/auth/session-timeout.service');
const {AccessService}=require('../dist/modules/access/access.service'),{OrdenesTrabajoService}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service'),{OrdenesTrabajoController}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.controller');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const source=new DataSource({type:'mssql',host:'172.16.100.40',port:1434,username:env.DB_USER,password:env.DB_PASS,database:'IOEDESARROLLO',schema:'dbo',synchronize:false,entities:[],options:{encrypt:false,trustServerCertificate:true}});
async function main(){
 await source.initialize();const query=(text,params=[])=>{if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');return source.query(text,params)};
 const identity=(await query('SELECT DB_NAME() db, @@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const users=await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC,ESTATUS,FORZAR_CAMBIO_PASS FROM dbo.USUARIO WHERE IDUSUARIO IN (3,12018,12019,29037) AND ESTATUS='ACTIVO' ORDER BY IDUSUARIO");
 if(users.length!==4||users.some(u=>u.FORZAR_CAMBIO_PASS))throw Error('Usuarios de prueba no disponibles');
 const ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])},rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),secret=randomBytes(32).toString('hex'),config={getOrThrow:()=>secret,get:()=>undefined},audit={log:async()=>undefined},service=new OrdenesTrabajoService({query},audit,config,access);
 const permitted=users.find(u=>u.IDUSUARIO===12018),denied=users.find(u=>u.IDUSUARIO===3),payload=u=>({sub:u.IDUSUARIO,idUsuario:u.IDUSUARIO,roleId:u.IDROL,username:u.USERNAME,suc:u.SUC,sid:'simulated-session'});
 const actual=await access.getUserBranchScope(payload(permitted),'DAT_JAO_ORD_ASIGNAR');if(actual.accesoTotal||!actual.sucursales.includes('DF04')||actual.sucursales.includes('DF01'))throw Error('Sucursales de prueba cambiaron');
 let spCalls=0;service.validateOrdByRequiredFlow=async(_code,user,options,suc)=>{if(options.scopeFrontCode!=='DAT_JAO_ORD_ASIGNAR')throw Error('Contexto inválido');await service.resolveSucScope(user,suc,options.scopeFrontCode);return {ok:true}};
 service.executeLoteActionWithParams=async(_dto,_user,_ip,options)=>{if(options.scopeFrontCode!=='DAT_JAO_ORD_ASIGNAR')throw Error('Contexto inválido');spCalls++;return {ok:true}};
 const module=await Test.createTestingModule({imports:[PassportModule.register({defaultStrategy:'jwt'})],controllers:[OrdenesTrabajoController],providers:[JwtStrategy,{provide:AccessService,useValue:access},{provide:OrdenesTrabajoService,useValue:service},{provide:ConfigService,useValue:config},{provide:UsersService,useValue:{findAuthById:async id=>users.find(u=>u.IDUSUARIO===id)}},{provide:SessionTimeoutService,useValue:{assertActiveSession:async()=>undefined}},{provide:AuditService,useValue:audit}]}).compile();
 const app=module.createNestApplication();await app.init();try{
  const token=u=>jwt.sign(payload(u),secret,{expiresIn:'2m'}),ok=token(permitted),no=token(denied),analyst=token(users.find(u=>u.IDUSUARIO===12019)),quality=token(users.find(u=>u.IDUSUARIO===29037)),server=app.getHttpServer();
  await request(server).post('/ordenes-trabajo/asignar/validar').send({code:'TEST',suc:'DF04'}).expect(401);
  await request(server).post('/ordenes-trabajo/asignar/validar').set('Authorization','Bearer incorrecto').send({code:'TEST',suc:'DF04'}).expect(401);
  await request(server).post('/ordenes-trabajo/asignar/validar').set('Authorization',`Bearer ${no}`).send({code:'TEST',suc:'DF04'}).expect(403);
  await request(server).post('/ordenes-trabajo/asignar/validar').set('Authorization',`Bearer ${ok}`).send({code:'TEST',suc:'DF01'}).expect(403);
  await request(server).post('/ordenes-trabajo/asignar/validar').set('Authorization',`Bearer ${ok}`).send({code:'TEST',suc:'DF04'}).expect(201);
  await request(server).post('/ordenes-trabajo/asignar/lote').set('Authorization',`Bearer ${ok}`).send({iords:['TEST'],idopv:'1'}).expect(201);
  await request(server).post('/ordenes-trabajo/asignar/lote').set('Authorization',`Bearer ${analyst}`).send({iords:['TEST'],idopv:'1'}).expect(403);
  await request(server).get('/ordenes-trabajo/asignar/colaboradores-operacion?suc=DF04').set('Authorization',`Bearer ${no}`).expect(403);
  await request(server).get('/ordenes-trabajo/asignar/colaboradores-operacion?suc=DF01').set('Authorization',`Bearer ${ok}`).expect(403);
  const operational=await request(server).get('/ordenes-trabajo/asignar/colaboradores-operacion?suc=DF04').set('Authorization',`Bearer ${ok}`).expect(200);
  const shared=await request(server).get('/ordenes-trabajo/asignar/colaboradores?suc=DF04').set('Authorization',`Bearer ${ok}`).expect(200);
  await request(server).get('/ordenes-trabajo/asignar/colaboradores?suc=DF04').set('Authorization',`Bearer ${analyst}`).expect(200);
  await request(server).get('/ordenes-trabajo/asignar/colaboradores-operacion?suc=DF04').set('Authorization',`Bearer ${analyst}`).expect(403);
  if(JSON.stringify(operational.body)!==JSON.stringify(shared.body))throw Error('Catálogos operativo y compartido difieren');
  if(spCalls!==1)throw Error('Lote simulado no ejecutado');
  const result={identity,utc:new Date().toISOString(),checks:{missingJwt:401,invalidJwt:401,withoutFrontPermission:403,unauthorizedBranch:403,authorizedBranch:201,batch:201,analystBatch:403,operationalCatalog:200,sharedCatalog:200,analystSharedCatalog:200,analystOperationalCatalog:403},catalogCount:operational.body.items.length,limitations:'JWT/estrategia/controlador, permisos, rol, sucursales y consultas SELECT de catálogo reales DEV; sesión, auditoría, validación de ORD y SP simuladas. Sin mutación ni UAT.'};
  fs.writeFileSync(path.join(root,'outputs','crud_asignar_crud_scope_dev_20261219','verify_jwt_http.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
 }finally{await app.close();}
}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>source.isInitialized?source.destroy():undefined);
