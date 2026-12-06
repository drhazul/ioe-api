import 'reflect-metadata';
import { PromocionesService } from './promociones.service';

describe('sincronización de criterios de rifa', () => {
  const config = {
    tBeneficio: 'RIFA', prcDesc: null, impDesc: null, precioGratis: null,
    sucTodas: true, sucList: [], cliente: null, depaList: [], subdList: [],
    clasList: [], sclaList: [], scla2List: [], guiaList: [], artList: [], upcList: [],
  };
  it('genera criterio general sin borrar ni crear beneficios de descuento', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new PromocionesService({} as any);
    await (service as any).syncLegacyRulesFromConfig({ query }, 12, config);
    const statements = query.mock.calls.map(([statement]) => String(statement));
    expect(statements.some(statement => statement.includes('INSERT INTO dbo.PROMO_REGLA_CRITERIO'))).toBe(true);
    expect(statements.some(statement => statement.includes('PROMO_REGLA_BENEFICIO'))).toBe(false);
  });
  it('mantiene el comportamiento anterior para un descuento', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new PromocionesService({} as any);
    await (service as any).syncLegacyRulesFromConfig({ query }, 12, { ...config, tBeneficio: 'PORCENTAJE', prcDesc: 10 });
    const statements = query.mock.calls.map(([statement]) => String(statement));
    expect(statements.some(statement => statement.includes('DELETE FROM dbo.PROMO_REGLA_BENEFICIO'))).toBe(true);
    expect(statements.some(statement => statement.includes('INSERT INTO dbo.PROMO_REGLA_BENEFICIO'))).toBe(true);
  });
});
