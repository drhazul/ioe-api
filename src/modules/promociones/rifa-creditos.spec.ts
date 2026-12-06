import { consultarCreditosLiquidadosRifa, prepararRifaLiquidaciones } from './rifa-creditos';
import { prepararRifaVenta } from './rifa-venta';
import { consultarRenglonesRifa } from './rifa-elegibilidad';
import { consultarFormasAbonosCredito, RifaHistorialAbonosNoVerificable } from './rifa-abonos';
import { enlazarAbonosHistoricos } from './rifa-abonos-historicos';
jest.mock('./rifa-venta', () => ({ prepararRifaVenta: jest.fn().mockResolvedValue([{ idProm: 7, idEvento: '8', repetido: false }]) }));
jest.mock('./rifa-elegibilidad', () => ({ consultarRenglonesRifa: jest.fn().mockResolvedValue([{ ID_PROM: 7 }]) }));
jest.mock('./rifa-abonos', () => ({ ...jest.requireActual('./rifa-abonos'), consultarFormasAbonosCredito: jest.fn().mockResolvedValue([{forma:'EFECTIVO',importeNetoCentavos:116000}]) }));
jest.mock('./rifa-abonos-historicos', () => ({ enlazarAbonosHistoricos: jest.fn().mockResolvedValue(undefined) }));

describe('identificación de créditos liquidados para rifa', () => {
  const row = { IDFOL_ORIGEN: 'VF-1', ORIGEN_AUT: 'VF', SUC: '01', REQF: 1,
    FECHA_COMERCIAL: '2026-12-01', FECHA_COINCIDE: 1, ABONO_RELACIONADO: 1, SALDO: 0 };
  it('acepta varias liquidaciones y no usa abonos parciales', async () => {
    const query = jest.fn().mockResolvedValue([row, { ...row, IDFOL_ORIGEN: 'CA-2', ORIGEN_AUT: 'CA', REQF: 0 }]);
    const result = await consultarCreditosLiquidadosRifa({ query }, 'PS-1');
    expect(result.map((r) => [r.idfolOrigen, r.tipo, r.requiereFactura])).toEqual([['VF-1', 'VF', true], ['CA-2', 'CA', false]]);
    expect(query.mock.calls[0][1]).toEqual(['PS-1']);
    expect(query.mock.calls[0][0]).toContain('a.FECHA_ANTES IS NULL');
  });
  it.each([{ SALDO: -1 }, { ABONO_RELACIONADO: 0 }, { FECHA_COINCIDE: 0 }, { ORIGEN_AUT: null }])
    ('rechaza datos inconsistentes %o', async (cambio) => {
      await expect(consultarCreditosLiquidadosRifa({ query: jest.fn().mockResolvedValue([{ ...row, ...cambio }]) }, 'PS-1')).rejects.toThrow('Liquidación de crédito inconsistente');
    });
  it('no devuelve liquidaciones si el pago solo contiene abonos parciales', async () => {
    await expect(consultarCreditosLiquidadosRifa({ query: jest.fn().mockResolvedValue([]) }, 'PS-1')).resolves.toEqual([]);
  });
});

describe('preparar rifa al liquidar crédito', () => {
  const audit = { IDFOL_ORIGEN: 'VF-1', ORIGEN_AUT: 'VF', SUC: '01', REQF: 1,
    FECHA_COMERCIAL: '2026-12-01', FECHA_COINCIDE: 1, ABONO_RELACIONADO: 1, SALDO: 0 };
  const fiscal = { IMPT: 1160, IVA_INTEGRADO: 0, BASE: 1000, BASE_RESTANTE: 1000, DEVOLUCIONES_INVALIDAS: 0, CREDITO: 1160, OTRAS_FORMAS: 0 };
  beforeEach(() => jest.clearAllMocks());
  it('no consulta fiscal ni emite si no hay promoción aplicable', async () => {
    (consultarRenglonesRifa as jest.Mock).mockResolvedValueOnce([]);
    const query=jest.fn().mockResolvedValueOnce([audit]);
    expect(await prepararRifaLiquidaciones({query},'PS-1')).toEqual({emisiones:[],revisiones:[]});
    expect(query).toHaveBeenCalledTimes(1);
    expect(prepararRifaVenta).not.toHaveBeenCalled();
  });
  it('usa IVA de sucursal, folio original y pago final para emitir', async () => {
    const query = jest.fn().mockResolvedValueOnce([audit]).mockResolvedValueOnce([fiscal]);
    expect(await prepararRifaLiquidaciones({ query }, 'PS-1')).toEqual({emisiones:[{ idfolOrigen: 'VF-1', idProm: 7, idEvento: '8', repetido: false }],revisiones:[]});
    expect(prepararRifaVenta).toHaveBeenCalledWith({query}, expect.objectContaining({
      idfolFinal: 'VF-1', fechaComercial: '2026-12-01', totalCentavos: 116000,
      ivaIntegrado: 0, requiereFactura: true, liquidacion: { idfolPago: 'PS-1' },
    }));
  });
  it('calcula importe restante con IVA después de devolución previa', async () => {
    const query=jest.fn().mockResolvedValueOnce([audit]).mockResolvedValueOnce([{...fiscal,BASE_RESTANTE:500}]);
    await prepararRifaLiquidaciones({query},'PS-1');
    expect(prepararRifaVenta).toHaveBeenCalledWith({query},expect.objectContaining({totalCentavos:58000}));
  });
  it('usa formas distribuidas de todos los abonos cuando una promoción las selecciona',async()=>{
    (consultarRenglonesRifa as jest.Mock).mockResolvedValueOnce([{ID_PROM:7,TODAS_FORMAS:0}]);
    const query=jest.fn().mockResolvedValueOnce([audit]).mockResolvedValueOnce([fiscal]);
    await prepararRifaLiquidaciones({query},'PS-1');
    expect(consultarFormasAbonosCredito).toHaveBeenCalledWith({query},'VF-1',116000);
    expect(prepararRifaVenta).toHaveBeenCalledWith({query},expect.objectContaining({formas:[{forma:'EFECTIVO',importeNetoCentavos:116000}]}));
  });
  it('registra revisión y no emite cuando los abonos históricos no son verificables', async () => {
    (enlazarAbonosHistoricos as jest.Mock).mockRejectedValueOnce(new RifaHistorialAbonosNoVerificable('sin historial'));
    const query=jest.fn().mockResolvedValueOnce([audit]).mockResolvedValueOnce([fiscal]).mockResolvedValueOnce([]);
    expect(await prepararRifaLiquidaciones({query},'PS-1')).toEqual({emisiones:[],revisiones:[{idfolOrigen:'VF-1',idProm:7}]});
    expect(query.mock.calls[2][0]).toContain('PROMO_RIFA_REVISION');
    expect(prepararRifaVenta).not.toHaveBeenCalled();
  });
  it.each([{ DEVOLUCIONES_INVALIDAS: 1 }, { CREDITO: 1000 }, { OTRAS_FORMAS: 1 }, { IVA_INTEGRADO: -1 }])
    ('rechaza situación no conciliada %o', async (cambio) => {
      const query=jest.fn().mockResolvedValueOnce([audit]).mockResolvedValueOnce([{...fiscal,...cambio}]);
      await expect(prepararRifaLiquidaciones({query}, 'PS-1')).rejects.toThrow('requiere conciliación');
      expect(prepararRifaVenta).not.toHaveBeenCalled();
    });
});
