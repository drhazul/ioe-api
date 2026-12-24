import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { JwtStrategy } from './jwt.strategy';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { SessionTimeoutService } from './session-timeout.service';

describe('JwtStrategy', () => {
  const config = {
    getOrThrow: jest.fn().mockReturnValue('test-secret'),
  } as unknown as ConfigService;

  const usersService = {
    findAuthById: jest.fn(),
  } as unknown as UsersService;
  const auditService = {
    log: jest.fn(),
  } as unknown as AuditService;
  const sessionTimeout = {
    assertActiveSession: jest.fn().mockResolvedValue({}),
  } as unknown as SessionTimeoutService;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rechaza JWT cuando usuario ya esta inactivo', async () => {
    (usersService.findAuthById as jest.Mock).mockResolvedValue({
      IDUSUARIO: 5074,
      ESTATUS: 'INACTIVO',
      USERNAME: '5074',
      SUC: 'DF01',
    });

    const strategy = new JwtStrategy(
      config,
      usersService,
      auditService,
      sessionTimeout,
    );

    await expect(
      strategy.validate(
        {
          headers: {
            'x-forwarded-for': '127.0.0.1',
            'user-agent': 'jest',
          },
          originalUrl: '/users',
        } as unknown as Request,
        {
          idUsuario: 5074,
          sub: 5074,
          username: '5074',
          roleId: 2,
          nivel: 1,
          suc: 'DF01',
          mustChangePassword: false,
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        IDUSUARIO: 5074,
        ACTION: 'JWT_DENIED_INACTIVO',
        MODULO: 'auth',
        ENTIDAD: 'USUARIO',
        ENTIDAD_ID: '5074',
        SUC: 'DF01',
        IP: '127.0.0.1',
      }),
    );
  });
  it('exige cambio de contraseña antes de acceder a otras rutas', async () => {
    (usersService.findAuthById as jest.Mock).mockResolvedValue({
      IDUSUARIO: 12,
      ESTATUS: 'ACTIVO',
      FORZAR_CAMBIO_PASS: true,
    });
    const strategy = new JwtStrategy(
      config,
      usersService,
      auditService,
      sessionTimeout,
    );
    const payload = { sub: 12, sid: 'session-12' } as never;
    await expect(
      strategy.validate(
        {
          method: 'GET',
          headers: {},
          originalUrl: '/users',
        } as unknown as Request,
        payload,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      strategy.validate(
        {
          method: 'POST',
          headers: {},
          originalUrl: '/auth/change-password',
        } as unknown as Request,
        payload,
      ),
    ).resolves.toBe(payload);
    for (const [method, originalUrl] of [
      ['POST', '/session-timeout/activity'],
      ['GET', '/session-timeout/effective'],
    ]) {
      await expect(
        strategy.validate({ method, originalUrl, headers: {} } as Request, payload),
      ).resolves.toBe(payload);
    }
    for (const [method, originalUrl] of [
      ['GET', '/session-timeout/global'],
      ['PUT', '/session-timeout/global'],
      ['GET', '/session-timeout/activity'],
    ]) {
      await expect(
        strategy.validate({ method, originalUrl, headers: {} } as Request, payload),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    (sessionTimeout.assertActiveSession as jest.Mock).mockRejectedValueOnce(
      new Error('sesión revocada'),
    );
    await expect(
      strategy.validate(
        { method: 'POST', originalUrl: '/session-timeout/activity', headers: {} } as Request,
        payload,
      ),
    ).rejects.toThrow('sesión revocada');
  });
});
