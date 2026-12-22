const SENSITIVE_AUDIT_KEYS = new Set(['sucursal_token', 'sucursaltoken']);

export function redactAuditSucursalTokens(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactAuditSucursalTokens(item));
  }

  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;

  const redacted: Record<string, unknown> = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    redacted[key] = SENSITIVE_AUDIT_KEYS.has(key.toLowerCase())
      ? '[REDACTED]'
      : redactAuditSucursalTokens(nestedValue);
  }
  return redacted;
}
