import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { TransferenciasController } from './transferencias.controller';
import { TransferenciasAccessGuard } from './transferencias-access.guard';
import { TransferenciasService } from './transferencias.service';

describe('Transferencias HTTP', () => {
  let app: INestApplication;
  const user = { sub: 10, username: 'test', roleId: 2 };
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const service = {
    catalogSucursales: jest.fn().mockResolvedValue(['DF04']),
    removeDetalle: jest.fn().mockResolvedValue({}),
    reportes: jest.fn().mockResolvedValue([]),
    findAll: jest.fn().mockResolvedValue([]),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TransferenciasController],
      providers: [TransferenciasAccessGuard,
        { provide: AccessService, useValue: access },
        { provide: TransferenciasService, useValue: service }],
    }).overrideGuard(JwtAuthGuard).useValue({
      canActivate(ctx: ExecutionContext) {
        ctx.switchToHttp().getRequest().user = user;
        return true;
      },
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());

  it('solo reportes no abre documentos ni el catalogo operativo', async () => {
    access.getEffectiveCrudPermissions.mockImplementation(async (_, code) => ({ canRead: code === 'DAT_REP_TRAN' }));
    const api = request(app.getHttpServer());
    await api.get('/transferencias/reportes').expect(200);
    await api.get('/transferencias/catalogos/sucursales?reportes=1').expect(200, ['DF04']);
    expect(service.catalogSucursales).toHaveBeenCalledWith(user, true);
    await api.get('/transferencias/catalogos/sucursales').expect(403);
    await api.get('/transferencias?reportes=1').expect(403);
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('el borrado logico exige D ademas de lectura', async () => {
    const api = request(app.getHttpServer());
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canUpdate: true });
    await api.delete('/transferencias/D1/detalle/4').expect(403);
    expect(service.removeDetalle).not.toHaveBeenCalled();
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canDelete: true });
    await api.delete('/transferencias/D1/detalle/4').expect(200);
    expect(service.removeDetalle).toHaveBeenCalledWith('D1', '4', user);
  });
});
