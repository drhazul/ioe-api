import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { AuditService } from '../audit/audit.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { AccessService } from '../access/access.service';

describe('HTTP de usuarios', () => {
  let app: INestApplication;
  const secret = 'test-only-users-secret';
  const token = (roleId: unknown) => jwt.sign({ sub: 9, username: 'TEST', roleId, nivel: null, sid: 'test' }, secret);
  const row = { IDUSUARIO: 7, PASSWORD_HASH: 'hash-test' };
  const fullAuthorization = { accesoTotal: true, permissions: { canRead: true, canCreate: true, canUpdate: true, canDelete: true } };
  const access = { getEffectiveCrudAuthorization: jest.fn().mockResolvedValue(fullAuthorization) };
  const service = {
    findAuthById: jest.fn().mockResolvedValue({ IDUSUARIO: 9, ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }),
    nextCajaUsername: jest.fn().mockResolvedValue({username:'caja'}),
    findAll: jest.fn().mockResolvedValue([row]), findOne: jest.fn().mockResolvedValue(row),
    create: jest.fn().mockResolvedValue(row), update: jest.fn().mockResolvedValue(row), remove: jest.fn().mockResolvedValue({ deleted: true }),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })], controllers: [UsersController],
      providers: [JwtStrategy, { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: UsersService, useValue: service }, { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: AccessService, useValue: access },
        { provide: SessionTimeoutService, useValue: { assertActiveSession: jest.fn() } }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => { if (app) await app.close(); });
  it.each(['/users','/users/7','/users/administracion/lista','/users/administracion/7','/users/sugerencias/caja-username'])('exige lectura en %s', async path => {
    const server = app.getHttpServer();
    await request(server).get(path).expect(401);
    for (const method of ['get','head'] as const) {
      access.getEffectiveCrudAuthorization.mockResolvedValueOnce({accesoTotal:false, permissions:{canRead:false, canCreate:true, canUpdate:true, canDelete:true}});
      await request(server)[method](path).set('Authorization', `Bearer ${token(15011)}`).expect(403);
      const res=await request(server)[method](path).set('Authorization', `Bearer ${token(0)}`).expect(200);
      expect(res.text ?? '').not.toContain('PASSWORD_HASH');
    }
  });
  it('informa capacidad administrativa usando la misma regla que el guard', async () => {
    const server = app.getHttpServer();
    await request(server).get('/users/administracion/capacidades').expect(401);
    const other = await request(server).get('/users/administracion/capacidades').set('Authorization', `Bearer ${token(15011)}`).expect(200);
    expect(other.body.canAdminister).toBe(false);
    const role = Number((process.env.ADMIN_ROLE_IDS ?? process.env.ADMIN_ROLE_ID ?? '0').split(',')[0]);
    access.getEffectiveCrudAuthorization.mockResolvedValueOnce({accesoTotal:false, permissions:{canRead:true, canCreate:true, canUpdate:true, canDelete:true}});
    const noTotal = await request(server).get('/users/administracion/capacidades').set('Authorization', `Bearer ${token(role)}`).expect(200);
    expect(noTotal.body.canAdminister).toBe(false);
    const admin = await request(server).get('/users/administracion/capacidades').set('Authorization', `Bearer ${token(role)}`).expect(200);
    expect(admin.body.canAdminister).toBe(true);
  });
  it('rechaza escrituras sin token o sin facultad administrativa', async () => {
    await request(app.getHttpServer()).post('/users').send({}).expect(401);
    for (const credential of [token(15011), token(null)]) {
      await request(app.getHttpServer()).post('/users').set('Authorization', `Bearer ${credential}`).send({}).expect(403);
      await request(app.getHttpServer()).patch('/users/7').set('Authorization', `Bearer ${credential}`).send({}).expect(403);
      await request(app.getHttpServer()).delete('/users/7').set('Authorization', `Bearer ${credential}`).expect(403);
    }
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });
  it('admite criterio administrativo configurado y elimina hash de respuesta', async () => {
    const role = Number((process.env.ADMIN_ROLE_IDS ?? process.env.ADMIN_ROLE_ID ?? '0').split(',')[0]);
    const credential = token(role);
    const response = await request(app.getHttpServer()).post('/users').set('Authorization', `Bearer ${credential}`).send({}).expect(201);
    expect(response.body).not.toHaveProperty('PASSWORD_HASH');
    await request(app.getHttpServer()).patch('/users/7').set('Authorization', `Bearer ${credential}`).send({}).expect(200);
    await request(app.getHttpServer()).delete('/users/7').set('Authorization', `Bearer ${credential}`).expect(200);
  });
  it('deniega CRUD directo a identidad admin sin ACCESO_TOTAL', async () => {
    const role = Number((process.env.ADMIN_ROLE_IDS ?? process.env.ADMIN_ROLE_ID ?? '0').split(',')[0]);
    access.getEffectiveCrudAuthorization.mockResolvedValue({accesoTotal:false, permissions:{canRead:true, canCreate:true, canUpdate:true, canDelete:true}});
    service.create.mockClear();
    service.update.mockClear();
    service.remove.mockClear();
    const credential = token(role);
    await request(app.getHttpServer()).get('/users/7').set('Authorization', `Bearer ${credential}`).expect(403);
    await request(app.getHttpServer()).post('/users').set('Authorization', `Bearer ${credential}`).send({}).expect(403);
    await request(app.getHttpServer()).patch('/users/7').set('Authorization', `Bearer ${credential}`).send({}).expect(403);
    await request(app.getHttpServer()).delete('/users/7').set('Authorization', `Bearer ${credential}`).expect(403);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });
});
