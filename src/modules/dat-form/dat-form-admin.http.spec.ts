import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { DatFormAdminGuard } from './dat-form-admin.guard';
import { DatFormController } from './dat-form.controller';
import { DatFormService } from './dat-form.service';

describe('rutas administrativas de formas de pago', () => {
  let app: INestApplication;
  const user = { sub: 7, roleId: 2 };
  const access = {
    getEffectiveCrudAuthorization: jest.fn(),
  };
  const service = {
    findAll: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue({ idform: 42 }),
    create: jest.fn().mockResolvedValue({ idform: 42 }), update: jest.fn().mockResolvedValue({ idform: 42 }),
    updateEstado: jest.fn().mockResolvedValue({ idform: 42 }), remove: jest.fn().mockResolvedValue({ deleted: true }),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DatFormController],
      providers: [DatFormAdminGuard, { provide: AccessService, useValue: access }, { provide: DatFormService, useValue: service }],
    }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (context: any) => {
      context.switchToHttp().getRequest().user = user; return true;
    } }).compile();
    app = module.createNestApplication(); await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['get', '/dat-form', 'canRead', 'findAll', 200],
    ['get', '/dat-form/admin', 'canRead', 'findAll', 200],
    ['get', '/dat-form/admin/42', 'canRead', 'findOne', 200],
    ['get', '/dat-form/42', 'canRead', 'findOne', 200],
    ['post', '/dat-form/admin', 'canCreate', 'create', 201],
    ['patch', '/dat-form/admin/42', 'canUpdate', 'update', 200],
    ['patch', '/dat-form/admin/42/estado', 'canUpdate', 'updateEstado', 200],
    ['delete', '/dat-form/admin/42', 'canDelete', 'remove', 200],
    ['post', '/dat-form', 'canCreate', 'create', 201],
    ['patch', '/dat-form/42', 'canUpdate', 'update', 200],
    ['patch', '/dat-form/42/estado', 'canUpdate', 'updateEstado', 200],
    ['delete', '/dat-form/42', 'canDelete', 'remove', 200],
  ] as const)('%s %s exige %s antes del servicio', async (method, url, flag, handler, success) => {
    const denied = { canRead: false, canCreate: false, canUpdate: false, canDelete: false };
    access.getEffectiveCrudAuthorization
      .mockResolvedValueOnce({ accesoTotal: true, permissions: denied })
      .mockResolvedValueOnce({ accesoTotal: true, permissions: { ...denied, [flag]: true } });
    await request(app.getHttpServer())[method](url).send({ estado: true }).expect(403);
    expect(service[handler]).not.toHaveBeenCalled();
    await request(app.getHttpServer())[method](url).send({ estado: true }).expect(success);
    expect(service[handler]).toHaveBeenCalledTimes(1);
    expect(access.getEffectiveCrudAuthorization).toHaveBeenCalledWith(user, 'ADMIN_DAT_FORM', 'dat-form');
  });
});
