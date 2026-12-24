import { ExecutionContext, INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { DatArtAccess } from './datart-access';
import { DatArtController } from './datart.controller';
import { DatArtService } from './datart.service';

describe('Artículos HTTP: CRUD y sucursal', () => {
  let app: INestApplication;
  const user = { sub: 5003, username: '5001', roleId: 12008, suc: 'DF01' };
  const access = { getEffectiveCrudPermissions: jest.fn(), getUserBranchScope: jest.fn() };
  const service = {
    findAll: jest.fn().mockResolvedValue([]),
    findQuickUpc: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue({ SUC: 'DF04', ART: 'A', UPC: '1' }),
    update: jest.fn().mockResolvedValue({ ok: true }),
    create: jest.fn(),
    remove: jest.fn(),
    massiveUpload: jest.fn(),
    massivePreview: jest.fn().mockResolvedValue({ total: 1, rows: [] }),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [DatArtController], providers: [DatArtAccess, { provide: AccessService, useValue: access }, { provide: DatArtService, useValue: service }] })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate(ctx: ExecutionContext) {
        const req = ctx.switchToHttp().getRequest();
        if (req.headers.authorization !== 'Bearer simulated') throw new UnauthorizedException();
        req.user = user;
        return true;
      } }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    jest.clearAllMocks();
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canUpdate: true, canCreate: false, canDelete: false });
    access.getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: ['DF01', 'DF04'] });
  });

  it('captura UPC exige permiso PV_CAJAS y sucursal autorizada', async () => {
    const http = request(app.getHttpServer());
    await http.get('/datart/consulta/PV_CAJAS/captura-upc?suc=DF01&upc=0015100090').expect(401);
    await http.get('/datart/consulta/PV_CAJAS/captura-upc?suc=DF01&upc=0015100090&prefijo12=false')
      .set('Authorization', 'Bearer simulated').expect(200);
    expect(service.findQuickUpc).toHaveBeenCalledWith('DF01', '0015100090');
    await http.get('/datart/consulta/PV_CAJAS/captura-upc?suc=DF24&upc=0015100090')
      .set('Authorization', 'Bearer simulated').expect(403);
    expect(service.findQuickUpc).toHaveBeenCalledTimes(1);
  });

  it('requiere autenticación y valida operación y sucursal antes de escribir', async () => {
    const http = request(app.getHttpServer());
    await http.patch('/datart/DF01/A/1').send({ DES: 'demo' }).expect(401);
    await http.patch('/datart/DF04/A/1').set('Authorization', 'Bearer simulated').send({ DES: 'demo' }).expect(200);
    await http.patch('/datart/DF24/A/1').set('Authorization', 'Bearer simulated').send({ DES: 'demo' }).expect(403);
    await http.post('/datart').set('Authorization', 'Bearer simulated').send({ SUC: 'DF01', ART: 'A', UPC: '1' }).expect(403);
    await http.delete('/datart/DF01/A/1').set('Authorization', 'Bearer simulated').expect(403);
    expect(service.update).toHaveBeenCalledTimes(1);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('previsualización HTTP requiere JWT, lectura y actualización', async () => {
    const http = request(app.getHttpServer());
    await http.post('/datart/massive-preview').expect(401);
    await http.post('/datart/massive-preview').set('Authorization', 'Bearer simulated')
      .attach('file', Buffer.from('fixture'), 'synthetic.xlsx').expect(201);
    expect(service.massivePreview).toHaveBeenCalledWith(expect.objectContaining({ originalname: 'synthetic.xlsx' }), ['DF01', 'DF04'], ['DF01', 'DF04']);
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canUpdate: false });
    await http.post('/datart/massive-preview').set('Authorization', 'Bearer simulated').expect(403);
    expect(service.massivePreview).toHaveBeenCalledTimes(1);
  });

  it('revocar lectura no bloquea actualización autorizada por U y sucursal', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false, canUpdate: true });
    await request(app.getHttpServer()).patch('/datart/DF04/A/1').set('Authorization', 'Bearer simulated').send({}).expect(200);
    expect(service.update).toHaveBeenCalledTimes(1);
    await request(app.getHttpServer()).patch('/datart/DF24/A/1').set('Authorization', 'Bearer simulated').send({}).expect(403);
    expect(service.update).toHaveBeenCalledTimes(1);
  });

  it('protege GET legados con permiso R y alcance UMS, usando catálogo como Front predeterminado', async () => {
    const http = request(app.getHttpServer());
    await http.get('/datart').expect(401);
    await http.get('/datart?suc=DF24').set('Authorization', 'Bearer simulated').expect(200);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_JAA_CAT', 'datart', true);
    expect(access.getUserBranchScope).toHaveBeenCalledWith(user, 'DAT_JAA_CAT');
    expect(service.findAll).toHaveBeenCalledWith(expect.objectContaining({ suc: 'DF24' }), ['DF01', 'DF04']);

    await http.get('/datart?front=DAT_JAA_MB51&suc=DF01').set('Authorization', 'Bearer simulated').expect(200);
    expect(access.getEffectiveCrudPermissions).toHaveBeenLastCalledWith(user, 'DAT_JAA_MB51', 'datart', true);
    expect(service.findAll).toHaveBeenLastCalledWith(expect.objectContaining({ suc: 'DF01' }), ['DF01', 'DF04']);
  });

  it('protege el GET legado de artículo individual por Front, R y sucursal', async () => {
    const http = request(app.getHttpServer());
    await http.get('/datart/DF04/A/1?front=DAT_JAA_MB51').set('Authorization', 'Bearer simulated').expect(200);
    await http.get('/datart/DF24/A/1?front=DAT_JAA_MB51').set('Authorization', 'Bearer simulated').expect(403);
    expect(service.findOne).toHaveBeenCalledTimes(1);

    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false, canUpdate: true });
    await http.get('/datart/DF01/A/1').set('Authorization', 'Bearer simulated').expect(403);
    await http.get('/datart/DF01/A/1?front=NO_EXISTE').set('Authorization', 'Bearer simulated').expect(403);
    expect(service.findOne).toHaveBeenCalledTimes(1);
  });
});
