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
import { AccessController } from './access.controller';
import { AccessService } from './access.service';

describe('CRUD Front por HTTP', () => {
  let app: INestApplication;
  const secret = 'test-only-crud-front';
  const originalRoles = process.env.ADMIN_ROLE_IDS;
  const originalRole = process.env.ADMIN_ROLE_ID;
  const originalNiveles = process.env.ADMIN_NIVELES;
  const originalNivel = process.env.ADMIN_NIVEL;
  const save = jest.fn().mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
  const legacySave = jest.fn().mockResolvedValue({ idGrupmodFront: 7, permisos: [] });
  const effectiveCrud = jest.fn().mockResolvedValue({
    canRead: false,
    canCreate: false,
    canUpdate: false,
    canDelete: false,
  });
  const hasExplicitFrontTotal = jest.fn().mockResolvedValue(false);
  const groupManager = {
    findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }),
    find: jest.fn().mockResolvedValue([{ IDMOD_FRONT: 1 }, { IDMOD_FRONT: 2 }]),
    query: jest.fn(), delete: jest.fn(), save: jest.fn(), create: jest.fn(),
  };
  const groupService = new AccessService({} as any, {} as any, {} as any, {} as any,
    { find: jest.fn().mockResolvedValue([{ IDMOD_FRONT: 2 }]) } as any,
    { findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }) } as any,
    { manager: { transaction: (fn: any) => fn(groupManager) } } as any,
    {} as any, {} as any, {} as any, {} as any);
  const legacyService = new AccessService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  legacyService.setGrupoFrontCrudPermissions = legacySave;
  legacyService.getGrupoFrontBackendCandidates = jest.fn().mockResolvedValue([
    { idModFront: 8, codigo: 'PV_CAJAS', nombre: 'Front', depto: null, activo: true, candidatos: [
      { codigo: 'factclientshp', idModulo: 10, activo: true, ambiguo: false },
      { codigo: 'datart', idModulo: 11, activo: true, ambiguo: false },
    ] },
  ]) as any;
  const token = (roleId: number) => jwt.sign({ sub: 9, username: 'TEST', roleId, nivel: 77777, sid: 'test' }, secret);
  const body = { idModFront: 8, canRead: true, canCreate: true, canUpdate: false, canDelete: false, activo: true, expectedPermisos: [] };

  beforeAll(async () => {
    process.env.ADMIN_ROLE_IDS = '0';
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [AccessController],
      providers: [
        JwtStrategy,
        { provide: AccessService, useValue: {
          setSingleFrontCrudPermissions: save,
          setLegacyFrontCrudPermissions: legacyService.setLegacyFrontCrudPermissions.bind(legacyService),
          setGrupoFrontMods: groupService.setGrupoFrontMods.bind(groupService),
          getEffectiveCrudPermissions: effectiveCrud,
          hasExplicitFrontTotal,
        } },
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: UsersService, useValue: { findAuthById: jest.fn().mockResolvedValue({ IDUSUARIO: 9, ESTATUS: 'ACTIVO', FORZAR_CAMBIO_PASS: false }) } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionTimeoutService, useValue: { assertActiveSession: jest.fn() } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true }, forbidNonWhitelisted: true }));
    await app.init();
  });
  afterAll(async () => {
    if (app) await app.close();
    for (const [key, value] of Object.entries({ ADMIN_ROLE_IDS: originalRoles, ADMIN_ROLE_ID: originalRole, ADMIN_NIVELES: originalNiveles, ADMIN_NIVEL: originalNivel })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('requiere JWT y administrador', async () => {
    await request(app.getHttpServer()).put('/access/grupos-front/7/permisos-crud-front').send(body).expect(401);
    await request(app.getHttpServer()).put('/access/grupos-front/7/permisos-crud-front').set('Authorization', `Bearer ${token(3)}`).send(body).expect(403);
    expect(save).not.toHaveBeenCalled();
  });
  it('normaliza y consulta permisos propios para el Front/Backend solicitado', async () => {
    const response = await request(app.getHttpServer())
      .get('/access/me/permisos-crud?front=front_sin_mapa&backend=datart')
      .set('Authorization', `Bearer ${token(3)}`)
      .expect(200);

    expect(effectiveCrud).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 9, roleId: 3 }),
      'FRONT_SIN_MAPA',
      'DATART',
      true,
    );
    expect(hasExplicitFrontTotal).toHaveBeenCalledWith(9, 3);
    expect(response.body).toMatchObject({
      ok: true,
      data: {
        canRead: false,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
        accesoTotal: false,
      },
    });
  });
  it('rechaza por HTTP retiro sin snapshot antes de escribir relaciones', async () => {
    await request(app.getHttpServer()).post('/access/grupos-front/7/mods')
      .set('Authorization', `Bearer ${token(0)}`).send({ idModFront: [2] }).expect(409);
    expect(groupManager.query).not.toHaveBeenCalled();
    expect(groupManager.delete).not.toHaveBeenCalled();
    expect(groupManager.save).not.toHaveBeenCalled();
  });
  it('rechaza banderas de texto, claves inesperadas y snapshot ausente', async () => {
    for (const invalid of [{ ...body, canCreate: 'false' }, { ...body, idModulo: 2 }, { ...body, expectedPermisos: undefined }]) {
      await request(app.getHttpServer()).put('/access/grupos-front/7/permisos-crud-front').set('Authorization', `Bearer ${token(0)}`).send(invalid).expect(400);
    }
    expect(save).not.toHaveBeenCalled();
  });
  it('entrega el módulo y las banderas al servicio para un administrador', async () => {
    await request(app.getHttpServer()).put('/access/grupos-front/7/permisos-crud-front').set('Authorization', `Bearer ${token(0)}`).send(body).expect(200);
    expect(save).toHaveBeenCalledWith(7, expect.objectContaining(body));
  });
  it('contrato heredado exige administrador y preserva unión de permisos divergentes', async () => {
    const a = { idModFront: 8, idModulo: 10, canRead: true, canCreate: true, canUpdate: false, canDelete: false, activo: true };
    const b = { ...a, idModulo: 11, canCreate: false, canUpdate: true };
    const expectedPermisos = [a, b];
    const reduced = expectedPermisos.map((row) => ({ ...row, canCreate: false, canUpdate: false }));
    const union = expectedPermisos.map((row) => ({ ...row, canCreate: true, canUpdate: true }));
    const url = '/access/grupos-front/7/permisos-crud';
    await request(app.getHttpServer()).put(url).send({ expectedPermisos, permisos: union }).expect(401);
    await request(app.getHttpServer()).put(url).set('Authorization', `Bearer ${token(3)}`).send({ expectedPermisos, permisos: union }).expect(403);
    await request(app.getHttpServer()).put(url).set('Authorization', `Bearer ${token(0)}`).send({ expectedPermisos, permisos: reduced }).expect(409);
    expect(legacySave).not.toHaveBeenCalled();
    await request(app.getHttpServer()).put(url).set('Authorization', `Bearer ${token(0)}`).send({ expectedPermisos, permisos: union }).expect(200);
    expect(legacySave).toHaveBeenCalledWith(7, { expectedPermisos, permisos: union }, [{
      idModFront: 8,
      codigoFront: 'PV_CAJAS',
      backends: [{ codigo: 'factclientshp', idModulo: 10 }, { codigo: 'datart', idModulo: 11 }],
    }]);
  });
});
