require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),{randomBytes,createHash}=require('node:crypto');
const {DataSource}=require('typeorm'),{Test}=require('@nestjs/testing'),{PassportModule}=require('@nestjs/passport'),{ConfigService}=require('@nestjs/config');
const request=require('supertest'),jwt=require('jsonwebtoken');
const {JwtStrategy}=require('../dist/modules/auth/jwt.strategy');
const {UsersService}=require('../dist/modules/users/users.service');
const {AuditService}=require('../dist/modules/audit/audit.service');
const {SessionTimeoutService}=require('../dist/modules/auth/session-timeout.service');
const {AccessService}=require('../dist/modules/access/access.service');
const {OrdenesTrabajoService}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.service');
const {OrdenesTrabajoController}=require('../dist/modules/ordenes-trabajo/ordenes-trabajo.controller');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const source=new DataSource({type:'mssql',host:'172.16.100.40',port:1434,username:env.DB_USER,password:env.DB_PASS,database:'IOEDESARROLLO',schema:'dbo',synchronize:false,entities:[],options:{encrypt:false,trustServerCertificate:true},extra:{requestTimeout:60000}});
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function main(){
 await source.initialize();const identity=(await source.query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
 const expected=JSON.parse(fs.readFileSync(path.join(root,'outputs','crud_garantia_sp_preflight_dev_v2.json'),'utf8'));
 const defs=await source.query("SELECT OBJECT_NAME(object_id) AS name,definition FROM sys.sql_modules WHERE object_id IN (OBJECT_ID('dbo.sp_ordenes_trabajo_garantia'),OBJECT_ID('dbo.sp_ordenes_trabajo_set_estado'),OBJECT_ID('dbo.tr_PV_CTR_ORDS_flujo_hist'))");
 const expectedHash=new Map([...expected.procedures.map(x=>[x.nombre,x.sha256]),...expected.triggerDetails.map(x=>[x.nombre,x.sha256])]);
 if(defs.length!==3||defs.some(d=>expectedHash.get(d.name)!==createHash('sha256').update(d.definition).digest('hex')))throw Error('Procedimientos o trigger cambiaron');
 const runner=source.createQueryRunner();await runner.connect();await runner.startTransaction('SERIALIZABLE');let app,rolledBack=false,selected,previous,historyBefore,identityBefore;
 try{
  const query=(t,p=[])=>runner.query(t,p),users=await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC,ESTATUS,FORZAR_CAMBIO_PASS FROM dbo.USUARIO WHERE IDUSUARIO=12018 AND ESTATUS='ACTIVO'");
  if(users.length!==1||users[0].FORZAR_CAMBIO_PASS)throw Error('Usuario DEV no apto');
  const u=users[0],ur={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO])},rr={find:({where})=>query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL])};
  const access=new AccessService({},{},{},{},{},{},{manager:{query}},rr,ur,{},{}),user={sub:u.IDUSUARIO,idUsuario:u.IDUSUARIO,roleId:u.IDROL,username:u.USERNAME,suc:u.SUC,sid:'simulated-session'};
  const flags=await access.getEffectiveCrudPermissions(user,'DAT_JAO_ORD_ENTREGADAS','ordenes-trabajo',true);if(!flags.canRead||!flags.canUpdate)throw Error('Usuario sin R+U');
  const scope=await access.getUserBranchScope(user,'DAT_JAO_ORD_ENTREGADAS');if(scope.accesoTotal||!scope.sucursales.includes('DF01'))throw Error('Alcance DEV inesperado');
  const candidates=await query("SELECT TOP(1) IORD FROM dbo.PV_CTR_ORDS WITH (UPDLOCK,HOLDLOCK) WHERE SUC='DF01' AND IORD LIKE 'DF01%' AND ABS(TRY_CONVERT(float,ESTSEGU)-11)<0.0001 ORDER BY IORD");if(candidates.length!==1)throw Error('Sin ORD candidata');selected=candidates[0].IORD;
  previous=await query('SELECT * FROM dbo.PV_CTR_ORDS WITH (UPDLOCK,HOLDLOCK) WHERE IORD=@0',[selected]);if(previous.length!==1)throw Error('Clave ORD no única');
  historyBefore=await query('SELECT * FROM dbo.PV_CTR_ORDS_FLUJO_HIST WITH (HOLDLOCK) WHERE IORD=@0 ORDER BY ID',[selected]);
  identityBefore=(await query("SELECT CONVERT(varchar(40),IDENT_CURRENT('dbo.PV_CTR_ORDS_FLUJO_HIST')) AS value"))[0].value;
  const secret=randomBytes(32).toString('hex'),config={getOrThrow:()=>secret,get:()=>undefined},audit={log:async()=>undefined},service=new OrdenesTrabajoService({query},audit,config,access);
  const module=await Test.createTestingModule({imports:[PassportModule.register({defaultStrategy:'jwt'})],controllers:[OrdenesTrabajoController],providers:[JwtStrategy,{provide:AccessService,useValue:access},{provide:OrdenesTrabajoService,useValue:service},{provide:ConfigService,useValue:config},{provide:UsersService,useValue:{findAuthById:async()=>u}},{provide:SessionTimeoutService,useValue:{assertActiveSession:async()=>undefined}},{provide:AuditService,useValue:audit}]}).compile();
  app=module.createNestApplication();await app.init();const token=jwt.sign(user,secret,{expiresIn:'2m'});
  await request(app.getHttpServer()).post(`/ordenes-trabajo/${encodeURIComponent(selected)}/garantia`).set('Authorization',`Bearer ${token}`).send({motivo:'ENSAYO ROLLBACK DEV'}).expect(201);
  const during=await query('SELECT ESTSEGU FROM dbo.PV_CTR_ORDS WHERE IORD=@0',[selected]);if(during.length!==1||Math.abs(Number(during[0].ESTSEGU)-9.3)>0.0001)throw Error('Flujo no cambió a 9.3');
  await runner.rollbackTransaction();rolledBack=true;
  const after=await source.query('SELECT * FROM dbo.PV_CTR_ORDS WHERE IORD=@0',[selected]),historyAfter=await source.query('SELECT * FROM dbo.PV_CTR_ORDS_FLUJO_HIST WHERE IORD=@0 ORDER BY ID',[selected]);
  if(hash(after)!==hash(previous)||hash(historyAfter)!==hash(historyBefore))throw Error('Postflight de filas no coincide');
  const identityAfter=(await source.query("SELECT CONVERT(varchar(40),IDENT_CURRENT('dbo.PV_CTR_ORDS_FLUJO_HIST')) AS value"))[0].value;
  const result={identity,utc:new Date().toISOString(),httpStatus:201,flowDuring:9.3,orderRestored:true,historyRestored:true,identityBefore,identityAfter,limitations:'JWT firmado/estrategia reales con secreto efímero, usuario y permisos reales DEV; sesión y auditoría simuladas. IDENTITY puede avanzar pese a rollback. Una ORD; no UAT ni concurrencia.'};
  fs.writeFileSync(path.join(root,'outputs','crud_garantia_jwt_sp_rollback_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify(result)+'\n');
 }finally{if(!rolledBack&&runner.isTransactionActive){try{await runner.rollbackTransaction()}catch(_){}}if(app)await app.close();await runner.release();}
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1}).finally(()=>source.isInitialized?source.destroy():undefined);
