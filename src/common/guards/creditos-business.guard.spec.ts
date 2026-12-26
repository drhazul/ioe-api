import { ConfigService } from '@nestjs/config';
import { creditosBusinessEnabled, creditosControlSqlHabilitado } from './creditos-business.guard';

describe('compuerta específica de créditos', () => {
  const dev = { DB_HOST:'172.16.100.40', DB_PORT:1434, DB_NAME:'IOEDESARROLLO', NODE_ENV:'development' };
  const clone = { DB_HOST:'ioe-sql-local', DB_PORT:1433, DB_NAME:'IOELOCAL', NODE_ENV:'production' };
  const prod = { DB_HOST:'ioe-sql-standby', DB_PORT:1433, DB_NAME:'IOELOCAL', NODE_ENV:'production' };
  const enabled = (values: Record<string, unknown>) => creditosBusinessEnabled({ get:(key: string) => values[key] } as Pick<ConfigService,'get'>);
  it('permite desarrollo conocido y mantiene opt-out explícito', () => {
    expect(enabled(dev)).toBe(true);
    expect(enabled({...dev, IOE_CREDITOS_CONFIG_HABILITADO:false})).toBe(false);
  });
  it('exige activación explícita en producción y rechaza otros destinos', () => {
    expect(enabled(prod)).toBe(false);
    expect(enabled({...prod, IOE_CREDITOS_CONFIG_HABILITADO:true})).toBe(true);
    expect(enabled({...prod, DB_NAME:'FEDERADA', IOE_CREDITOS_CONFIG_HABILITADO:true})).toBe(false);
    expect(enabled({...prod, DB_HOST:'172.16.100.40', IOE_CREDITOS_CONFIG_HABILITADO:true})).toBe(false);
  });
  it('admite el clon local exacto solo con bandera explícita y mantiene desarrollo', () => {
    expect(enabled(clone)).toBe(false);
    expect(enabled({...clone, IOE_CREDITOS_CONFIG_HABILITADO:true})).toBe(true);
    expect(enabled({...clone, IOE_CREDITOS_CONFIG_HABILITADO:false})).toBe(false);
    expect(enabled({...clone, DB_HOST:'ioe-sql-other', IOE_CREDITOS_CONFIG_HABILITADO:true})).toBe(false);
    expect(enabled({...clone, DB_NAME:'FEDERADA', IOE_CREDITOS_CONFIG_HABILITADO:true})).toBe(false);
    expect(enabled(dev)).toBe(true);
  });
  it('en producción exige además compuerta SQL activa', async () => {
    const config = { get:(key: string) => ({...prod,IOE_CREDITOS_CONFIG_HABILITADO:true} as Record<string,unknown>)[key] } as Pick<ConfigService,'get'>;
    const executor = { query: jest.fn().mockResolvedValueOnce([{ACTIVO:0}]).mockResolvedValueOnce([{ACTIVO:1}]) };
    await expect(creditosControlSqlHabilitado(config,executor)).resolves.toBe(false);
    await expect(creditosControlSqlHabilitado(config,executor)).resolves.toBe(true);
  });
  it('en el clon local exige además compuerta SQL activa', async () => {
    const config = { get:(key: string) => ({...clone,IOE_CREDITOS_CONFIG_HABILITADO:true} as Record<string,unknown>)[key] } as Pick<ConfigService,'get'>;
    const executor = { query: jest.fn().mockResolvedValueOnce([{ACTIVO:0}]).mockResolvedValueOnce([{ACTIVO:1}]) };
    await expect(creditosControlSqlHabilitado(config,executor)).resolves.toBe(false);
    await expect(creditosControlSqlHabilitado(config,executor)).resolves.toBe(true);
  });
});
