import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { Request } from 'express';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { SessionTimeoutService } from './session-timeout.service';

export type JwtPayload = {
  idUsuario: any;
  sub: number;
  username: string;
  roleId: number;
  nivel: number;
  suc: string | null;
  mustChangePassword: boolean;
  sid?: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly usersService: UsersService,
    private readonly audit: AuditService,
    private readonly sessionTimeout: SessionTimeoutService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: JwtPayload) {
    const user = await this.usersService.findAuthById(Number(payload.sub));
    if (!user || user.ESTATUS !== 'ACTIVO') {
      if (user) {
        const ip =
          (req.headers['x-forwarded-for'] as string) ||
          req.socket?.remoteAddress ||
          null;
        await this.audit.log({
          IDUSUARIO: user.IDUSUARIO,
          ACTION: 'JWT_DENIED_INACTIVO',
          MODULO: 'auth',
          ENTIDAD: 'USUARIO',
          ENTIDAD_ID: String(user.IDUSUARIO),
          SUC: user.SUC ?? payload.suc ?? null,
          IP: ip ? String(ip) : null,
          METADATA_JSON: JSON.stringify({
            username: user.USERNAME ?? payload.username,
            estatus: user.ESTATUS,
            reason: 'USUARIO_INACTIVO',
            url: req.originalUrl || req.url || null,
            userAgent: req.headers['user-agent'] ?? null,
          }),
        });
      }
      throw new ForbiddenException('Usuario inactivo');
    }

    if (!payload.sid) {
      throw new UnauthorizedException({
        code: 'SESSION_REAUTH_REQUIRED',
        message: 'Inicia sesión nuevamente para activar control de sesión.',
      });
    }
    const ip =
      (req.headers['x-forwarded-for'] as string) ||
      req.socket?.remoteAddress ||
      undefined;
    await this.sessionTimeout.assertActiveSession(
      payload.sid,
      Number(payload.sub),
      {
        ip: ip ? String(ip) : undefined,
        userAgent: String(req.headers['user-agent'] ?? ''),
        url: req.originalUrl || req.url,
      },
    );

    const path = (req.originalUrl || req.url || '').split('?')[0];
    const isPasswordChange =
      req.method === 'POST' && path === '/auth/change-password';
    const isSessionControl =
      (req.method === 'POST' && path === '/session-timeout/activity') ||
      (req.method === 'GET' && path === '/session-timeout/effective');
    if (user.FORZAR_CAMBIO_PASS && !isPasswordChange && !isSessionControl) {
      throw new ForbiddenException(
        'Debe cambiar su contraseña antes de continuar',
      );
    }

    return payload;
  }
}
