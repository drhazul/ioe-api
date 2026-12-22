export interface RifaTargetEnvironment {
  DB_HOST?: unknown;
  DB_PORT?: unknown;
  DB_NAME?: unknown;
  NODE_ENV?: unknown;
}

export const RIFA_DEVELOPMENT_SQL_TARGET = {
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
} as const;

/** Rifa puede habilitarse por defecto solo en el destino local autorizado. */
export function isRifaDevelopmentTarget(
  environment: RifaTargetEnvironment,
): boolean {
  const nodeEnv = String(environment.NODE_ENV ?? '').trim().toLowerCase();
  return (
    String(environment.DB_HOST ?? '').trim().toLowerCase() ===
      RIFA_DEVELOPMENT_SQL_TARGET.host &&
    Number(environment.DB_PORT ?? 0) === RIFA_DEVELOPMENT_SQL_TARGET.port &&
    String(environment.DB_NAME ?? '').trim().toUpperCase() ===
      RIFA_DEVELOPMENT_SQL_TARGET.database &&
    (nodeEnv === '' || nodeEnv === 'development')
  );
}

/** RIFA solo admite el destino de desarrollo autorizado. */
export function isRifaAllowedTarget(environment: RifaTargetEnvironment): boolean {
  return isRifaDevelopmentTarget(environment);
}

/** Créditos conserva compuerta propia y requiere habilitación SQL en IOELOCAL. */
export function isCreditBusinessAllowedTarget(
  environment: RifaTargetEnvironment,
): boolean {
  if (isRifaDevelopmentTarget(environment)) return true;
  return String(environment.NODE_ENV ?? '').trim().toLowerCase() === 'production' &&
    String(environment.DB_HOST ?? '').trim().toLowerCase() === 'ioe-sql-standby' &&
    Number(environment.DB_PORT ?? 0) === 1433 &&
    String(environment.DB_NAME ?? '').trim().toUpperCase() === 'IOELOCAL';
}
