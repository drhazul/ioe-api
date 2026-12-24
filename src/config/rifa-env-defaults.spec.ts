import { validateEnvironment } from './env.validation';

describe('RIFA environment defaults', () => {
  const base = { DB_HOST: '172.16.100.40', DB_PORT: 1434, DB_NAME: 'IOEDESARROLLO', DB_USER: 'test', DB_PASS: 'test', JWT_SECRET: 'test' };
  const keys = ['IOE_RIFA_VENTA_HABILITADA', 'IOE_RIFA_CREDITO_HABILITADA', 'IOE_RIFA_DEVOLUCION_HABILITADA'];

  it('enables all flags for development, preserving an explicit false', () => {
    const env = validateEnvironment({ ...base, IOE_RIFA_VENTA_HABILITADA: 'false' });
    expect(keys.map((key) => env[key])).toEqual([false, true, true]);
    expect(keys.map((key) => validateEnvironment(base)[key])).toEqual([true, true, true]);
  });

  it('defaults all flags off for other targets and production mode', () => {
    for (const config of [{ ...base, DB_NAME: 'IOELOCAL' }, { ...base, NODE_ENV: 'production' }]) {
      const env = validateEnvironment(config);
      expect(keys.map((key) => env[key])).toEqual([false, false, false]);
    }
  });
});
