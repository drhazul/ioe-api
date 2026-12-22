import { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { ColaboradoresLoggingInterceptor } from './colaboradores-logging.interceptor';

describe('ColaboradoresLoggingInterceptor', () => {
  it('redacts token aliases from nested mutation data before LOGS_AUDITORIA save', async () => {
    const saved: Array<{ detalles: string }> = [];
    const logsRepo = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => saved.push(value)),
    };
    const interceptor = new ColaboradoresLoggingInterceptor(logsRepo as any);
    const request = {
      method: 'PATCH',
      originalUrl: '/colaboradores/7',
      body: { metadata: [{ sucursal_token: 'request-secret' }] },
      headers: {},
      socket: {},
      user: { sub: 7 },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const response = { linked: { sucursalToken: 'response-secret' } };

    await lastValueFrom(
      interceptor.intercept(context, { handle: () => of(response) } as any),
    );

    expect(saved).toHaveLength(1);
    const details = JSON.parse(saved[0].detalles);
    expect(details.body.metadata[0].sucursal_token).toBe('[REDACTED]');
    expect(details.response.linked.sucursalToken).toBe('[REDACTED]');
    expect(saved[0].detalles).not.toContain('request-secret');
    expect(saved[0].detalles).not.toContain('response-secret');
  });
});
