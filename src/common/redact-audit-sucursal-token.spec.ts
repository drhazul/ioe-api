import { redactAuditSucursalTokens } from './redact-audit-sucursal-token';

describe('redactAuditSucursalTokens', () => {
  it('redacts both aliases recursively without changing input', () => {
    const input = {
      sucursal_token: 'snake-secret',
      nested: [
        {
          sucursalToken: 'camel-secret',
          deeper: { SUCURSAL_TOKEN: 'upper-snake-secret' },
        },
      ],
      keep: 'visible',
    };

    const result = redactAuditSucursalTokens(input) as typeof input;

    expect(result).toEqual({
      sucursal_token: '[REDACTED]',
      nested: [
        {
          sucursalToken: '[REDACTED]',
          deeper: { SUCURSAL_TOKEN: '[REDACTED]' },
        },
      ],
      keep: 'visible',
    });
    expect(input.nested[0].sucursalToken).toBe('camel-secret');
  });
});
