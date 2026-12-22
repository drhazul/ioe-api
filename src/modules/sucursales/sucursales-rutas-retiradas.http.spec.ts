import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { SucursalesController } from './sucursales.controller';
import { SucursalesService } from './sucursales.service';
import { SucursalesLoggingInterceptor } from './sucursales-logging.interceptor';

describe('Rutas desconectadas de dispositivos y personal', () => {
  let app: INestApplication;
  let allowed = false;
  const service = { findAll: jest.fn(() => []), create: jest.fn(() => ({})),
    update: jest.fn(() => ({})), remove: jest.fn(() => ({})) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [NotificacionesModule],
      controllers: [SucursalesController],
      providers: [
        { provide: SucursalesService, useValue: service },
        { provide: AccessService, useValue: {
          getEffectiveCrudAuthorization: jest.fn(async () => ({
            accesoTotal: allowed,
            permissions: {
              canRead: allowed,
              canCreate: allowed,
              canUpdate: allowed,
              canDelete: allowed,
            },
          })),
        } },
      ],
    }).overrideProvider(NotificacionesService).useValue({})
      .overrideGuard(JwtAuthGuard).useValue({canActivate: () => true})
      .overrideInterceptor(SucursalesLoggingInterceptor).useValue({intercept: (_: unknown, next: any) => next.handle()})
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());

  it.each([
    '/sucursales/import-usb', '/sucursales/sync', '/sucursales/adms/push',
    '/sucursales/kiosco/visita', '/sucursales/comandos/cleanup', '/sucursales/comandos/accion',
  ])('POST %s no se registra', async path => {
    await request(app.getHttpServer()).post(path).send({}).expect(404);
  });
  it.each([
    '/sucursales/DF01/token', '/sucursales/DF01/config', '/sucursales/DF01/geofence',
    '/sucursales/DF01/comandos', '/notificaciones',
  ])('GET %s no se registra', async path => {
    await request(app.getHttpServer()).get(path).expect(404);
  });
  it('PATCH de notificaciones no se registra', async () => {
    await request(app.getHttpServer()).patch('/notificaciones/1/leida').expect(404);
  });
  it('POST del cron legacy de notificaciones no se registra', async () => {
    await request(app.getHttpServer()).post('/notificaciones/cron/run').send({}).expect(404);
  });
  it.each([false,true])('conserva las cinco rutas CRUD, permiso %s', async granted => {
    allowed = granted;
    const http = request(app.getHttpServer());
    const result = granted ? 200 : 403;
    await http.get('/sucursales').expect(result);
    await http.get('/sucursales/administracion/lista').expect(result);
    await http.post('/sucursales').send({}).expect(granted ? 201 : 403);
    await http.patch('/sucursales/1').send({}).expect(result);
    await http.delete('/sucursales/1').expect(result);
  });

  it('deniega las rutas administrativas cuando solo existen banderas CRUD sin ACCESO_TOTAL', async () => {
    const accessService = app.get(AccessService) as unknown as {
      getEffectiveCrudAuthorization: jest.Mock;
    };
    accessService.getEffectiveCrudAuthorization.mockResolvedValue({
      accesoTotal: false,
      permissions: {
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: true,
      },
    });
    const http = request(app.getHttpServer());
    await http.get('/sucursales').expect(403);
    await http.get('/sucursales/administracion/lista').expect(403);
    await http.post('/sucursales').send({}).expect(403);
    await http.patch('/sucursales/1').send({}).expect(403);
    await http.delete('/sucursales/1').expect(403);
  });
});
