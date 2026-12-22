require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto'),{DataSource}=require('typeorm'),{Test}=require('@nestjs/testing'),{PassportModule}=require('@nestjs/passport'),{ConfigService}=require('@nestjs/config'),request=require('supertest'),jwt=require('jsonwebtoken');
const {JwtStrategy}=require('../dist/modules/auth/jwt.strategy'),{UsersService}=require('../dist/modules/users/users.service'),{DatSucController}=require('../dist/modules/dat-suc/dat-suc.controller'),{DatSucCrudGuard}=require('../dist/modules/dat-suc/dat-suc-crud.guard'),{DatSucService}=require('../dist/modules/dat-suc/dat-suc.service'),{AccessService}=require('../dist/modules/access/access.service'),{AuditService}=require('../dist/modules/audit/audit.service'),{SessionTimeoutService}=require('../dist/modules/auth/session-timeout.service');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const source=new DataSource({type:'mssql',host:'172.16.100.40',port:1434,username:env.DB_USER,password:env.DB_PASS,database:'IOEDESARROLLO',schema:'dbo',synchronize:false,entities:[],options:{encrypt:false,trustServerCertificate:true}});
async function main(){await source.initialize();const query=(t,p=[])=>{if(!/^\s*SELECT\b/i.test(t))throw Error('Solo SELECT');return source.query(t,p)};const identity=(await query('SELECT DB_NAME() db,@@SERVERNAME servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const users=await query("SELECT IDUSUARIO,IDROL,NIVEL,USERNAME,SUC,ESTATUS,FORZAR_CAMBIO_PASS FROM dbo.USUARIO WHERE IDUSUARIO IN (2,3) AND ESTATUS='ACTIVO' ORDER BY IDUSUARIO");if(users.length!==2||users.some(x=>x.FORZAR_CAMBIO_PASS))throw Error('Usuarios no disponibles');
 const ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])},rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
 const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),secret=randomBytes(32).toString('hex'),service={findAuthById:async id=>users.find(u=>u.IDUSUARIO===id),findAll:async()=>[{SUC:'DF01',DESC:'Centro',ENCAR:'TEST',RFC:'TEST',DIRECCION:'D',CONTACTO:'C'}],findOne:async()=>({IDUSUARIO:99,PASSWORD_HASH:'hidden'}),create:async()=>({IDUSUARIO:99,PASSWORD_HASH:'hidden'}),update:async()=>({IDUSUARIO:99}),remove:async()=>({ok:true})};
 const mod=await Test.createTestingModule({imports:[PassportModule.register({defaultStrategy:'jwt'})],controllers:[DatSucController],providers:[JwtStrategy,DatSucCrudGuard,{provide:UsersService,useValue:service},{provide:DatSucService,useValue:service},{provide:AccessService,useValue:access},{provide:ConfigService,useValue:{getOrThrow:()=>secret}},{provide:AuditService,useValue:{log:async()=>undefined}},{provide:SessionTimeoutService,useValue:{assertActiveSession:async()=>undefined}}]}).compile();const app=mod.createNestApplication();await app.init();
 try{const token=id=>{const u=users.find(x=>x.IDUSUARIO===id);return jwt.sign({sub:u.IDUSUARIO,idUsuario:u.IDUSUARIO,roleId:u.IDROL,nivel:u.NIVEL,username:u.USERNAME,suc:u.SUC,sid:'simulated'},secret,{expiresIn:'2m'})},admin=token(2),other=token(3),server=app.getHttpServer();
  await request(server).get('/dat-suc').expect(401);
  const shared=await request(server).get('/dat-suc').set('Authorization',`Bearer ${other}`).expect(200);
  if(shared.body[0].RFC!=='TEST'||shared.body[0].ENCAR!=='TEST'||'DIRECCION' in shared.body[0]||'CONTACTO' in shared.body[0])throw Error('Proyección compartida incorrecta');
  for(const method of ['get','head']) {
    await request(server)[method]('/dat-suc/DF01').set('Authorization',`Bearer ${other}`).expect(403);
    await request(server)[method]('/dat-suc/DF01').set('Authorization',`Bearer ${admin}`).expect(200);
  }
  await request(server).post('/dat-suc').set('Authorization',`Bearer ${other}`).send({}).expect(403);
  const full=await request(server).get('/dat-suc').set('Authorization',`Bearer ${admin}`).expect(200);
  if(full.body[0].DIRECCION!=='D'||full.body[0].CONTACTO!=='C')throw Error('Listado incompleto');
  await request(server).post('/dat-suc').set('Authorization',`Bearer ${admin}`).send({}).expect(201);
  await request(server).patch('/dat-suc/DF01').set('Authorization',`Bearer ${admin}`).send({}).expect(200);
  await request(server).delete('/dat-suc/DF01').set('Authorization',`Bearer ${admin}`).expect(200);
  const result={identity,utc:new Date().toISOString(),checks:{unauthenticated:401,withoutCrudWrite:403,sharedCatalog:200,detailDenied:403,detailAllowed:200,adminRead:200,adminCreate:201,adminUpdate:200,adminDelete:200},limitations:'JWT/estrategia y permisos reales DEV; sesión, listado y escrituras simuladas. Variables de proceso ADMIN pueden diferir de .env; no UAT.'};fs.writeFileSync(path.join(root,'outputs',`crud_dat_suc_jwt_http_verify_dev_${Date.now()}.json`),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
 }finally{await app.close();}}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>source.isInitialized?source.destroy():undefined);
