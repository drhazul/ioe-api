import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';

export type SessionRequestMeta = {
  ip?: string;
  userAgent?: string;
  url?: string;
};

export type SessionTimeoutPolicy = {
  enabled: boolean;
  durationMinutes: number;
  lastActivityAtUtc?: string;
  refreshExpiresAtUtc?: string;
  updatedAtUtc?: string;
  serverNowUtc?: string;
};

export type SessionTimeoutScope = {
  moduleCode?: string;
  submoduleCode?: string;
  functionCode?: string;
};

type ConfigRow = {
  IDCONFIG: number;
  NIVEL_ALCANCE: number;
  HABILITADO: boolean | number;
  DURACION_MINUTOS: number;
  ACTUALIZADO_POR: number | null;
  ACTUALIZADO_EN_UTC: Date | string;
};

@Injectable()
export class SessionTimeoutService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async createSession(
    sessionId: string,
    userId: number,
    refreshDays: number,
    meta?: SessionRequestMeta,
  ): Promise<Date> {
    await this.dataSource.query(
      [
        'INSERT INTO dbo.USUARIO_SESION',
        '  (IDSESION, IDUSUARIO, INICIADA_EN_UTC, ULTIMA_ACTIVIDAD_UTC,',
        '   EXPIRA_EN_UTC, REVOCADA_EN_UTC, IP, USER_AGENT)',
        'VALUES',
        '  (@0, @1, SYSUTCDATETIME(), SYSUTCDATETIME(),',
        '   DATEADD(DAY, @2, SYSUTCDATETIME()), NULL, @3, @4);',
      ].join('\n'),
      [sessionId, userId, refreshDays, meta?.ip ?? null, meta?.userAgent ?? null],
    );
    const rows = await this.dataSource.query(
      'SELECT EXPIRA_EN_UTC FROM dbo.USUARIO_SESION WHERE IDSESION = @0 AND IDUSUARIO = @1;',
      [sessionId, userId],
    );
    const expiresAt = rows?.[0]?.EXPIRA_EN_UTC;
    if (!expiresAt) {
      throw new ServiceUnavailableException(
        'No se pudo iniciar sesión persistente.',
      );
    }
    return new Date(expiresAt);
  }

  async assertActiveSession(
    sessionId: string,
    userId: number,
    meta?: SessionRequestMeta,
    scope: SessionTimeoutScope = {},
  ) {
    const rows = await this.dataSource.query(
      [
        'SELECT s.IDSESION, s.IDUSUARIO, s.ULTIMA_ACTIVIDAD_UTC,',
        '       s.EXPIRA_EN_UTC, s.REVOCADA_EN_UTC, c.HABILITADO,',
        '       c.DURACION_MINUTOS, SYSUTCDATETIME() AS AHORA_UTC',
        'FROM dbo.USUARIO_SESION s',
        'OUTER APPLY (',
        '  SELECT TOP (1) HABILITADO, DURACION_MINUTOS',
        '  FROM dbo.USUARIO_SESION_TIMEOUT_CONFIG',
        '  WHERE NIVEL_ALCANCE = 0',
        '     OR (NIVEL_ALCANCE = 1 AND @2 IS NOT NULL',
        '         AND MODULO_CODIGO = @2)',
        '     OR (NIVEL_ALCANCE = 2 AND @2 IS NOT NULL AND @3 IS NOT NULL',
        '         AND MODULO_CODIGO = @2 AND SUBMODULO_CODIGO = @3)',
        '     OR (NIVEL_ALCANCE = 3 AND @2 IS NOT NULL AND @3 IS NOT NULL',
        '         AND @4 IS NOT NULL AND MODULO_CODIGO = @2',
        '         AND SUBMODULO_CODIGO = @3 AND FUNCION_CODIGO = @4)',
        '  ORDER BY NIVEL_ALCANCE DESC, IDCONFIG',
        ') c',
        'WHERE s.IDSESION = @0 AND s.IDUSUARIO = @1;',
      ].join('\n'),
      [
        sessionId,
        userId,
        scope.moduleCode ?? null,
        scope.submoduleCode ?? null,
        scope.functionCode ?? null,
      ],
    );
    const row = rows?.[0];
    if (!row) {
      throw this.sessionError(
        'SESSION_INVALID',
        'La sesión ya no es válida. Inicia sesión nuevamente.',
      );
    }
    if (row.HABILITADO === null || row.DURACION_MINUTOS === null) {
      throw new ServiceUnavailableException(
        'No existe configuración de tiempo de espera de sesión.',
      );
    }
    if (row.REVOCADA_EN_UTC) {
      throw this.sessionError(
        'SESSION_REVOKED',
        'La sesión fue cerrada. Inicia sesión nuevamente.',
      );
    }

    const now = new Date(row.AHORA_UTC);
    const sessionExpiresAt = new Date(row.EXPIRA_EN_UTC);
    if (sessionExpiresAt <= now) {
      await this.revokeExpiredSession(sessionId, userId);
      throw this.sessionError(
        'SESSION_REFRESH_EXPIRED',
        'La vigencia de refresh expiró.',
      );
    }

    const enabled = Boolean(row.HABILITADO);
    const durationMinutes = Number(row.DURACION_MINUTOS);
    const lastActivityAt = new Date(row.ULTIMA_ACTIVIDAD_UTC);
    if (
      enabled &&
      lastActivityAt.getTime() + durationMinutes * 60_000 <= now.getTime()
    ) {
      await this.revokeExpiredSession(sessionId, userId);
      await this.audit.log({
        IDUSUARIO: userId,
        ACTION: 'SESSION_IDLE_EXPIRED',
        MODULO: 'auth',
        ENTIDAD: 'USUARIO_SESION',
        ENTIDAD_ID: sessionId,
        IP: meta?.ip ?? null,
        METADATA_JSON: JSON.stringify({
          reason: 'IDLE_TIMEOUT',
          durationMinutes,
          url: meta?.url ?? null,
          userAgent: meta?.userAgent ?? null,
        }),
      });
      throw this.sessionError(
        'SESSION_IDLE_EXPIRED',
        'La sesión expiró por inactividad.',
      );
    }

    return {
      enabled,
      durationMinutes,
      lastActivityAt,
      sessionExpiresAt,
      now,
    };
  }

  async getCurrentPolicy(
    sessionId: string,
    userId: number,
    scope: SessionTimeoutScope = {},
  ): Promise<SessionTimeoutPolicy> {
    const rows = await this.dataSource.query(
      [
        'SELECT s.ULTIMA_ACTIVIDAD_UTC, s.EXPIRA_EN_UTC, c.HABILITADO,',
        '       c.DURACION_MINUTOS, c.ACTUALIZADO_EN_UTC,',
        '       SYSUTCDATETIME() AS AHORA_UTC',
        'FROM dbo.USUARIO_SESION s',
        'CROSS APPLY (',
        '  SELECT TOP (1) HABILITADO, DURACION_MINUTOS, ACTUALIZADO_EN_UTC,',
        '         NIVEL_ALCANCE',
        '  FROM dbo.USUARIO_SESION_TIMEOUT_CONFIG',
        '  WHERE NIVEL_ALCANCE = 0',
        '     OR (NIVEL_ALCANCE = 1 AND @2 IS NOT NULL',
        '         AND MODULO_CODIGO = @2)',
        '     OR (NIVEL_ALCANCE = 2 AND @2 IS NOT NULL AND @3 IS NOT NULL',
        '         AND MODULO_CODIGO = @2 AND SUBMODULO_CODIGO = @3)',
        '     OR (NIVEL_ALCANCE = 3 AND @2 IS NOT NULL AND @3 IS NOT NULL',
        '         AND @4 IS NOT NULL AND MODULO_CODIGO = @2',
        '         AND SUBMODULO_CODIGO = @3 AND FUNCION_CODIGO = @4)',
        '  ORDER BY NIVEL_ALCANCE DESC, IDCONFIG',
        ') c',
        'WHERE s.IDSESION = @0 AND s.IDUSUARIO = @1;',
      ].join('\n'),
      [
        sessionId,
        userId,
        scope.moduleCode ?? null,
        scope.submoduleCode ?? null,
        scope.functionCode ?? null,
      ],
    );
    const row = rows?.[0];
    if (!row) {
      throw this.sessionError('SESSION_INVALID', 'Sesión inválida.');
    }
    return {
      enabled: Boolean(row.HABILITADO),
      durationMinutes: Number(row.DURACION_MINUTOS),
      lastActivityAtUtc: this.toIso(row.ULTIMA_ACTIVIDAD_UTC),
      refreshExpiresAtUtc: this.toIso(row.EXPIRA_EN_UTC),
      updatedAtUtc: this.toIso(row.ACTUALIZADO_EN_UTC),
      serverNowUtc: this.toIso(row.AHORA_UTC),
    };
  }

  async recordActivity(
    sessionId: string,
    userId: number,
    meta?: SessionRequestMeta,
  ): Promise<SessionTimeoutPolicy> {
    const updated = await this.dataSource.query(
      [
        'UPDATE s',
        'SET ULTIMA_ACTIVIDAD_UTC = SYSUTCDATETIME()',
        'OUTPUT inserted.IDSESION',
        'FROM dbo.USUARIO_SESION s',
        'OUTER APPLY (',
        '  SELECT TOP (1) HABILITADO, DURACION_MINUTOS',
        '  FROM dbo.USUARIO_SESION_TIMEOUT_CONFIG',
        '  WHERE NIVEL_ALCANCE = 0',
        '  ORDER BY IDCONFIG',
        ') c',
        'WHERE s.IDSESION = @0 AND s.IDUSUARIO = @1',
        '  AND s.REVOCADA_EN_UTC IS NULL',
        '  AND s.EXPIRA_EN_UTC > SYSUTCDATETIME()',
        '  AND c.HABILITADO IS NOT NULL',
        '  AND (c.HABILITADO = 0 OR',
        '       DATEADD(MINUTE, c.DURACION_MINUTOS, s.ULTIMA_ACTIVIDAD_UTC)',
        '         > SYSUTCDATETIME());',
      ].join('\n'),
      [sessionId, userId],
    );
    if (!Array.isArray(updated) || updated.length === 0) {
      await this.assertActiveSession(sessionId, userId, meta);
      throw this.sessionError(
        'SESSION_INVALID',
        'No se pudo registrar actividad de sesión.',
      );
    }
    return this.getCurrentPolicy(sessionId, userId);
  }

  async getGlobalConfig() {
    const rows = await this.dataSource.query(
      [
        'SELECT TOP (1) IDCONFIG, NIVEL_ALCANCE, HABILITADO,',
        '       DURACION_MINUTOS, ACTUALIZADO_POR, ACTUALIZADO_EN_UTC',
        'FROM dbo.USUARIO_SESION_TIMEOUT_CONFIG',
        'WHERE NIVEL_ALCANCE = 0',
        'ORDER BY IDCONFIG;',
      ].join('\n'),
    );
    const row = rows?.[0] as ConfigRow | undefined;
    if (!row) {
      throw new ServiceUnavailableException(
        'No existe configuración global de tiempo de espera.',
      );
    }
    return {
      scope: 'GLOBAL',
      enabled: Boolean(row.HABILITADO),
      durationMinutes: Number(row.DURACION_MINUTOS),
      updatedBy: row.ACTUALIZADO_POR,
      updatedAtUtc: this.toIso(row.ACTUALIZADO_EN_UTC),
    };
  }

  async updateGlobalConfig(
    enabled: boolean,
    durationMinutes: number,
    userId: number,
    meta?: SessionRequestMeta,
  ) {
    if (
      !Number.isInteger(durationMinutes) ||
      durationMinutes < 1 ||
      durationMinutes > 1440
    ) {
      throw this.sessionError(
        'SESSION_TIMEOUT_INVALID',
        'La duración debe ser un entero entre 1 y 1440 minutos.',
      );
    }
    const before = await this.getGlobalConfig();
    const rows = await this.dataSource.query(
      [
        'UPDATE dbo.USUARIO_SESION_TIMEOUT_CONFIG',
        'SET HABILITADO = @0, DURACION_MINUTOS = @1, ACTUALIZADO_POR = @2,',
        '    ACTUALIZADO_EN_UTC = SYSUTCDATETIME()',
        'OUTPUT inserted.HABILITADO, inserted.DURACION_MINUTOS,',
        '       inserted.ACTUALIZADO_POR, inserted.ACTUALIZADO_EN_UTC',
        'WHERE NIVEL_ALCANCE = 0;',
      ].join('\n'),
      [enabled, durationMinutes, userId],
    );
    if (!Array.isArray(rows) || rows.length !== 1) {
      throw new ServiceUnavailableException(
        'No se pudo guardar configuración global.',
      );
    }
    const row = rows[0];
    const after = {
      scope: 'GLOBAL',
      enabled: Boolean(row.HABILITADO),
      durationMinutes: Number(row.DURACION_MINUTOS),
      updatedBy: Number(row.ACTUALIZADO_POR),
      updatedAtUtc: this.toIso(row.ACTUALIZADO_EN_UTC),
    };
    await this.audit.log({
      IDUSUARIO: userId,
      ACTION: 'SESSION_TIMEOUT_CONFIG_UPDATED',
      MODULO: 'auth',
      ENTIDAD: 'USUARIO_SESION_TIMEOUT_CONFIG',
      ENTIDAD_ID: 'GLOBAL',
      IP: meta?.ip ?? null,
      METADATA_JSON: JSON.stringify({
        before: {
          enabled: before.enabled,
          durationMinutes: before.durationMinutes,
        },
        after: {
          enabled: after.enabled,
          durationMinutes: after.durationMinutes,
        },
        userAgent: meta?.userAgent ?? null,
      }),
    });
    return after;
  }

  async revokeSession(sessionId: string, userId: number) {
    await this.dataSource.query(
      [
        'UPDATE dbo.USUARIO_SESION',
        'SET REVOCADA_EN_UTC = COALESCE(REVOCADA_EN_UTC, SYSUTCDATETIME())',
        'WHERE IDSESION = @0 AND IDUSUARIO = @1;',
        'UPDATE dbo.USUARIO_TOKEN',
        'SET REVOKED_AT = COALESCE(REVOKED_AT, SYSUTCDATETIME())',
        'WHERE IDSESION = @0 AND IDUSUARIO = @1 AND REVOKED_AT IS NULL;',
      ].join('\n'),
      [sessionId, userId],
    );
  }

  async revokeAllSessions(userId: number) {
    await this.dataSource.query(
      [
        'UPDATE dbo.USUARIO_SESION',
        'SET REVOCADA_EN_UTC = COALESCE(REVOCADA_EN_UTC, SYSUTCDATETIME())',
        'WHERE IDUSUARIO = @0 AND REVOCADA_EN_UTC IS NULL;',
      ].join('\n'),
      [userId],
    );
  }

  private async revokeExpiredSession(sessionId: string, userId: number) {
    await this.dataSource.query(
      [
        'UPDATE dbo.USUARIO_SESION',
        'SET REVOCADA_EN_UTC = COALESCE(REVOCADA_EN_UTC, SYSUTCDATETIME())',
        'WHERE IDSESION = @0 AND IDUSUARIO = @1 AND REVOCADA_EN_UTC IS NULL;',
        'UPDATE dbo.USUARIO_TOKEN',
        'SET REVOKED_AT = COALESCE(REVOKED_AT, SYSUTCDATETIME())',
        'WHERE IDSESION = @0 AND IDUSUARIO = @1 AND REVOKED_AT IS NULL;',
      ].join('\n'),
      [sessionId, userId],
    );
  }

  private toIso(value: Date | string | null | undefined) {
    if (!value) return undefined;
    return new Date(value).toISOString();
  }

  private sessionError(code: string, message: string) {
    return new UnauthorizedException({ code, message });
  }
}
