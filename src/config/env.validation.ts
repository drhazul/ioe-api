import * as Joi from 'joi';
import { isRifaDevelopmentTarget } from './rifa-development-target';

const rifaFlagKeys = [
  'IOE_RIFA_VENTA_HABILITADA',
  'IOE_RIFA_CREDITO_HABILITADA',
  'IOE_RIFA_DEVOLUCION_HABILITADA',
] as const;

export const envValidationSchema = Joi.object({
  PORT: Joi.number().default(3000),
  TZ: Joi.string().valid('America/Mexico_City').default('America/Mexico_City'),
  IOE_REQUIRE_CDMX_SQL_CLOCK: Joi.boolean().default(false),

  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().default(1433),
  DB_USER: Joi.string().required(),
  DB_PASS: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  DB_SCHEMA: Joi.string().default('dbo'),

  JWT_SECRET: Joi.string().required(),
  JWT_EXPIRES_IN: Joi.string().default('15m'),
  REFRESH_EXPIRES_DAYS: Joi.number().default(30),
  IOE_RIFA_VENTA_HABILITADA: Joi.boolean().optional(),
  IOE_RIFA_CREDITO_HABILITADA: Joi.boolean().optional(),
  IOE_RIFA_DEVOLUCION_HABILITADA: Joi.boolean().optional(),
  IOE_CREDITOS_CONFIG_HABILITADO: Joi.boolean().optional(),

  QUADRUM_ENDPOINT: Joi.string()
    .valid(
      'https://devws.cfdiquadrum.com.mx/timbrar',
      'https://ws.cfdiquadrum.com.mx/timbrar',
    )
    .optional(),
  QUADRUM_CANCELAR_ENDPOINT: Joi.string()
    .valid(
      'https://devws.cfdiquadrum.com.mx/cancelar',
      'https://ws.cfdiquadrum.com.mx/cancelar',
    )
    .optional(),
  QUADRUM_TIMEOUT_MS: Joi.number()
    .integer()
    .min(1000)
    .max(120000)
    .default(60000),
  QUADRUM_PRODUCCION_HABILITADA: Joi.boolean().default(false),
  QUADRUM_RFC_HABILITADOS: Joi.string().allow('').default(''),
  QUADRUM_FLUJOS_HABILITADOS: Joi.string().allow('').default(''),

  // Correo automático de FACTURA_QUADRUM. Se cargan solo al conectar Gmail.
  GOOGLE_OAUTH_CLIENT_ID: Joi.string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: Joi.string().optional(),
  GOOGLE_OAUTH_REDIRECT_URI: Joi.string().uri().optional(),
  GOOGLE_OAUTH_PUBLISHING_STATUS: Joi.string()
    .valid('TESTING', 'PRODUCTION')
    .default('TESTING'),
  CFDI_EMAIL_TOKEN_ENCRYPTION_KEY: Joi.string().min(32).optional(),
  CFDI_EMAIL_WORKER_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('false'),

  // Alias de variables usadas por .env de despliegues IOE existentes.
  GOOGLE_CLIENT_ID: Joi.string().optional(),
  GOOGLE_CLIENT_SECRET: Joi.string().optional(),
  GOOGLE_REDIRECT_URI: Joi.string().uri().optional(),

  // Admin guard overrides (comma-separated lists)
  ADMIN_ROLE_IDS: Joi.string().optional(),
  ADMIN_ROLE_ID: Joi.string().optional(),
  ADMIN_NIVELES: Joi.string().optional(),
  ADMIN_NIVEL: Joi.string().optional(),

  // PV devoluciones
  PV_DEV_ORD_BLOCK_THRESHOLD: Joi.number().integer().min(1).default(5),
});

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const { error, value } = envValidationSchema.validate(config, { abortEarly: false, allowUnknown: true });
  if (error) throw error;
  const validated = value as Record<string, unknown>;
  const enabledByDefault = isRifaDevelopmentTarget(validated);
  for (const key of rifaFlagKeys) {
    if (validated[key] === undefined) validated[key] = enabledByDefault;
  }
  return validated;
}
