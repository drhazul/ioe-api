import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { SessionTimeoutService } from '../auth/session-timeout.service';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../access/access.service';
import { PagosServiciosController, PsCrudGuard } from './pagos-servicios.controller';
import { PagosServiciosService } from './pagos-servicios.service';

describe('DELETE forma de pago PS por HTTP', () => {
  let app: INestApplication;
  const secret = 'test-only-ps-delete';
  const token = jwt.sign({ sub: 9, username: 'TEST', roleId: 8, sid: 'test' }, secret);
  const permissions = jest.fn();
  const deleteFormaPago = jest.fn().mockResolvedValue({ ok: true });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [PagosServiciosController],
      providers: [
        JwtStrategy, PsCrudGuard,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
        { provide: UsersService, useValue: { findAuthById: jest.fn().mockResolvedValue({ IDUSUARIO: 9, ESTATUS: 'ACTIVO' }) } },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: SessionTimeoutService, useValue: { assertActiveSession: jest.fn() } },
        { provide: AccessService, useValue: { getEffectiveCrudPermissions: permissions } },
        { provide: PagosServiciosService, useValue: { deleteFormaPago } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => { if (app) await app.close(); });

  it('requiere D además de R antes de llamar al servicio', async () => {
    const url = '/ps/folios/PS-TEST/formas-pago/1';
    await request(app.getHttpServer()).delete(url).expect(401);
    permissions.mockResolvedValue({ canRead: true, canDelete: false });
    await request(app.getHttpServer()).delete(url).auth(token, { type: 'bearer' }).expect(403);
    expect(deleteFormaPago).not.toHaveBeenCalled();
    permissions.mockResolvedValue({ canRead: true, canDelete: true });
    await request(app.getHttpServer()).delete(url).auth(token, { type: 'bearer' }).expect(200, { ok: true });
    expect(deleteFormaPago).toHaveBeenCalledTimes(1);
    expect(deleteFormaPago).toHaveBeenCalledWith('PS-TEST', '1', expect.objectContaining({ sub: 9 }), expect.anything());
    expect(permissions).toHaveBeenCalledWith(expect.objectContaining({ sub: 9 }), 'PV_CAJAS', 'pagos-servicios', true);
  });
});
