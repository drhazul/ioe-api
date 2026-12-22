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

describe('asignación de módulos Front por HTTP', () => {
  let app: INestApplication;
  let manager: {
    findOne: jest.Mock;
    find: jest.Mock;
    query: jest.Mock;
    delete: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let relationIds: number[];
  const secret = 'test-only-front-groups';
  const originalRoles = process.env.ADMIN_ROLE_IDS;
  const originalRole = process.env.ADMIN_ROLE_ID;
  const originalNiveles = process.env.ADMIN_NIVELES;
  const originalNivel = process.env.ADMIN_NIVEL;
  const token = () =>
    jwt.sign(
      { sub: 9, username: 'TEST', roleId: 0, nivel: 77777, sid: 'test' },
      secret,
    );

  beforeAll(() => {
    process.env.ADMIN_ROLE_IDS = '0';
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;
  });

  beforeEach(async () => {
    relationIds = [1, 2];
    manager = {
      findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }),
      find: jest.fn().mockImplementation(async () =>
        relationIds.map((id) => ({ IDMOD_FRONT: id })),
      ),
      query: jest.fn().mockResolvedValue([{ total: 0 }]),
      delete: jest.fn().mockImplementation(async (_entity, criteria) => {
        const removed = criteria.IDMOD_FRONT.value as number[];
        relationIds = relationIds.filter((id) => !removed.includes(id));
      }),
      create: jest.fn((_entity, row) => row),
      save: jest.fn().mockImplementation(async (_entity, rows) => {
        relationIds.push(...rows.map((row) => row.IDMOD_FRONT));
      }),
    };
    const modRepo = {
      find: jest.fn().mockResolvedValue(
        [1, 2, 3, 4].map((id) => ({ IDMOD_FRONT: id })),
      ),
    };
    const groupRepo = {
      findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }),
    };
    const relationRepo = {
      manager: { transaction: (callback) => callback(manager) },
    };
    const service = new AccessService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      modRepo as any,
      groupRepo as any,
      relationRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [AccessController],
      providers: [
        JwtStrategy,
        { provide: AccessService, useValue: service },
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        {
          provide: UsersService,
          useValue: {
            findAuthById: jest.fn().mockResolvedValue({
              IDUSUARIO: 9,
              ESTATUS: 'ACTIVO',
              FORZAR_CAMBIO_PASS: false,
            }),
          },
        },
        { provide: AuditService, useValue: { log: jest.fn() } },
        {
          provide: SessionTimeoutService,
          useValue: { assertActiveSession: jest.fn() },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  afterAll(() => {
    for (const [key, value] of Object.entries({
      ADMIN_ROLE_IDS: originalRoles,
      ADMIN_ROLE_ID: originalRole,
      ADMIN_NIVELES: originalNiveles,
      ADMIN_NIVEL: originalNivel,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('preserva compatibilidad legacy al agregar módulos sin snapshot', async () => {
    const response = await request(app.getHttpServer())
      .post('/access/grupos-front/7/mods')
      .set('Authorization', `Bearer ${token()}`)
      .send({ idModFront: [1, 2, 3] })
      .expect(201);

    expect(response.body.data).toEqual({
      idGrupmodFront: 7,
      idModFront: [1, 2, 3],
    });
    expect(relationIds.sort()).toEqual([1, 2, 3]);
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('responde HTTP 409 y no escribe si request legacy quitaría vínculo vigente', async () => {
    const response = await request(app.getHttpServer())
      .post('/access/grupos-front/7/mods')
      .set('Authorization', `Bearer ${token()}`)
      .send({ idModFront: [2, 3] })
      .expect(409);

    expect(response.body.message).toContain('expectedIdModFront');
    expect(manager.query).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
    expect(relationIds).toEqual([1, 2]);
  });

  it('responde HTTP 409 ante snapshot obsoleto y no escribe', async () => {
    const response = await request(app.getHttpServer())
      .post('/access/grupos-front/7/mods')
      .set('Authorization', `Bearer ${token()}`)
      .send({ idModFront: [1, 3], expectedIdModFront: [1] })
      .expect(409);

    expect(response.body.message).toContain('El grupo cambió');
    expect(manager.query).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
    expect(relationIds).toEqual([1, 2]);
  });
});
