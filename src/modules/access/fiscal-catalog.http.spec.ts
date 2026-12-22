import { Test } from '@nestjs/testing';
import { INestApplication, UnauthorizedException } from '@nestjs/common';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccessService } from './access.service';
import { FiscalCatalogGuard } from './fiscal-catalog.guard';
import { DatCatRegController } from '../datcatreg/datcatreg.controller';
import { DatCatRegService } from '../datcatreg/datcatreg.service';
import { DatCatUsoController } from '../datcatuso/datcatuso.controller';
import { DatCatUsoService } from '../datcatuso/datcatuso.service';

describe('catálogos fiscales HTTP', () => {
  it('conserva lectura contextual por Front y limita lecturas legacy a ACCESO_TOTAL', async () => {
    let allowRead = false;
    let total = false;
    let roleId = 0;
    const access = {
      getEffectiveCrudAuthorization: jest.fn(async (_user, front) => ({
        accesoTotal: total,
        permissions: { canRead: allowRead, canCreate: false, canUpdate: false, canDelete: false },
      })),
    };
    const rows = [{ codigo: 'dato-fiscal' }];
    const svc = { findAll: jest.fn(async () => rows), findOne: jest.fn(async () => rows[0]) };
    const mod = await Test.createTestingModule({
      controllers: [DatCatRegController, DatCatUsoController],
      providers: [
        FiscalCatalogGuard,
        { provide: AccessService, useValue: access },
        { provide: DatCatRegService, useValue: svc },
        { provide: DatCatUsoService, useValue: svc },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx) => {
          const req = ctx.switchToHttp().getRequest();
          if (!req.headers.authorization) throw new UnauthorizedException();
          req.user = { sub: 2, roleId };
          return true;
        },
      })
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    try {
      const server = app.getHttpServer();
      for (const backend of ['datcatreg', 'datcatuso']) {
        const path = `/${backend}/consulta/FACTURA`;
        await request(server).get(path).expect(401);
        await request(server).get(`/${backend}/consulta/AJENO`).set('Authorization', 'Bearer prueba').expect(403);
        allowRead = false;
        await request(server).get(path).set('Authorization', 'Bearer prueba').expect(403);
        allowRead = true;
        total = false;
        await request(server).get(path).set('Authorization', 'Bearer prueba').expect(200, rows);
        expect(access.getEffectiveCrudAuthorization).toHaveBeenLastCalledWith(
          expect.anything(), 'FACTURA', backend,
        );

        // Admin identity alone does not open legacy unscoped reads.
        roleId = 0;
        await request(server).get(`/${backend}`).set('Authorization', 'Bearer prueba').expect(403);
        await request(server).get(`/${backend}/1`).set('Authorization', 'Bearer prueba').expect(403);
        total = true;
        allowRead = false;
        await request(server).get(`/${backend}`).set('Authorization', 'Bearer prueba').expect(200, rows);
        await request(server).get(`/${backend}/1`).set('Authorization', 'Bearer prueba').expect(200, rows[0]);
      }
    } finally {
      await app.close();
    }
  });

  it('conserva reglas de identidad admin y bandera CRUD en escrituras', async () => {
    let allowWrite = false;
    let total = false;
    let roleId = 3;
    const access = {
      getEffectiveCrudAuthorization: jest.fn(async () => ({
        accesoTotal: total,
        permissions: { canRead: true, canCreate: allowWrite, canUpdate: allowWrite, canDelete: allowWrite },
      })),
    };
    const svc = {
      findAll: jest.fn(async () => []),
      create: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
      remove: jest.fn(async () => ({})),
    };
    const previousAdminRoleIds = process.env.ADMIN_ROLE_IDS;
    process.env.ADMIN_ROLE_IDS = '0';
    let app: INestApplication | undefined;
    try {
      const mod = await Test.createTestingModule({
        controllers: [DatCatRegController, DatCatUsoController],
        providers: [
          FiscalCatalogGuard,
          { provide: AccessService, useValue: access },
          { provide: DatCatRegService, useValue: svc },
          { provide: DatCatUsoService, useValue: svc },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({ canActivate: (ctx) => { ctx.switchToHttp().getRequest().user = { sub: 2, roleId }; return true; } })
        .compile();
      app = mod.createNestApplication();
      app.setGlobalPrefix('api/v1');
      await app.init();
      for (const backend of ['datcatreg', 'datcatuso']) {
        for (const [method, suffix, status] of [['post', '', 201], ['patch', '/1', 200], ['delete', '/1', 200]] as const) {
          roleId = 3;
          allowWrite = true;
          access.getEffectiveCrudAuthorization.mockClear();
          await request(app.getHttpServer())[method]('/api/v1/' + backend + suffix).send({}).expect(403);
          expect(access.getEffectiveCrudAuthorization).not.toHaveBeenCalled();
          roleId = 0;
          allowWrite = true;
          total = false;
          await request(app.getHttpServer())[method]('/api/v1/' + backend + suffix).send({}).expect(403);
          expect(access.getEffectiveCrudAuthorization).toHaveBeenLastCalledWith(
            expect.anything(), 'ADMIN_CATALOGOS_FISCALES', backend,
          );
          roleId = 0;
          total = true;
          allowWrite = false;
          await request(app.getHttpServer())[method]('/api/v1/' + backend + suffix).send({}).expect(403);
          total = true;
          allowWrite = true;
          await request(app.getHttpServer())[method]('/api/v1/' + backend + suffix).send({}).expect(status);
          expect(access.getEffectiveCrudAuthorization).toHaveBeenLastCalledWith(
            expect.anything(), 'ADMIN_CATALOGOS_FISCALES', backend,
          );
        }
      }
    } finally {
      if (app) await app.close();
      if (previousAdminRoleIds === undefined) delete process.env.ADMIN_ROLE_IDS;
      else process.env.ADMIN_ROLE_IDS = previousAdminRoleIds;
    }
  });
});
