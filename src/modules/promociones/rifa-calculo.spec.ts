import {
  calcularAnulacionesRifa,
  calcularFoliosRifa,
  totalElegibleConIva,
} from './rifa-calculo';

describe('cálculo de rifa', () => {
  it.each([
    ['CA', -1, false, 10000],
    ['VF', -1, true, 10000],
    ['VF', 0, false, 10000],
    ['VF', 0, true, 11600],
  ] as const)(
    'respeta IVA para %s integrado=%s factura=%s',
    (tipo, ivaIntegrado, requiereFactura, esperado) => {
      expect(
        totalElegibleConIva({
          baseCentavos: 10000,
          tipo,
          ivaIntegrado,
          requiereFactura,
        }),
      ).toBe(esperado);
    },
  );

  it('redondea IVA a centavos y rechaza desbordamiento', () => {
    expect(
      totalElegibleConIva({
        baseCentavos: 3,
        tipo: 'VF',
        ivaIntegrado: 0,
        requiereFactura: true,
      }),
    ).toBe(3);
    expect(
      totalElegibleConIva({
        baseCentavos: 4,
        tipo: 'VF',
        ivaIntegrado: 0,
        requiereFactura: true,
      }),
    ).toBe(5);
    expect(() =>
      totalElegibleConIva({
        baseCentavos: Number.MAX_SAFE_INTEGER,
        tipo: 'VF',
        ivaIntegrado: 0,
        requiereFactura: true,
      }),
    ).toThrow();
  });
  it.each([
    [99999, 0],
    [100000, 1],
    [199999, 1],
    [200000, 2],
    [1200000, 12],
  ])('para %i centavos entrega %i folios completos', (importe, folios) => {
    expect(
      calcularFoliosRifa({
        importeElegibleCentavos: importe,
        minimoCentavos: 0,
        importePorFolioCentavos: 100000,
      }),
    ).toBe(folios);
  });

  it('anula el exceso tras devolución parcial y usa el importe acumulado', () => {
    expect(
      calcularAnulacionesRifa({
        importeElegibleOriginalCentavos: 1500000,
        importeDevueltoAcumuladoCentavos: 300000,
        minimoCentavos: 0,
        importePorFolioCentavos: 100000,
        foliosActivos: 15,
      }),
    ).toEqual({ foliosObjetivo: 12, foliosAAnular: 3 });
  });

  it('anula todos al devolver todo o quedar debajo del mínimo', () => {
    const base = {
      importeElegibleOriginalCentavos: 250000,
      minimoCentavos: 200000,
      importePorFolioCentavos: 50000,
      foliosActivos: 5,
    };
    expect(
      calcularAnulacionesRifa({
        ...base,
        importeDevueltoAcumuladoCentavos: 70000,
      }).foliosAAnular,
    ).toBe(5);
    expect(
      calcularAnulacionesRifa({
        ...base,
        importeDevueltoAcumuladoCentavos: 250000,
      }).foliosAAnular,
    ).toBe(5);
  });

  it('no anula dos veces al repetir el cálculo con los folios ya actualizados', () => {
    const input = {
      importeElegibleOriginalCentavos: 1500000,
      importeDevueltoAcumuladoCentavos: 300000,
      minimoCentavos: 0,
      importePorFolioCentavos: 100000,
      foliosActivos: 12,
    };
    expect(calcularAnulacionesRifa(input).foliosAAnular).toBe(0);
  });

  it('rechaza división por cero y devoluciones mayores al importe elegible', () => {
    expect(() =>
      calcularFoliosRifa({
        importeElegibleCentavos: 1,
        minimoCentavos: 0,
        importePorFolioCentavos: 0,
      }),
    ).toThrow();
    expect(() =>
      calcularAnulacionesRifa({
        importeElegibleOriginalCentavos: 100,
        importeDevueltoAcumuladoCentavos: 101,
        minimoCentavos: 0,
        importePorFolioCentavos: 100,
        foliosActivos: 1,
      }),
    ).toThrow();
  });
});
