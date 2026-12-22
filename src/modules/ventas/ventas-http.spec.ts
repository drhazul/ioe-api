import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { MeService } from '../me/me.service';
import { VentasController } from './ventas.controller';
import { VentasAccessGuard } from './ventas-access.guard';
import { VentasService } from './ventas.service';
import { VentasPdfService } from './ventas-pdf.service';
import { VentasExcelService } from './ventas-excel.service';

describe('ventas autorización HTTP', () => {
  let app: INestApplication;
  const me = { getRoleDatmodulos: jest.fn() };
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true }),
  };
  const service = { getResumen: jest.fn().mockResolvedValue({ ok: true }) };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [VentasController],
      providers: [VentasAccessGuard, { provide: MeService, useValue: me },
        { provide: AccessService, useValue: access },
        { provide: VentasService, useValue: service },
        { provide: VentasPdfService, useValue: {} }, { provide: VentasExcelService, useValue: {} }],
    }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: any) => {
      ctx.switchToHttp().getRequest().user = { sub: 8, roleId: 13008, username: 'empleado' };
      return true;
    } }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  it('rechaza URL directa sin módulo y permite acceso asignado', async () => {
    me.getRoleDatmodulos.mockResolvedValueOnce({ accesoTotal: false, modulos: [] });
    await request(app.getHttpServer()).get('/ventas/resumen').expect(403);
    expect(service.getResumen).not.toHaveBeenCalled();
    me.getRoleDatmodulos.mockResolvedValueOnce({ accesoTotal: false, modulos: [{ codigo: 'MOD_VENTAS', activo: true }] });
    await request(app.getHttpServer()).get('/ventas/resumen').expect(200);
    expect(service.getResumen).toHaveBeenCalledTimes(1);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 8, roleId: 13008, username: 'empleado' },
      'MOD_VENTAS',
      'MOD_VENTAS',
      true,
    );
  });
});
