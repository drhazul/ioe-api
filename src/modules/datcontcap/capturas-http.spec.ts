import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { CapturasAccessGuard } from './capturas-access.guard';
import { DatContCapController } from './datcontcap.controller';
import { DatContCapService } from './datcontcap.service';

describe('autorización HTTP de capturas', () => {
  let app: INestApplication;
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const service = { conteosDisponibles: jest.fn().mockResolvedValue([]), capturar: jest.fn().mockResolvedValue({ ok: true }) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DatContCapController],
      providers: [CapturasAccessGuard, { provide: AccessService, useValue: access }, { provide: DatContCapService, useValue: service }],
    }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: any) => {
      ctx.switchToHttp().getRequest().user = { sub: 8, roleId: 2, username: 'usuario' };
      return true;
    } }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => { jest.clearAllMocks(); });
  it('rechaza lectura sin R y escritura sin C antes de invocar el servicio', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false, canCreate: false });
    await request(app.getHttpServer()).get('/capturas/conteos-disponibles').expect(403);
    await request(app.getHttpServer()).post('/capturas').send({}).expect(403);
    expect(service.conteosDisponibles).not.toHaveBeenCalled();
    expect(service.capturar).not.toHaveBeenCalled();
  });
  it('aplica R y C por separado usando el triple configurado', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canCreate: false });
    await request(app.getHttpServer()).get('/capturas/conteos-disponibles').expect(200);
    await request(app.getHttpServer()).post('/capturas').send({}).expect(403);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 8, roleId: 2, username: 'usuario' }, 'DAT_CONT_CAPTURA', 'capturas', true,
    );
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false, canCreate: true });
    await request(app.getHttpServer()).post('/capturas').send({}).expect(201);
  });
});

describe('JWT firmado y permiso HTTP de capturas', () => {
  let app: INestApplication;
  const secret = 'capturas-test-only-secret';
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const service = { conteosDisponibles: jest.fn().mockResolvedValue([]) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [DatContCapController],
      providers: [JwtStrategy, CapturasAccessGuard,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: UsersService, useValue: { findAuthById: jest.fn().mockResolvedValue({ IDUSUARIO: 8, ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }) } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionTimeoutService, useValue: { assertActiveSession: jest.fn() } },
        { provide: AccessService, useValue: access }, { provide: DatContCapService, useValue: service }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  it('rechaza anónimo y firma inválida; aplica CRUD después de JWT válido', async () => {
    await request(app.getHttpServer()).get('/capturas/conteos-disponibles').expect(401);
    const payload = { sub: 8, roleId: 2, username: 'usuario', sid: 'test' };
    await request(app.getHttpServer()).get('/capturas/conteos-disponibles').set('Authorization', `Bearer ${jwt.sign(payload, 'otra-clave')}`).expect(401);
    const token = jwt.sign(payload, secret);
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
    await request(app.getHttpServer()).get('/capturas/conteos-disponibles').set('Authorization', `Bearer ${token}`).expect(403);
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true });
    await request(app.getHttpServer()).get('/capturas/conteos-disponibles').set('Authorization', `Bearer ${token}`).expect(200);
  });
});

describe('alcance HTTP de capturas con servicio real', () => {
  let app: INestApplication;
  const access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true, canCreate: true }), hasExplicitFrontTotal: jest.fn().mockResolvedValue(false) };
  const assignments = { find: jest.fn().mockResolvedValue([{ SUC: 'DF01' }]) };
  const controls = { find: jest.fn().mockResolvedValue([{ CONT: 'C1', SUC: 'DF01', ESTA: 'CAPTURA' }]) };
  const service = new DatContCapService({} as never, {} as never, controls as never, {} as never, {} as never, assignments as never, access as never);
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DatContCapController],
      providers: [CapturasAccessGuard, { provide: AccessService, useValue: access }, { provide: DatContCapService, useValue: service }],
    }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: any) => {
      ctx.switchToHttp().getRequest().user = { sub: 8, roleId: 2, username: 'usuario' };
      return true;
    } }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  it('rechaza sucursal no asignada aun con permiso de lectura', async () => {
    await request(app.getHttpServer()).get('/capturas/summary').query({ cont: 'C1', suc: 'DF02' }).expect(403);
    expect(controls.find).not.toHaveBeenCalled();
  });
  it('rechaza escritura en sucursal ajena antes de acceder a controles', async () => {
    await request(app.getHttpServer()).post('/capturas').send({ cont: 'C1', suc: 'DF02', almacen: '001', cantidad: 1, upc: '123' }).expect(403);
    expect(controls.find).not.toHaveBeenCalled();
  });
  it('rechaza POST sin creación aun cuando la sucursal está asignada', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValueOnce({ canRead: true, canCreate: false });
    await request(app.getHttpServer()).post('/capturas').send({ cont: 'C1', suc: 'DF01', almacen: '001', cantidad: 1, upc: '123' }).expect(403);
    expect(controls.find).not.toHaveBeenCalled();
  });
});
