import { isRifaAllowedTarget, isRifaDevelopmentTarget } from './rifa-development-target';

describe('destinos permitidos para rifa', () => {
  const dev = { DB_HOST: '172.16.100.40', DB_PORT: 1434, DB_NAME: 'IOEDESARROLLO', NODE_ENV: 'development' };
  const prod = { DB_HOST: 'ioe-sql-standby', DB_PORT: 1433, DB_NAME: 'IOELOCAL', NODE_ENV: 'production' };

  it('acepta únicamente los destinos conocidos en el entorno correspondiente', () => {
    expect(isRifaDevelopmentTarget(dev)).toBe(true);
    expect(isRifaAllowedTarget(dev)).toBe(true);
    expect(isRifaAllowedTarget(prod)).toBe(false);
    expect(isRifaAllowedTarget({ ...prod, DB_NAME: 'FEDERADA' })).toBe(false);
    expect(isRifaAllowedTarget({ ...prod, DB_HOST: '172.16.100.40' })).toBe(false);
    expect(isRifaAllowedTarget({ ...prod, NODE_ENV: 'development' })).toBe(false);
    expect(isRifaAllowedTarget({ ...dev, NODE_ENV: 'production' })).toBe(false);
  });
});
