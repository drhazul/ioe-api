import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { DatArtAccess } from './datart-access';
import { DatArtController } from './datart.controller';
import { DatArtService } from './datart.service';

describe('HTTP catálogo de artículos y consumidores', () => {
  let app: INestApplication;
  let authorized: string;
  const service = {
    findOne: jest.fn().mockResolvedValue({ ART: 'A' }),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    massiveUpload: jest.fn(),
  };
  const permissions = {
    getEffectiveCrudPermissions: jest.fn(
      async (_user: unknown, front: string) => ({
        canRead: front === authorized,
        canCreate: front === authorized,
        canUpdate: front === authorized,
        canDelete: front === authorized,
      }),
    ),
    getUserBranchScope: jest
      .fn()
      .mockResolvedValue({ accesoTotal: false, sucursales: ['DF01'] }),
  };
  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [DatArtController],
      providers: [
        DatArtAccess,
        { provide: AccessService, useValue: permissions },
        { provide: DatArtService, useValue: service },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(ctx: ExecutionContext) {
          ctx.switchToHttp().getRequest().user = {
            sub: 1,
            roleId: 1,
            suc: 'DF01',
          };
          return true;
        },
      })
      .compile();
    app = mod.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  it.each(['PV_CAJAS', 'DAT_JAA_TRAS', 'DAT_JAO_ORD'])(
    'CRUD contextual de %s respeta sus permisos y asignaciones',
    async (front) => {
      authorized = front;
      jest.clearAllMocks();
      const http = request(app.getHttpServer());
      await http.get('/datart/consulta/' + front + '/DF01/A/1').expect(200);
      await http.get('/datart/consulta/' + front + '/DF02/A/1').expect(403);
      await http
        .post('/datart')
        .query({ front })
        .send({ SUC: 'DF01' })
        .expect(201);
      await http
        .patch('/datart/DF01/A/1')
        .query({ front })
        .send({})
        .expect(200);
      await http.delete('/datart/DF01/A/1').query({ front }).expect(200);
      await http.post('/datart/massive-upload').query({ front }).expect(201);
      expect(service.findOne).toHaveBeenCalledTimes(1);
      for (const fn of [
        service.create,
        service.update,
        service.remove,
        service.massiveUpload,
      ])
        expect(fn).toHaveBeenCalledTimes(1);
    },
  );
  it('conserva edición autorizada en catálogo y limita sucursales', async () => {
    authorized = 'DAT_JAA_CAT';
    jest.clearAllMocks();
    const http = request(app.getHttpServer());
    await http.patch('/datart/DF01/A/1').send({}).expect(200);
    await http.patch('/datart/DF02/A/1').send({}).expect(403);
    expect(service.update).toHaveBeenCalledTimes(1);
  });
});
