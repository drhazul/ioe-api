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
  const nodeEnv = String(environment.NODE_ENV ?? '')
    .trim()
    .toLowerCase();
  return (
    String(environment.DB_HOST ?? '')
      .trim()
      .toLowerCase() === RIFA_DEVELOPMENT_SQL_TARGET.host &&
    Number(environment.DB_PORT ?? 0) === RIFA_DEVELOPMENT_SQL_TARGET.port &&
    String(environment.DB_NAME ?? '')
      .trim()
      .toUpperCase() === RIFA_DEVELOPMENT_SQL_TARGET.database &&
    (nodeEnv === '' || nodeEnv === 'development')
  );
}

export function isRifaCloneTarget(env: RifaTargetEnvironment): boolean {
  return (
    env.NODE_ENV === 'production' &&
    env.DB_HOST === 'ioe-sql-local' &&
    Number(env.DB_PORT) === 1433 &&
    env.DB_NAME === 'IOELOCAL'
  );
}

export function assertRifaCloneIdentity(
  expected: unknown,
  actual: unknown,
  database: unknown,
) {
  if (
    typeof expected !== 'string' ||
    !/^[a-f0-9]{12}$/.test(expected) ||
    actual !== expected ||
    database !== 'IOELOCAL'
  ) {
    throw new Error('RIFA_CLON_SQL_NO_VERIFICADO');
  }
}

/** El clon requiere verificación SQL antes de escuchar y flags explícitas. */
export function isRifaAllowedTarget(
  environment: RifaTargetEnvironment,
): boolean {
  return isRifaDevelopmentTarget(environment) || isRifaCloneTarget(environment);
}

/** Créditos conserva compuerta propia y requiere habilitación SQL en IOELOCAL. */
export function isCreditBusinessAllowedTarget(
  environment: RifaTargetEnvironment,
): boolean {
  if (isRifaDevelopmentTarget(environment) || isRifaCloneTarget(environment))
    return true;
  return (
    String(environment.NODE_ENV ?? '')
      .trim()
      .toLowerCase() === 'production' &&
    String(environment.DB_HOST ?? '')
      .trim()
      .toLowerCase() === 'ioe-sql-standby' &&
    Number(environment.DB_PORT ?? 0) === 1433 &&
    String(environment.DB_NAME ?? '')
      .trim()
      .toUpperCase() === 'IOELOCAL'
  );
}
