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
import { UsersService } from '../users/users.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';
import { AccessService } from '../access/access.service';

describe('HTTP administración de roles', () => {
  let app: INestApplication;
  const secret = 'test-only-roles-secret';
  let explicitTotal = false;
  const token = (roleId: unknown) => jwt.sign({ sub: 9, username: 'TEST', roleId, nivel: null, sid: 'test' }, secret);
  const roles = { findAll: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({ IDROL: 3 }),
    update: jest.fn().mockResolvedValue({ IDROL: 3 }), remove: jest.fn().mockResolvedValue({ deleted: true }) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [RolesController], providers: [JwtStrategy, { provide: RolesService, useValue: roles },
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: UsersService, useValue: { findAuthById: jest.fn().mockResolvedValue({ IDUSUARIO: 9, ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }) } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: AccessService, useValue: { hasExplicitFrontTotal: jest.fn(async () => explicitTotal) } },
        { provide: SessionTimeoutService, useValue: { assertActiveSession: jest.fn() } }] }).compile();
    app = module.createNestApplication(); await app.init();
  });
  afterAll(async () => { if (app) await app.close(); });
  it('requiere ACCESO_TOTAL para lectura y rechaza escrituras sin rol administrativo', async () => {
    await request(app.getHttpServer()).post('/roles').send({}).expect(401);
    const bearer = `Bearer ${token(15011)}`;
    await request(app.getHttpServer()).get('/roles').set('Authorization', bearer).expect(403);
    await request(app.getHttpServer()).post('/roles').set('Authorization', bearer).send({}).expect(403);
    await request(app.getHttpServer()).patch('/roles/3').set('Authorization', bearer).send({}).expect(403);
    await request(app.getHttpServer()).delete('/roles/3').set('Authorization', bearer).expect(403);
    expect(roles.create).not.toHaveBeenCalled(); expect(roles.update).not.toHaveBeenCalled(); expect(roles.remove).not.toHaveBeenCalled();
  });
  it('rechaza escrituras de ADMIN si falta ACCESO_TOTAL', async () => {
    explicitTotal = false;
    roles.create.mockClear(); roles.update.mockClear(); roles.remove.mockClear();
    const role = Number((process.env.ADMIN_ROLE_IDS ?? process.env.ADMIN_ROLE_ID ?? '0').split(',')[0]);
    const bearer = `Bearer ${token(role)}`;
    await request(app.getHttpServer()).post('/roles').set('Authorization', bearer).send({}).expect(403);
    await request(app.getHttpServer()).patch('/roles/3').set('Authorization', bearer).send({}).expect(403);
    await request(app.getHttpServer()).delete('/roles/3').set('Authorization', bearer).expect(403);
    expect(roles.create).not.toHaveBeenCalled();
    expect(roles.update).not.toHaveBeenCalled();
    expect(roles.remove).not.toHaveBeenCalled();
  });
  it('admite rol administrativo configurado', async () => {
    explicitTotal = true;
    const role = Number((process.env.ADMIN_ROLE_IDS ?? process.env.ADMIN_ROLE_ID ?? '0').split(',')[0]);
    const bearer = `Bearer ${token(role)}`;
    await request(app.getHttpServer()).get('/roles').set('Authorization', bearer).expect(200);
    await request(app.getHttpServer()).post('/roles').set('Authorization', bearer).send({}).expect(201);
    await request(app.getHttpServer()).patch('/roles/3').set('Authorization', bearer).send({}).expect(200);
    await request(app.getHttpServer()).delete('/roles/3').set('Authorization', bearer).expect(200);
  });
  it('rechaza rol booleano en JWT firmado', async () => {
    await request(app.getHttpServer()).post('/roles').set('Authorization', `Bearer ${token(false)}`).send({}).expect(403);
  });
});
