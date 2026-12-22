import 'reflect-metadata';
import { PromocionesService } from './promociones.service';

describe('sincronización de criterios de rifa', () => {
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }),
  } as any;
  const config = {
    tBeneficio: 'RIFA',
    prcDesc: null,
    impDesc: null,
    precioGratis: null,
    sucTodas: true,
    sucList: [],
    cliente: null,
    depaList: [],
    subdList: [],
    clasList: [],
    sclaList: [],
    scla2List: [],
    guiaList: [],
    artList: [],
    upcList: [],
  };
  it('genera criterio general sin borrar ni crear beneficios de descuento', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new PromocionesService({} as any);
    await (service as any).syncLegacyRulesFromConfig({ query }, 12, config);
    const statements = query.mock.calls.map(([statement]) => String(statement));
    expect(
      statements.some((statement) =>
        statement.includes('INSERT INTO dbo.PROMO_REGLA_CRITERIO'),
      ),
    ).toBe(true);
    expect(
      statements.some((statement) =>
        statement.includes('PROMO_REGLA_BENEFICIO'),
      ),
    ).toBe(false);
  });
  it('mantiene el comportamiento anterior para un descuento', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new PromocionesService({} as any);
    await (service as any).syncLegacyRulesFromConfig({ query }, 12, {
      ...config,
      tBeneficio: 'PORCENTAJE',
      prcDesc: 10,
    });
    const statements = query.mock.calls.map(([statement]) => String(statement));
    expect(
      statements.some((statement) =>
        statement.includes('DELETE FROM dbo.PROMO_REGLA_BENEFICIO'),
      ),
    ).toBe(true);
    expect(
      statements.some((statement) =>
        statement.includes('INSERT INTO dbo.PROMO_REGLA_BENEFICIO'),
      ),
    ).toBe(true);
  });

  it('devuelve la configuración guardada con el mismo usuario autenticado', async () => {
    const query = jest.fn().mockImplementation(async (statement: string) => {
      if (statement.includes('SELECT T_PROM FROM dbo.PROMO_CAB'))
        return [{ T_PROM: 'RIFA' }];
      return [];
    });
    const runner = {
      query,
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
    };
    const service = new PromocionesService(
      { createQueryRunner: () => runner } as any,
      undefined,
      access,
    );
    const internal = service as any;
    internal.ensureConfigTables = jest.fn();
    internal.resolveAccessUserIdWithFallback = jest.fn().mockResolvedValue(1);
    internal.assertPromoScopeAccess = jest.fn();
    internal.ensurePromoExists = jest.fn();
    internal.resolvePromoGestionAllowedSucs = jest.fn().mockResolvedValue([]);
    const getConfig = jest
      .spyOn(service, 'getConfig')
      .mockResolvedValue({ idProm: 12 } as any);
    const user = { sub: 1, roleId: 2 } as any;
    await service.saveConfig(
      '12',
      { T_BENEFICIO: 'RIFA', SUC_TODAS: true },
      user,
    );
    expect(runner.commitTransaction).toHaveBeenCalled();
    expect(getConfig).toHaveBeenCalledWith('12', user);
  });
});
