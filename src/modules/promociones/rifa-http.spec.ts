import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { CajonEstadoSupervisorGuard } from '../cajon-estado/guards/cajon-estado-supervisor.guard';
import { CajonEstadoSessionStore } from '../cajon-estado/cajon-estado-session.store';
import { PvCotizacionesCierreController } from '../pvctrfolasvr/pv-cotizaciones-cierre.controller';
import { PvCotizacionesCierreService } from '../pvctrfolasvr/pv-cotizaciones-cierre.service';
import { PromocionesController } from './promociones.controller';
import { PromocionesService } from './promociones.service';

describe('HTTP de rifa con autenticación y supervisor',()=>{
 let app:INestApplication,store:CajonEstadoSessionStore;
 const secret='test-only-secret-for-rifa';
 const token=jwt.sign({sub:1,username:'QA',roleId:1,suc:'DF01',sid:'TEST'},secret);
 const service={getRifaReimpresion:jest.fn().mockResolvedValue({cuponesRifa:[]})};
 const promos={saveRifaConfig:jest.fn().mockResolvedValue({ID_PROM:7})};
 beforeAll(async()=>{
  const module=await Test.createTestingModule({imports:[PassportModule.register({defaultStrategy:'jwt'})],controllers:[PvCotizacionesCierreController,PromocionesController],providers:[
   JwtStrategy,CajonEstadoSupervisorGuard,CajonEstadoSessionStore,
   {provide:ConfigService,useValue:{getOrThrow:()=>secret}},
   {provide:UsersService,useValue:{findAuthById:async()=>({IDUSUARIO:1,ESTATUS:'ACTIVO',FORZAR_CAMBIO_PASS:false})}},
   {provide:AuditService,useValue:{log:async()=>{}}},
   {provide:SessionTimeoutService,useValue:{assertActiveSession:async()=>{}}},
   {provide:PvCotizacionesCierreService,useValue:service},
   {provide:PromocionesService,useValue:promos},
  ]}).compile();
  app=module.createNestApplication();app.useGlobalPipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}));await app.init();
  store=module.get(CajonEstadoSessionStore);
 });
 afterAll(async()=>{await app.close();});
 it('rechaza reimpresión sin JWT o sin autorización de supervisor',async()=>{
  await request(app.getHttpServer()).get('/pv/cotizaciones/VF-1/rifa/reimpresion').expect(401);
  await request(app.getHttpServer()).get('/pv/cotizaciones/VF-1/rifa/reimpresion').set('Authorization',`Bearer ${token}`).expect(403);
 });
 it('rechaza sesión de supervisor asignada a otro usuario',async()=>{
  const session=store.issue({scope:'CAJON_ESTADO',supervisorUserId:2,requestedByUserId:99});
  await request(app.getHttpServer()).get('/pv/cotizaciones/VF-1/rifa/reimpresion').set('Authorization',`Bearer ${token}`).set('x-cajon-estado-token',session.token).expect(403);
 });
 it('permite reimpresión con ambas autorizaciones',async()=>{
  const session=store.issue({scope:'CAJON_ESTADO',supervisorUserId:2,requestedByUserId:1});
  await request(app.getHttpServer()).get('/pv/cotizaciones/VF-1/rifa/reimpresion').set('Authorization',`Bearer ${token}`).set('x-cajon-estado-token',session.token).expect(200);
  expect(service.getRifaReimpresion).toHaveBeenCalledWith('VF-1',expect.objectContaining({sub:1}));
 });
 it('rechaza configuración no válida y acepta configuración autorizada',async()=>{
  const url='/promociones/7/rifa/configuracion';
  await request(app.getHttpServer()).put(url).set('Authorization',`Bearer ${token}`).send({MONTO_MINIMO:0,IMPORTE_POR_FOLIO:0}).expect(400);
  await request(app.getHttpServer()).put(url).set('Authorization',`Bearer ${token}`).send({MONTO_MINIMO:100,IMPORTE_POR_FOLIO:50,TODAS_FORMAS:true,FORMAS:[]}).expect(200);
  expect(promos.saveRifaConfig).toHaveBeenCalledWith('7',expect.objectContaining({MONTO_MINIMO:100}),expect.objectContaining({sub:1}));
 });
});
