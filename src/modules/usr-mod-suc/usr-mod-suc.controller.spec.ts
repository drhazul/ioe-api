import { AccessService } from '../access/access.service';
import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ForbiddenException } from '@nestjs/common';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { UsrModSucController } from './usr-mod-suc.controller';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { UsrModSucService } from './usr-mod-suc.service';

describe('autorización de asignaciones por sucursal', () => {
  it.each(['create', 'update', 'remove'] as const)(
    '%s exige guard administrativo',
    (method) => {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        UsrModSucController.prototype[method],
      );
      expect(guards).toContain(AdminOnlyGuard);
    },
  );

  it('rechaza usuario sin permisos administrativos', () => {
    const guard = new AdminOnlyGuard();
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ user: { roleId: 15011, nivel: -1 } }),
      }),
    } as any;
    const oldRoles = process.env.ADMIN_ROLE_IDS;
    const oldRole = process.env.ADMIN_ROLE_ID;
    const oldNiveles = process.env.ADMIN_NIVELES;
    const oldNivel = process.env.ADMIN_NIVEL;
    try {
      process.env.ADMIN_ROLE_IDS = '0';
      delete process.env.ADMIN_ROLE_ID;
      delete process.env.ADMIN_NIVELES;
      delete process.env.ADMIN_NIVEL;
      expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    } finally {
      for (const [key, value] of Object.entries({
        ADMIN_ROLE_IDS: oldRoles,
        ADMIN_ROLE_ID: oldRole,
        ADMIN_NIVELES: oldNiveles,
        ADMIN_NIVEL: oldNivel,
      })) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

describe('HTTP de asignaciones con datos simulados', () => {
  it('deniega escrituras no administrativas y permite a administrador', async () => {
    const service = { findAll: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue({}), create: jest.fn().mockResolvedValue({ ok: true }), update: jest.fn().mockResolvedValue({ ok: true }), remove: jest.fn().mockResolvedValue({ ok: true }) };
    const before = { ...process.env };
    process.env.ADMIN_ROLE_IDS = '0';
    delete process.env.ADMIN_ROLE_ID;
    delete process.env.ADMIN_NIVELES;
    delete process.env.ADMIN_NIVEL;
    const module = await Test.createTestingModule({
      controllers: [UsrModSucController],
      providers: [{ provide: AccessService, useValue: { hasExplicitFrontTotal: async (id: number) => id === 7 } }, { provide: UsrModSucService, useValue: service }],
    }).overrideGuard(JwtAuthGuard).useValue({
      canActivate: (ctx: any) => {
        const req = ctx.switchToHttp().getRequest();
        req.user = { sub: req.headers['x-test-total'] === '1' ? 7 : 8, roleId: req.headers['x-test-admin'] === '1' ? 0 : 15011, nivel: -1 };
        return true;
      },
    }).compile();
    const app = module.createNestApplication();
    try {
      await app.init();
    for (const path of ['/usr-mod-suc', '/usr-mod-suc/PV_CAJAS/opv/DF01']) {
      await request(app.getHttpServer()).get(path).expect(403);
      await request(app.getHttpServer()).get(path).set('x-test-total', '1').expect(200);
    }
      const server = app.getHttpServer();
      for (const method of ['post', 'patch', 'delete'] as const) {
        const url = method === 'post' ? '/usr-mod-suc' : '/usr-mod-suc/MOD/USR/DF01';
        await request(server)[method](url).send({}).expect(403);
        await request(server)[method](url).set('x-test-admin', '1').send({}).expect(method === 'post' ? 201 : 200);
      }
      expect(service.create).toHaveBeenCalledTimes(1);
      expect(service.update).toHaveBeenCalledTimes(1);
      expect(service.remove).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
      for (const key of ['ADMIN_ROLE_IDS', 'ADMIN_ROLE_ID', 'ADMIN_NIVELES', 'ADMIN_NIVEL']) {
        if (before[key] === undefined) delete process.env[key];
        else process.env[key] = before[key];
      }
    }
  });
});
