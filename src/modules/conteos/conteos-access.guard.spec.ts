import { ForbiddenException } from '@nestjs/common';
import { ConteosAccessGuard } from './conteos-access.guard';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from '../access/access.service';
import { ConteosController } from './conteos.controller';
import { ConteosService } from './conteos.service';

it('respeta las rutas montadas por Nest y exige lectura adicional para sincronizar', async () => {
  const service = { listConteos: jest.fn(() => []), summaryConteo: jest.fn(() => ({})),
    syncCapturasFromDetalle: jest.fn(() => ({})) };
  let readCapturas = false;
  const access = {
    getEffectiveCrudPermissions: async (_user: unknown, front: string) =>
      front === 'DAT_JAA_ALM' ? { canRead: true, canUpdate: true } : { canRead: readCapturas },
  };
  const module = await Test.createTestingModule({
    controllers: [ConteosController],
    providers: [ConteosAccessGuard, { provide: AccessService, useValue: access },
      { provide: ConteosService, useValue: service }],
  }).overrideGuard(JwtAuthGuard).useValue({ canActivate: () => true }).compile();
  const app = module.createNestApplication();
  await app.init();
  try {
    const http = request(app.getHttpServer());
    await http.get('/conteos').expect(200);
    await http.get('/conteos/C1/summary').expect(200);
    await http.post('/conteos/C1/sync-capturas').expect(403);
    expect(service.syncCapturasFromDetalle).not.toHaveBeenCalled();
    readCapturas = true;
    await http.post('/conteos/C1/sync-capturas').expect(201);
  } finally {
    await app.close();
  }
});

function context(method: string, path: string) {
  const request = { method, path, route: { path }, params: { cont: 'DF01-C1' }, user: { sub: 10, roleId: 2 } };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as any;
}

describe('ConteosAccessGuard', () => {
  const build = (permissions: Record<string, boolean>) => {
    const access = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue(permissions) };
    return { guard: new ConteosAccessGuard(access as never), access };
  };

  it.each([
    ['GET', '/', { canRead: true }, true],
    ['GET', '/:cont/det', { canRead: true }, true],
    ['GET', '/:cont/summary', { canRead: true }, true],
    ['POST', '/:cont/upload-items', { canCreate: true }, true],
    ['POST', '/:cont/process', { canUpdate: true }, true],
    ['POST', '/:cont/apply-adjustment', { canUpdate: true }, true],
    ['POST', '/:cont/sync-capturas', { canRead: true, canUpdate: true }, true],
  ])('mapea %s %s a bandera CRUD', async (method, path, permission, allowed) => {
    const { guard, access } = build(permission);
    await expect(guard.canActivate(context(method, path))).resolves.toBe(allowed);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 10, roleId: 2 }, 'DAT_JAA_ALM', 'conteos', true,
    );
    if (path.endsWith('/sync-capturas')) {
      expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
        { sub: 10, roleId: 2 }, 'DAT_CONT_CAPTURA', 'capturas', true,
      );
    }
  });

  it('deniega bandera apagada y métodos sin mapeo', async () => {
    const { guard } = build({ canRead: false, canCreate: false, canUpdate: false, canDelete: false });
    await expect(guard.canActivate(context('GET', '/'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(context('POST', '/:cont/upload-items'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(context('DELETE', '/:cont'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('deniega rutas no declaradas aunque el usuario tenga banderas CRUD activas', async () => {
    const { guard } = build({ canRead: true, canCreate: true, canUpdate: true, canDelete: true });
    await expect(guard.canActivate(context('GET', '/:cont/export'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(guard.canActivate(context('POST', '/:cont/export'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
