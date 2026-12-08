import { prepararRifaDevolucion } from './rifa-devolucion';

describe('preparación de rifa por devolución', () => {
  const input = {
    idfolOrigen: 'VF-1',
    idfolDevolucion: 'DEV-1',
    fechaComercial: '2026-12-01',
    tipoOriginal: 'VF' as const,
    ivaIntegradoOriginal: -1,
    requiereFacturaOriginal: true,
  };
  const row = {
    ID_PROM: 7,
    ID_EVENTO: '10',
    TIPO: 'VENTA',
    IMPORTE_ELEGIBLE: 15000,
    IDLINEA_ORIGEN: 'L1',
    CTD_ORIGINAL: 15,
    PRECIO_UNITARIO: 1000,
    BASE_ORIGINAL: 15000,
    TOTAL_ORIGINAL: 15000,
    LINEA_ACTUAL: 'L1',
    FOLIO_ACTUAL: 'VF-1',
    CTD_ACTUAL: 15,
    CTDDF: 3,
  };

  it('usa cantidad acumulada e instantánea para ajustar importe restante', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([row])
      .mockResolvedValueOnce([{ ID_EVENTO: '11', REPETIDO: false }]);
    expect(await prepararRifaDevolucion({ query }, input)).toEqual([
      { idProm: 7, idEvento: '11', repetido: false },
    ]);
    expect(query.mock.calls[1][1]).toEqual([
      7,
      'VF-1',
      'DEV-1',
      '12000.00',
      '2026-12-01T00:00:00',
    ]);
  });
  it('acepta folio original con diferencias de mayúsculas', async () => {
    const query = jest.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([{ ID_EVENTO: '11', REPETIDO: false }]);
    await expect(prepararRifaDevolucion({ query }, { ...input, idfolOrigen: 'vf-1' })).resolves.toHaveLength(1);
  });
  it('recalcula devolución total de $460 con folio original en minúsculas', async () => {
    const query = jest.fn().mockResolvedValueOnce([
      { ...row, ID_PROM: 4007, ID_EVENTO: '260', FOLIO_ACTUAL: 'DF01-20261207-VF-0018', CTD_ORIGINAL: 1, CTD_ACTUAL: 1, CTDDF: 1, PRECIO_UNITARIO: 400, BASE_ORIGINAL: 400, TOTAL_ORIGINAL: 400, IMPORTE_ELEGIBLE: 460 },
      { ...row, ID_PROM: 4007, ID_EVENTO: '260', IDLINEA_ORIGEN: 'L2', LINEA_ACTUAL: 'L2', FOLIO_ACTUAL: 'DF01-20261207-VF-0018', CTD_ORIGINAL: 0.5, CTD_ACTUAL: 0.5, CTDDF: 0.5, PRECIO_UNITARIO: 120, BASE_ORIGINAL: 60, TOTAL_ORIGINAL: 60, IMPORTE_ELEGIBLE: 460 },
    ]).mockResolvedValueOnce([{ ID_EVENTO: '261', REPETIDO: false }]);
    await prepararRifaDevolucion({ query }, { ...input, idfolOrigen: 'df01-20261207-vf-0018', requiereFacturaOriginal: false });
    expect(query.mock.calls[1][1][3]).toBe('0.00');
  });
  it('rechaza una línea que pertenece a otro folio', async () => {
    const query = jest.fn().mockResolvedValue([{ ...row, FOLIO_ACTUAL: 'VF-2' }]);
    await expect(prepararRifaDevolucion({ query }, input)).rejects.toThrow('Línea original pertenece a otro folio');
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('aplica regla de IVA desglosado al importe restante', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          ...row,
          CTD_ORIGINAL: 2,
          CTD_ACTUAL: 2,
          CTDDF: 1,
          BASE_ORIGINAL: 2000,
          TOTAL_ORIGINAL: 2320,
          IMPORTE_ELEGIBLE: 2320,
        },
      ])
      .mockResolvedValueOnce([{ ID_EVENTO: '11', REPETIDO: false }]);
    await prepararRifaDevolucion(
      { query },
      { ...input, ivaIntegradoOriginal: 0 },
    );
    expect(query.mock.calls[1][1][3]).toBe('1160.00');
  });
  it('ajusta crédito liquidado cuando emisión cubre la instantánea completa', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ ...row, TIPO: 'CREDITO' }])
      .mockResolvedValueOnce([{ ID_EVENTO: '11', REPETIDO: false }]);
    await prepararRifaDevolucion({ query }, input);
    expect(query.mock.calls[1][1][3]).toBe('12000.00');
  });
  it('descuenta devolución previa solo una vez y ajusta devolución posterior', async () => {
    const query=jest.fn().mockResolvedValueOnce([{...row,TIPO:'CREDITO',CTD_DEVUELTA_EMISION:2,CTDDF:3,BASE_ORIGINAL:13000,TOTAL_ORIGINAL:13000,IMPORTE_ELEGIBLE:13000}])
      .mockResolvedValueOnce([{ID_EVENTO:'11',REPETIDO:false}]);
    await prepararRifaDevolucion({query},input);
    expect(query.mock.calls[1][1][3]).toBe('12000.00');
  });
  it('rechaza retroceder cantidades devueltas antes de emisión', async () => {
    const query=jest.fn().mockResolvedValue([{...row,TIPO:'CREDITO',CTD_DEVUELTA_EMISION:4,CTDDF:3}]);
    await expect(prepararRifaDevolucion({query},input)).rejects.toThrow('inconsistente');
  });
  it('rechaza múltiples emisiones de una promoción para la misma venta', async () => {
    const query = jest.fn().mockResolvedValue([row, { ...row, TIPO: 'CREDITO', ID_EVENTO: '12' }]);
    await expect(prepararRifaDevolucion({ query }, input)).rejects.toThrow('Múltiples emisiones');
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('conserva proporción pagada por formas participantes al devolver', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ ...row, IMPORTE_ELEGIBLE: 5000 }])
      .mockResolvedValueOnce([{ID_EVENTO:'11',REPETIDO:false}]);
    await prepararRifaDevolucion({ query }, input);
    expect(query.mock.calls[1][1][3]).toBe('4000.00');
  });
  it('rechaza importe emitido mayor a instantánea fiscal', async () => {
    const query=jest.fn().mockResolvedValue([{...row,IMPORTE_ELEGIBLE:16000}]);
    await expect(prepararRifaDevolucion({query},input)).rejects.toThrow('conciliación');
  });
  it('rechaza falta de instantánea o cantidad devuelta excesiva', async () => {
    await expect(
      prepararRifaDevolucion(
        {
          query: jest
            .fn()
            .mockResolvedValue([{ ...row, IDLINEA_ORIGEN: null }]),
        },
        input,
      ),
    ).rejects.toThrow('Instantánea');
    await expect(
      prepararRifaDevolucion(
        { query: jest.fn().mockResolvedValue([{ ...row, CTDDF: 16 }]) },
        input,
      ),
    ).rejects.toThrow('inconsistente');
  });
  it('no ejecuta anulación si no hay emisiones', async () => {
    const query = jest.fn().mockResolvedValue([]);
    expect(await prepararRifaDevolucion({ query }, input)).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
