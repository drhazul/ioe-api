import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../access/access.service';
import { JrqDepaController } from '../jrqdepa/jrqdepa.controller';
import { JrqDepaService } from '../jrqdepa/jrqdepa.service';
import { JrqSubdController } from '../jrqsubd/jrqsubd.controller';
import { JrqSubdService } from '../jrqsubd/jrqsubd.service';
import { JrqClasController } from '../jrqclas/jrqclas.controller';
import { JrqClasService } from '../jrqclas/jrqclas.service';
import { JrqSclaController } from '../jrqscla/jrqscla.controller';
import { JrqSclaService } from '../jrqscla/jrqscla.service';
import { JrqScla2Controller } from '../jrqscla2/jrqscla2.controller';
import { JrqScla2Service } from '../jrqscla2/jrqscla2.service';
import { JrqGuiaController } from '../jrqguia/jrqguia.controller';
import { JrqGuiaService } from '../jrqguia/jrqguia.service';
const endpoints = [
  ['/jrqdepa', JrqDepaController, JrqDepaService],
  ['/jrqsubd', JrqSubdController, JrqSubdService],
  ['/jrqclas', JrqClasController, JrqClasService],
  ['/jrqscla', JrqSclaController, JrqSclaService],
  ['/jrqscla2', JrqScla2Controller, JrqScla2Service],
  ['/jrqguia', JrqGuiaController, JrqGuiaService],
] as const;
describe('Compatibilidad de los seis catálogos JRQ', () => {
  let app: INestApplication;
  const secret = 'legacy-jrq-test-only';
  const token = jwt.sign(
    { sub: 9, username: 'TEST', roleId: 2, sid: 'test' },
    secret,
  );
  const flags = jest.fn();
  const repo = {
    findAll: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue({}),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: endpoints.map(([, type]) => type),
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        {
          provide: UsersService,
          useValue: {
            findAuthById: async () => ({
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
        {
          provide: AccessService,
          useValue: { getEffectiveCrudPermissions: flags, getUserBranchScope: jest.fn() },
        },
        { provide: DataSource, useValue: { query: jest.fn() } },
        ...endpoints.map(([, , provide]) => ({ provide, useValue: repo })),
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });
  it.each(endpoints.map(([path]) => path))(
    '%s exige R para lectura y bandera independiente para escritura',
    async (path) => {
      jest.clearAllMocks();
      const http = request(app.getHttpServer());
      for (const method of ['get', 'head'] as const) {
        for (const url of [path, path + '/1']) {
          await http[method](url).expect(401);
          flags.mockResolvedValueOnce({ canRead: true });
          await http[method](url)
            .set('Authorization', 'Bearer ' + token)
            .expect(200);
          expect(flags).toHaveBeenLastCalledWith(
            expect.objectContaining({ sub: 9 }),
            'DAT_JAA_CAT',
            'jrq',
            true,
            undefined,
          );
          flags.mockResolvedValueOnce({ canRead: false });
          await http[method](url)
            .set('Authorization', 'Bearer ' + token)
            .expect(403);
        }
      }
      for (const [method, flag, fn, status] of [
        ['post', 'canCreate', 'create', 201],
        ['patch', 'canUpdate', 'update', 200],
        ['delete', 'canDelete', 'remove', 200],
      ] as const) {
        const url = method === 'post' ? path : path + '/1';
        flags.mockResolvedValueOnce({ canRead: true });
        await http[method](url)
          .set('Authorization', 'Bearer ' + token)
          .send({})
          .expect(403);
        expect(repo[fn]).not.toHaveBeenCalled();
        flags.mockResolvedValueOnce({ [flag]: true });
        await http[method](url)
          .set('Authorization', 'Bearer ' + token)
          .send({})
          .expect(status);
        expect(repo[fn]).toHaveBeenCalledTimes(1);
        flags.mockResolvedValueOnce({ canRead: true, [flag]: true });
        await http[method](url)
          .set('Authorization', 'Bearer ' + token)
          .send({})
          .expect(status);
        expect(flags).toHaveBeenLastCalledWith(
          expect.objectContaining({ sub: 9 }),
          'DAT_JAA_CAT',
          'jrq',
          true,
          undefined,
        );
        expect(repo[fn]).toHaveBeenCalledTimes(2);
      }
    },
  );
});
