import 'reflect-metadata';
import { ForbiddenException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../access/access.service';
import { MbBranchAccess } from '../access/mb-branch-access';
import { DatCmovController } from './dat-cmov.controller';
import { DatCmovService } from './dat-cmov.service';
import { DatAlmacenController } from '../dat-almacen/dat-almacen.controller';
import { DatAlmacenService } from '../dat-almacen/dat-almacen.service';

describe('Catálogos legacy y contextuales por HTTP', () => {
  let app: INestApplication;
  const secret = 'test-only-catalog-http';
  const token = jwt.sign({ sub: 9, username: 'TEST', roleId: 8, sid: 'test' }, secret);
  const cmov = { findAll: jest.fn().mockResolvedValue([{ CLSM: 101 }]) };
  const almacen = { findAll: jest.fn().mockResolvedValue([{ ALMACEN: '001' }]) };
  const permissions = jest.fn();
  const total = jest.fn();
  const scope = jest.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [DatCmovController, DatAlmacenController],
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: UsersService, useValue: { findAuthById: jest.fn().mockResolvedValue({ IDUSUARIO: 9, ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }) } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionTimeoutService, useValue: { assertActiveSession: jest.fn() } },
        { provide: DatCmovService, useValue: cmov },
        { provide: DatAlmacenService, useValue: almacen },
        { provide: AccessService, useValue: { getEffectiveCrudPermissions: permissions, hasExplicitFrontTotal: total } },
        { provide: MbBranchAccess, useValue: { resolve: scope } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => { if (app) await app.close(); });
  beforeEach(() => { jest.clearAllMocks(); });

  it.each([
    ['/dat-cmov', '/dat-cmov/consulta/DAT_JAA_MB51'],
    ['/dat-almacen', '/dat-almacen/consulta/DAT_JAA_MB51'],
    ['/dat-almacen', '/dat-almacen/consulta/DAT_JAA_MB52'],
  ])('exige JWT en %s y %s', async (legacy, contextual) => {
    await request(app.getHttpServer()).get(legacy).expect(401);
    await request(app.getHttpServer()).get(contextual).expect(401);
    expect(cmov.findAll).not.toHaveBeenCalled();
    expect(almacen.findAll).not.toHaveBeenCalled();
  });

  it.each(['/dat-cmov', '/dat-almacen'])('bloquea GET y HEAD sin total en %s', async (path) => {
    total.mockResolvedValue(false);
    await request(app.getHttpServer()).get(path).auth(token, { type: 'bearer' }).expect(403);
    await request(app.getHttpServer()).head(path).auth(token, { type: 'bearer' }).expect(403);
    expect(total).toHaveBeenCalledWith(9, 8);
    expect(cmov.findAll).not.toHaveBeenCalled();
    expect(almacen.findAll).not.toHaveBeenCalled();
  });

  it('conserva el formato anterior para ACCESO_TOTAL explícito', async () => {
    total.mockResolvedValue(true);
    await request(app.getHttpServer()).get('/dat-cmov').auth(token, { type: 'bearer' }).expect(200, [{ CLSM: 101 }]);
    await request(app.getHttpServer()).get('/dat-almacen').auth(token, { type: 'bearer' }).expect(200, [{ ALMACEN: '001' }]);
    expect(permissions).not.toHaveBeenCalled();
    expect(scope).not.toHaveBeenCalled();
  });

  it('aplica R a movimientos y rechaza Front ajeno antes de leer', async () => {
    permissions.mockResolvedValue({ canRead: false });
    await request(app.getHttpServer()).get('/dat-cmov/consulta/DAT_JAA_MB51').auth(token, { type: 'bearer' }).expect(403);
    await request(app.getHttpServer()).get('/dat-cmov/consulta/DAT_JAA_MB52').auth(token, { type: 'bearer' }).expect(403);
    expect(cmov.findAll).not.toHaveBeenCalled();
    permissions.mockResolvedValue({ canRead: true });
    await request(app.getHttpServer()).get('/dat-cmov/consulta/DAT_JAA_MB51').auth(token, { type: 'bearer' }).expect(200, [{ CLSM: 101 }]);
  });

  it.each([['DAT_JAA_MB51', 'datmb51'], ['DAT_JAA_MB52', 'datmb52']])('aplica acceso y alcance a almacenes %s', async (front, backend) => {
    scope.mockRejectedValueOnce(new ForbiddenException());
    await request(app.getHttpServer()).get(`/dat-almacen/consulta/${front}`).auth(token, { type: 'bearer' }).expect(403);
    expect(almacen.findAll).not.toHaveBeenCalled();
    scope.mockResolvedValueOnce(['DF01']);
    await request(app.getHttpServer()).get(`/dat-almacen/consulta/${front}`).auth(token, { type: 'bearer' }).expect(200, [{ ALMACEN: '001' }]);
    expect(scope).toHaveBeenLastCalledWith(expect.objectContaining({ sub: 9 }), backend);
  });
});
