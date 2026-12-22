import { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { SucursalesLoggingInterceptor } from './sucursales-logging.interceptor';

describe('SucursalesLoggingInterceptor', () => {
  it('redacts token aliases from request and response before LOGS_AUDITORIA save', async () => {
    const saved: Array<{ detalles: string }> = [];
    const auditRepo = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => saved.push(value)),
    };
    const interceptor = new SucursalesLoggingInterceptor(auditRepo as any);
    const request = {
      method: 'POST',
      originalUrl: '/sucursales/adms/push',
      body: {
        sucursal_token: 'request-snake-secret',
        events: [{ sucursalToken: 'request-camel-secret' }],
      },
      headers: {},
      socket: {},
      user: { sub: 7 },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const response = {
      ok: true,
      result: { sucursal_token: 'response-snake-secret' },
      events: [{ sucursalToken: 'response-camel-secret' }],
    };

    await lastValueFrom(
      interceptor.intercept(context, { handle: () => of(response) } as any),
    );

    expect(saved).toHaveLength(1);
    const details = JSON.parse(saved[0].detalles);
    expect(details.body.sucursal_token).toBe('[REDACTED]');
    expect(details.body.events[0].sucursalToken).toBe('[REDACTED]');
    expect(details.response.result.sucursal_token).toBe('[REDACTED]');
    expect(details.response.events[0].sucursalToken).toBe('[REDACTED]');
    for (const secret of [
      'request-snake-secret',
      'request-camel-secret',
      'response-snake-secret',
      'response-camel-secret',
    ]) {
      expect(saved[0].detalles).not.toContain(secret);
    }
  });
});
