import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { JrqController } from './jrq.controller';
import { JrqService } from './jrq.service';
import { workbook } from './jrq-excel';

describe('JRQ por HTTP', () => {
  let app: INestApplication;
  const secret = 'test-only-jrq';
  const flags = jest.fn();
  const manager = {
    query: jest.fn().mockResolvedValue([{ fila: 2, copies: 1, DEPA: null }]),
    insert: jest.fn(),
  };
  const db = { manager, transaction: jest.fn((_, fn) => fn(manager)) };
  const service = new JrqService(
    db as never,
    { getEffectiveCrudPermissions: flags } as never,
  );
  const token = jwt.sign(
    { sub: 9, username: 'TEST', roleId: 12008, nivel: 77777, sid: 'test' },
    secret,
  );

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [JrqController],
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        {
          provide: UsersService,
          useValue: {
            findAuthById: jest
              .fn()
              .mockResolvedValue({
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
        { provide: JrqService, useValue: service },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  it('exige sesion y lectura para descargar', async () => {
    const server = app.getHttpServer();
    await request(server).get('/jrq/plantilla').expect(401);
    flags.mockResolvedValue({ canRead: false });
    await request(server)
      .get('/jrq/plantilla')
      .set('Authorization', 'Bearer ' + token)
      .expect(403);
    flags.mockResolvedValue({ canRead: true });
    await request(server)
      .get('/jrq/plantilla')
      .set('Authorization', 'Bearer ' + token)
      .expect('Content-Type', /spreadsheetml/)
      .expect(200);
  });
  it('aplica contexto Front y mapa canónico a plantilla JRQ', async () => {
    const server = app.getHttpServer();
    flags.mockClear().mockResolvedValue({ canRead: true });
    await request(server)
      .get('/jrq/plantilla')
      .query({ front: 'DAT_REC' })
      .set('Authorization', 'Bearer ' + token)
      .expect(200);
    expect(flags).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 9 }),
      'DAT_REC',
      'jrq',
      true,
      undefined,
    );
    flags.mockClear();
    await request(server)
      .get('/jrq/plantilla')
      .query({ front: 'AUTH' })
      .set('Authorization', 'Bearer ' + token)
      .expect(403);
    expect(flags).not.toHaveBeenCalled();
  });
  it('vincula el archivo autorizado con la vista previa y guarda auditoria', async () => {
    const server = app.getHttpServer();
    const bytes = await workbook(async (s) =>
      s.name === 'JRQ_DEPA' ? [{ DEPA: 99, DDEPA: 'Test' }] : [],
    );
    const post = (path: string) =>
      request(server)
        .post('/jrq/jrq_depa/' + path)
        .set('Authorization', 'Bearer ' + token)
        .query({ front: 'DAT_JAA_CAT' });
    flags.mockResolvedValue({ canRead: true });
    await request(server)
      .post('/jrq/jrq_depa/preview')
      .set('Authorization', 'Bearer ' + token)
      .attach('file', bytes, 'jrq.xlsx')
      .expect(403);
    const preview = await post('preview')
      .attach('file', bytes, 'jrq.xlsx')
      .expect(201);
    const apply = (hash: string) =>
      post('aplicar').field('token', hash).attach('file', bytes, 'jrq.xlsx');
    await apply(preview.body.token).expect(403);
    flags.mockResolvedValue({ canRead: true, canCreate: true });
    await apply('invalid').expect(409);
    expect(manager.insert).not.toHaveBeenCalled();
    await apply(preview.body.token).expect(201);
    expect(manager.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        IDUSUARIO: 9,
        ENTIDAD: 'JRQ_DEPA',
        ACTION: 'JRQ_IMPORT',
      }),
    );
  });
});
