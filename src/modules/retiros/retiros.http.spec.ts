import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { DatRetCtrSvrController } from '../datretctrsvr/datretctrsvr.controller';
import { DatRetCtrSvrService } from '../datretctrsvr/datretctrsvr.service';
import { DatRetDetSvrController } from '../datretdetsvr/datretdetsvr.controller';
import { DatRetDetSvrService } from '../datretdetsvr/datretdetsvr.service';
import { DatRetDetEfecSvrController } from '../datretdetefecsvr/datretdetefecsvr.controller';
import { DatRetDetEfecSvrService } from '../datretdetefecsvr/datretdetefecsvr.service';
import { RetirosController } from './retiros.controller';
import { RetirosService } from './retiros.service';

describe('Acceso HTTP a retiros con sesión y persistencia simuladas', () => {
  let app: INestApplication;
  let total = false;
  let canDelete = false;
  const ok = () => ({ ok: true });
  const service = {
    findAll: ok, findOne: ok, create: ok, update: ok, remove: ok,
    deleteDetalle: jest.fn(ok),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [RetirosController, DatRetCtrSvrController, DatRetDetSvrController, DatRetDetEfecSvrController],
      providers: [
        ...[RetirosService, DatRetCtrSvrService, DatRetDetSvrService, DatRetDetEfecSvrService]
          .map(provide => ({ provide, useValue: service })),
        { provide: AccessService, useValue: {
          hasExplicitFrontTotal: async () => total,
          getEffectiveCrudPermissions: async () => ({ canRead: true, canUpdate: true, canDelete }),
          getUserBranchScope: async () => ({ accesoTotal: total, sucursales: ['DF01'] }),
        } },
      ],
    }).overrideGuard(JwtAuthGuard).useValue({
      canActivate(context: ExecutionContext) {
        context.switchToHttp().getRequest().user = { sub: 7, roleId: 1, suc: 'DF01', username: 'opv' };
        return true;
      },
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());

  it.each(['datretctrsvr', 'datretdetsvr', 'datretdetefecsvr'])('%s exige total incluso con D', async code => {
    canDelete = true;
    const http = request(app.getHttpServer());
    for (const granted of [false, true]) {
      total = granted;
      const status = granted ? 200 : 403;
      await http.get('/' + code).expect(status);
      await http.get('/' + code + '/x').expect(status);
      await http.post('/' + code).send({}).expect(granted ? 201 : 403);
      await http.patch('/' + code + '/x').send({}).expect(status);
      await http.delete('/' + code + '/x').expect(status);
    }
  });

  it('U no sustituye D para quitar un detalle propio', async () => {
    total = false;
    canDelete = false;
    const http = request(app.getHttpServer());
    await http.delete('/retiros/detalles/x').expect(403);
    expect(service.deleteDetalle).not.toHaveBeenCalled();
    canDelete = true;
    await http.delete('/retiros/detalles/x').expect(200);
    expect(service.deleteDetalle).toHaveBeenCalledTimes(1);
  });
});
