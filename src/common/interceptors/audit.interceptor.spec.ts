import { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { AuditInterceptor } from './audit.interceptor';

describe('AuditInterceptor', () => {
  it('redacts password-change fields before saving audit metadata', async () => {
    const auditLog = jest.fn();
    const interceptor = new AuditInterceptor({ log: auditLog } as any);
    const request = {
      method: 'POST',
      originalUrl: '/auth/change-password',
      body: {
        currentPassword: 'old-secret',
        newPassword: 'new-secret',
        Current_Password: 'old-secret-variant',
        note: 'password changed',
        sucursal_token: 'sucursal-snake-secret',
        nested: [{ sucursalToken: 'sucursal-camel-secret' }],
      },
      headers: {},
      socket: {},
      user: { sub: 7, suc: 'DF01' },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const next = { handle: () => of({ IDUSUARIO: 7 }) };

    await lastValueFrom(interceptor.intercept(context, next as any));

    expect(auditLog).toHaveBeenCalledTimes(1);
    const metadata = auditLog.mock.calls[0][0].METADATA_JSON;
    const body = JSON.parse(metadata).body;
    expect(body.currentPassword).toBe('[REDACTED]');
    expect(body.newPassword).toBe('[REDACTED]');
    expect(body.Current_Password).toBe('[REDACTED]');
    expect(body.sucursal_token).toBe('[REDACTED]');
    expect(body.nested[0].sucursalToken).toBe('[REDACTED]');
    expect(body.note).toBe('password changed');
    expect(metadata).not.toContain('old-secret');
    expect(metadata).not.toContain('new-secret');
    expect(metadata).not.toContain('sucursal-snake-secret');
    expect(metadata).not.toContain('sucursal-camel-secret');
  });
});
