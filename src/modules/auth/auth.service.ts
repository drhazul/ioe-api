import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { type StringValue } from 'ms';
import { EntityManager, Repository, IsNull } from 'typeorm';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { UsuarioTokenEntity } from './usuario-token.entity';
import {
  SessionRequestMeta,
  SessionTimeoutService,
} from './session-timeout.service';

type JwtPayload = {
  sub: number;
  username: string;
  roleId: number;
  nivel: number;
  suc: string | null;
  mustChangePassword: boolean;
  sid: string;
};

type AuthRequestMeta = SessionRequestMeta;

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly sessionTimeout: SessionTimeoutService,
    @InjectRepository(UsuarioTokenEntity)
    private readonly tokenRepo: Repository<UsuarioTokenEntity>,
  ) {}

  private refreshDays(): number {
    return Number(this.config.get('REFRESH_EXPIRES_DAYS') ?? 30);
  }

  private accessExpiresIn(): number | StringValue {
    const configured = this.config.get<string>('JWT_EXPIRES_IN') ?? '15m';
    return configured as StringValue;
  }

  private async issueAccessToken(user: {
    IDUSUARIO: number;
    USERNAME: string;
    IDROL: number;
    NIVEL: number;
    SUC: string | null;
    FORZAR_CAMBIO_PASS: boolean;
  }, sessionId: string) {
    const payload: JwtPayload = {
      sub: user.IDUSUARIO,
      username: user.USERNAME,
      roleId: user.IDROL,
      nivel: user.NIVEL,
      suc: user.SUC ?? null,
      mustChangePassword: !!user.FORZAR_CAMBIO_PASS,
      sid: sessionId,
    };

    return this.jwt.signAsync(payload, {
      expiresIn: this.accessExpiresIn(),
    });
  }

  private async issueRefreshToken(
    userId: number,
    sessionId: string,
    expiresAt: Date,
    meta?: AuthRequestMeta,
  ) {
    const jti = randomUUID();
    const refreshToken = jti + '.' + randomUUID();
    const refreshHash = await bcrypt.hash(refreshToken, 10);
    const now = new Date();
    await this.tokenRepo.save(
      this.tokenRepo.create({
        IDUSUARIO: userId,
        IDSESION: sessionId,
        JTI: jti,
        REFRESH_TOKEN_HASH: refreshHash,
        ISSUED_AT: now,
        EXPIRES_AT: expiresAt,
        REVOKED_AT: null,
        IP: meta?.ip ?? null,
        USER_AGENT: meta?.userAgent ?? null,
      }),
    );

    return refreshToken;
  }

  private async issueSessionTokens(
    user: {
      IDUSUARIO: number;
      USERNAME: string;
      IDROL: number;
      NIVEL: number;
      SUC: string | null;
      FORZAR_CAMBIO_PASS: boolean;
    },
    meta?: AuthRequestMeta,
  ) {
    const sessionId = randomUUID();
    const expiresAt = await this.sessionTimeout.createSession(
      sessionId,
      user.IDUSUARIO,
      this.refreshDays(),
      meta,
    );
    try {
      const accessToken = await this.issueAccessToken(user, sessionId);
      const refreshToken = await this.issueRefreshToken(
        user.IDUSUARIO,
        sessionId,
        expiresAt,
        meta,
      );
      const sessionPolicy = await this.sessionTimeout.getCurrentPolicy(
        sessionId,
        user.IDUSUARIO,
      );
      return { accessToken, refreshToken, sessionPolicy };
    } catch (error) {
      await this.sessionTimeout
        .revokeSession(sessionId, user.IDUSUARIO)
        .catch(() => {});
      throw error;
    }
  }

  private async logInactiveAccess(
    action: string,
    user: {
      IDUSUARIO: number;
      USERNAME: string;
      ESTATUS: string;
      SUC?: string | null;
    },
    meta?: AuthRequestMeta,
  ) {
    await this.audit.log({
      IDUSUARIO: user.IDUSUARIO,
      ACTION: action,
      MODULO: 'auth',
      ENTIDAD: 'USUARIO',
      ENTIDAD_ID: String(user.IDUSUARIO),
      SUC: user.SUC ?? null,
      IP: meta?.ip ?? null,
      METADATA_JSON: JSON.stringify({
        username: user.USERNAME,
        estatus: user.ESTATUS,
        reason: 'USUARIO_INACTIVO',
        userAgent: meta?.userAgent ?? null,
      }),
    });
  }

  async login(username: string, password: string, meta?: AuthRequestMeta) {
    const user = await this.usersService.findByUsername(username);
    if (!user) throw new UnauthorizedException('Credenciales inválidas');

    if (user.ESTATUS !== 'ACTIVO') {
      await this.logInactiveAccess('LOGIN_DENIED_INACTIVO', user, meta);
      throw new ForbiddenException('Usuario inactivo');
    }

    const ok = await bcrypt.compare(password, user.PASSWORD_HASH);
    if (!ok) throw new UnauthorizedException('Credenciales inválidas');

    const tokens = await this.issueSessionTokens({
      IDUSUARIO: user.IDUSUARIO,
      USERNAME: user.USERNAME,
      IDROL: user.IDROL,
      NIVEL: user.NIVEL,
      SUC: user.SUC ?? null,
      FORZAR_CAMBIO_PASS: !!user.FORZAR_CAMBIO_PASS,
    }, meta);

    return {
      ...tokens,
      tokenType: 'Bearer',
      expiresIn: this.accessExpiresIn(),
      user: {
        IDUSUARIO: user.IDUSUARIO,
        USERNAME: user.USERNAME,
        MAIL: user.MAIL,
        ESTATUS: user.ESTATUS,
        NIVEL: user.NIVEL,
        IDROL: user.IDROL,
        IDDEPTO: user.IDDEPTO,
        SUC: user.SUC,
        FORZAR_CAMBIO_PASS: !!user.FORZAR_CAMBIO_PASS,
      },
    };
  }

  async refresh(refreshToken: string, meta?: AuthRequestMeta) {
    const now = new Date();
    const tokenParts = refreshToken.split('.');
    const tokenId = tokenParts[0];
    if (tokenParts.length !== 2 || !tokenId || !tokenParts[1]) {
      throw new UnauthorizedException({
        code: 'REFRESH_INVALID',
        message: 'Refresh token inválido o expirado.',
      });
    }

    const token = await this.tokenRepo.findOne({
      where: { JTI: tokenId, REVOKED_AT: IsNull() },
      relations: { USUARIO: true },
    });
    if (
      !token ||
      !token.USUARIO ||
      token.EXPIRES_AT <= now ||
      !(await bcrypt.compare(refreshToken, token.REFRESH_TOKEN_HASH))
    ) {
      throw new UnauthorizedException({
        code: 'REFRESH_INVALID',
        message: 'Refresh token inválido o expirado.',
      });
    }
    if (!token.IDSESION) {
      throw new UnauthorizedException({
        code: 'SESSION_REAUTH_REQUIRED',
        message: 'Inicia sesión nuevamente para activar control de sesión.',
      });
    }
    await this.sessionTimeout.assertActiveSession(
      token.IDSESION,
      token.IDUSUARIO,
      meta,
    );

    if (token.USUARIO.ESTATUS !== 'ACTIVO') {
      await this.logInactiveAccess(
        'REFRESH_DENIED_INACTIVO',
        token.USUARIO,
        meta,
      );
      throw new ForbiddenException('Usuario inactivo');
    }

    const sessionId = token.IDSESION;
    const newJti = randomUUID();
    const newRefreshToken = newJti + '.' + randomUUID();
    const newRefreshHash = await bcrypt.hash(newRefreshToken, 10);
    let refreshExpiresAt = new Date(0);
    await this.tokenRepo.manager.transaction(async (manager) => {
      const rotation = await manager
        .createQueryBuilder()
        .update(UsuarioTokenEntity)
        .set({ REVOKED_AT: now })
        .where('IDTOKEN = :id AND REVOKED_AT IS NULL', { id: token.IDTOKEN })
        .execute();
      if (rotation.affected !== 1) {
        throw new UnauthorizedException({
          code: 'REFRESH_REUSED',
          message: 'Refresh token inválido o ya utilizado.',
        });
      }
      const sessionRows = await manager.query(
        [
          'UPDATE dbo.USUARIO_SESION',
          'SET EXPIRA_EN_UTC = DATEADD(DAY, @0, SYSUTCDATETIME())',
          'OUTPUT inserted.EXPIRA_EN_UTC',
          'WHERE IDSESION = @1 AND IDUSUARIO = @2',
          '  AND REVOCADA_EN_UTC IS NULL',
          '  AND EXPIRA_EN_UTC > SYSUTCDATETIME();',
        ].join('\n'),
        [this.refreshDays(), sessionId, token.IDUSUARIO],
      );
      if (!Array.isArray(sessionRows) || sessionRows.length !== 1) {
        throw new UnauthorizedException({
          code: 'SESSION_INVALID',
          message: 'La sesión ya no es válida. Inicia sesión nuevamente.',
        });
      }
      refreshExpiresAt = new Date(sessionRows[0].EXPIRA_EN_UTC);
      await this.saveRefreshToken(
        manager,
        token.IDUSUARIO,
        sessionId,
        newJti,
        newRefreshHash,
        refreshExpiresAt,
        meta,
      );
    });

    const accessToken = await this.issueAccessToken(
      {
        IDUSUARIO: token.USUARIO.IDUSUARIO,
        USERNAME: token.USUARIO.USERNAME,
        IDROL: token.USUARIO.IDROL,
        NIVEL: token.USUARIO.NIVEL,
        SUC: token.USUARIO.SUC ?? null,
        FORZAR_CAMBIO_PASS: !!token.USUARIO.FORZAR_CAMBIO_PASS,
      },
      sessionId,
    );
    const sessionPolicy = await this.sessionTimeout.getCurrentPolicy(
      sessionId,
      token.IDUSUARIO,
    );
    return {
      accessToken,
      refreshToken: newRefreshToken,
      tokenType: 'Bearer',
      expiresIn: this.accessExpiresIn(),
      sessionPolicy,
    };
  }

  private async saveRefreshToken(
    manager: EntityManager,
    userId: number,
    sessionId: string,
    jti: string,
    refreshHash: string,
    expiresAt: Date,
    meta?: AuthRequestMeta,
  ) {
    const row = manager.create(UsuarioTokenEntity, {
      IDUSUARIO: userId,
      IDSESION: sessionId,
      JTI: jti,
      REFRESH_TOKEN_HASH: refreshHash,
      ISSUED_AT: new Date(),
      EXPIRES_AT: expiresAt,
      REVOKED_AT: null,
      IP: meta?.ip ?? null,
      USER_AGENT: meta?.userAgent ?? null,
    });
    await manager.save(UsuarioTokenEntity, row);
  }

  async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
    meta?: { ip?: string; userAgent?: string },
  ) {
    const user = await this.usersService.findAuthById(userId);
    if (!user) throw new NotFoundException('Usuario no encontrado');

    if (user.ESTATUS !== 'ACTIVO') {
      throw new ForbiddenException('Usuario inactivo');
    }

    const currentOk = await bcrypt.compare(currentPassword, user.PASSWORD_HASH);
    if (!currentOk) {
      throw new UnauthorizedException('La contraseña actual es incorrecta');
    }

    const isSamePassword = await bcrypt.compare(
      newPassword,
      user.PASSWORD_HASH,
    );
    if (isSamePassword) {
      throw new ConflictException(
        'La nueva contraseña debe ser distinta a la actual',
      );
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await this.usersService.updatePassword(
      user.IDUSUARIO,
      newHash,
      false,
      newPassword,
    );

    await this.logoutAll(user.IDUSUARIO);

    const tokens = await this.issueSessionTokens({
      IDUSUARIO: user.IDUSUARIO,
      USERNAME: user.USERNAME,
      IDROL: user.IDROL,
      NIVEL: user.NIVEL,
      SUC: user.SUC ?? null,
      FORZAR_CAMBIO_PASS: false,
    }, meta);

    return {
      ...tokens,
      tokenType: 'Bearer',
      expiresIn: this.accessExpiresIn(),
      user: {
        IDUSUARIO: user.IDUSUARIO,
        USERNAME: user.USERNAME,
        MAIL: user.MAIL,
        ESTATUS: user.ESTATUS,
        NIVEL: user.NIVEL,
        IDROL: user.IDROL,
        IDDEPTO: user.IDDEPTO,
        SUC: user.SUC,
        FORZAR_CAMBIO_PASS: false,
      },
    };
  }

  async logoutAll(userId: number) {
    const now = new Date();
    await this.tokenRepo
      .createQueryBuilder()
      .update()
      .set({ REVOKED_AT: now })
      .where('IDUSUARIO = :userId AND REVOKED_AT IS NULL', { userId })
      .execute();
    await this.sessionTimeout.revokeAllSessions(userId);

    return { ok: true };
  }

  async logoutSession(sessionId: string, userId: number) {
    await this.sessionTimeout.revokeSession(sessionId, userId);
    return { ok: true };
  }
}
