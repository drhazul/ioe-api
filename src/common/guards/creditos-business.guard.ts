import { CanActivate, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  isCreditBusinessAllowedTarget,
  isRifaDevelopmentTarget,
} from '../../config/rifa-development-target';

export function creditosBusinessEnabled(config: Pick<ConfigService, 'get'>): boolean {
  const target = { DB_HOST: config.get('DB_HOST'), DB_PORT: config.get('DB_PORT'), DB_NAME: config.get('DB_NAME'), NODE_ENV: config.get('NODE_ENV') };
  if (!isCreditBusinessAllowedTarget(target)) return false;
  const flag = config.get('IOE_CREDITOS_CONFIG_HABILITADO');
  if (flag === undefined || flag === null || flag === '') return isRifaDevelopmentTarget(target);
  return String(flag).trim().toLowerCase() === 'true';
}

export async function creditosControlSqlHabilitado(
  config: Pick<ConfigService, 'get'>,
  executor: { query: (sql: string) => Promise<any[]> },
): Promise<boolean> {
  if (!creditosBusinessEnabled(config)) return false;
  const target = { DB_HOST: config.get('DB_HOST'), DB_PORT: config.get('DB_PORT'), DB_NAME: config.get('DB_NAME'), NODE_ENV: config.get('NODE_ENV') };
  if (isRifaDevelopmentTarget(target)) return true;
  const rows = await executor.query(`
    DECLARE @activo bit=0;
    IF OBJECT_ID('dbo.IOE_CREDITOS_RELEASE_CFG','U') IS NOT NULL
      EXEC sys.sp_executesql N'SELECT @out=HABILITADO FROM dbo.IOE_CREDITOS_RELEASE_CFG WHERE ID=1', N'@out bit OUTPUT', @out=@activo OUTPUT;
    SELECT @activo ACTIVO`);
  return Number(rows?.[0]?.ACTIVO) === 1;
}

@Injectable()
export class CreditosBusinessGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}
  canActivate(): boolean {
    if (!creditosBusinessEnabled(this.config)) throw new ServiceUnavailableException({
      code: 'CREDITOS_CONTROL_DESHABILITADO',
      message: 'Control de créditos no habilitado en este entorno',
    });
    return true;
  }
}
