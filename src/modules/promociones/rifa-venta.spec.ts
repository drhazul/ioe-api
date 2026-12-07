import { prepararRifaVenta } from './rifa-venta';

describe('preparación transaccional de rifa en venta', () => {
  const base = {
    idfolFinal: 'VF-1',
    fechaComercial: '2026-12-01',
    tipo: 'VF' as const,
    ivaIntegrado: 0,
    requiereFactura: true,
    totalCentavos: 232000,
    formas: [{ forma: 'EFECTIVO', importeNetoCentavos: 232000 }],
  };
  it('aplica solo formas seleccionadas por la promoción', async () => {
    const query=jest.fn()
      .mockResolvedValueOnce([{ ID_PROM:7, ID:'L1', CTD:1, PVTA:2000, PVTAT:2000, TODAS_FORMAS:0 }])
      .mockResolvedValueOnce([{FORM:'EFECTIVO'}])
      .mockResolvedValueOnce([{ID_EVENTO:'12',REPETIDO:false}]);
    await prepararRifaVenta({query},{...base,formas:[{forma:'EFECTIVO',importeNetoCentavos:116000},{forma:'TARJETA',importeNetoCentavos:116000}]});
    expect(query.mock.calls[2][1][2]).toBe('1160.00');
  });
  it('con todas las formas ignora filtro heredado de categoría', async () => {
    const query=jest.fn().mockResolvedValueOnce([{ID_PROM:7,ID:'L1',CTD:1,PVTA:1000,PVTAT:1000,TODAS_FORMAS:1,F_PGO:'CATEGORIA_ANTIGUA'}])
      .mockResolvedValueOnce([{ID_EVENTO:'12',REPETIDO:false}]);
    await prepararRifaVenta({query},base);
    expect(query.mock.calls[1][1][2]).toBe('1160.00');
  });
  it('liquidación registra origen de venta y folio de pago separados', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ ID_PROM: 7, ID: 'L1', CTD: 1, CTDDF: 0, PVTA: 1000, PVTAT: 1000, F_PGO: 'TODO' }]).mockResolvedValueOnce([{ ID_EVENTO: '1', REPETIDO: false }]);
    await prepararRifaVenta({query}, { ...base, liquidacion: { idfolPago: 'PS-1' } });
    expect(query.mock.calls[1][0]).toContain("@TIPO='CREDITO'");
    expect(query.mock.calls[1][1]).toEqual([7, 'VF-1', '1160.00', '2026-12-01T00:00:00', 'PS-1']);
  });
  it('calcula crédito sobre cantidad restante al liquidar', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ ID_PROM:7,ID:'L1',CTD:2,CTDDF:1,PVTA:1000,PVTAT:2000,TODAS_FORMAS:1 }])
      .mockResolvedValueOnce([{ID_EVENTO:'1',REPETIDO:false}]);
    await prepararRifaVenta({query},{...base,totalCentavos:116000,formas:[{forma:'EFECTIVO',importeNetoCentavos:116000}],liquidacion:{idfolPago:'PS-1'}});
    expect(query.mock.calls[1][1][2]).toBe('1160.00');
    expect(query.mock.calls[2][1][7]).toBe('1.0000');
  });
  it('no descarta silenciosamente rifa de crédito con formas específicas sin asignación', async () => {
    const query=jest.fn().mockResolvedValueOnce([{ID_PROM:7,ID:'L1',CTD:1,CTDDF:0,PVTA:1000,PVTAT:1000,TODAS_FORMAS:0}]);
    await expect(prepararRifaVenta({query},{...base,formas:[{forma:'LIQUIDACION_CREDITO',importeNetoCentavos:232000}],liquidacion:{idfolPago:'PS-1'}})).rejects.toThrow('requieren asignación');
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('aplica IVA a base elegible, no al total de líneas no elegibles', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          ID_PROM: 7,
          ID: 'L1',
          CTD: 1,
          PVTA: 1000,
          PVTAT: 1000,
          F_PGO: 'TODO',
        },
      ])
      .mockResolvedValueOnce([{ ID_EVENTO: '123', REPETIDO: false }]);
    const out = await prepararRifaVenta({ query }, base);
    expect(out).toEqual([{ idProm: 7, idEvento: '123', repetido: false }]);
    expect(query.mock.calls[1][1]).toEqual([
      7,
      'VF-1',
      '1160.00',
      '2026-12-01T00:00:00',
    ]);
    expect(query.mock.calls[2][1]).toEqual([
      '123',
      7,
      'L1',
      '1.0000',
      '1000.0000',
      '1000.00',
      '1160.00',
      '0.0000',
    ]);
  });

  it('reparte IVA por acumulados y conserva suma exacta', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        { ID_PROM: 7, ID: 'L1', CTD: 1, PVTA: 0.03, PVTAT: 0.03 },
        { ID_PROM: 7, ID: 'L2', CTD: 1, PVTA: 0.03, PVTAT: 0.03 },
      ])
      .mockResolvedValueOnce([{ ID_EVENTO: '1', REPETIDO: false }]);
    await prepararRifaVenta(
      { query },
      {
        ...base,
        totalCentavos: 7,
        formas: [{ forma: 'EFECTIVO', importeNetoCentavos: 7 }],
      },
    );
    expect(query.mock.calls[2][1][6]).toBe('0.03');
    expect(query.mock.calls[3][1][6]).toBe('0.04');
  });

  it('rechaza reintento si instantánea registrada no coincide', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        { ID_PROM: 7, ID: 'L1', CTD: 1, PVTA: 1000, PVTAT: 1000 },
      ])
      .mockResolvedValueOnce([{ ID_EVENTO: '1', REPETIDO: true }])
      .mockResolvedValueOnce([]);
    await expect(prepararRifaVenta({ query }, base)).rejects.toThrow(
      'Instantánea',
    );
  });
  it('no emite para crédito puro', async () => {
    const query = jest.fn();
    const out = await prepararRifaVenta(
      { query },
      { ...base, formas: [{ forma: 'CREDITO', importeNetoCentavos: 232000 }] },
    );
    expect(out).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
  it('no intenta emitir si no hay rifa aplicable', async () => {
    const query = jest.fn().mockResolvedValue([]);
    expect(await prepararRifaVenta({ query }, base)).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('no genera emisión cuando contramovimientos dejan cantidad elegible en cero', async () => {
    const query = jest.fn().mockResolvedValueOnce([]);
    const out = await prepararRifaVenta(
      { query },
      { ...base, totalCentavos: 0, formas: [] },
    );
    expect(out).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('falla cerrado ante contramovimiento sin vínculo compatible', async () => {
    const query = jest.fn().mockResolvedValueOnce([
      { ID_PROM: 7, ID: 'L1', CTD: 1, PVTA: 100, PVTAT: 100, CONTRAS_INVALIDOS: 1 },
    ]);
    await expect(prepararRifaVenta({ query }, base)).rejects.toThrow(
      'Contramovimiento RIFA sin vínculo compatible',
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('guarda cantidad e importe remanentes tras cancelación parcial', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        { ID_PROM: 7, ID: 'L1', CTD: 1.5, PVTA: 100, PVTAT: 150, TODAS_FORMAS: 1 },
      ])
      .mockResolvedValueOnce([{ ID_EVENTO: '9', REPETIDO: false }]);
    await prepararRifaVenta(
      { query },
      {
        ...base,
        tipo: 'CA',
        requiereFactura: false,
        totalCentavos: 15000,
        formas: [{ forma: 'EFECTIVO', importeNetoCentavos: 15000 }],
      },
    );
    expect(query.mock.calls[1][1][2]).toBe('150.00');
    expect(query.mock.calls[2][1]).toEqual([
      '9', 7, 'L1', '1.5000', '100.0000', '150.00', '150.00', '0.0000',
    ]);
  });
  it('distribuye proporcionalmente pago mixto sobre artículos participantes', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        { ID_PROM: 7, ID: 'L1', CTD: 1, PVTA: 1000, PVTAT: 1000 },
      ]).mockResolvedValueOnce([{ID_EVENTO:'8',REPETIDO:false}]);
      await prepararRifaVenta(
        { query },
        {
          ...base,
          formas: [
            { forma: 'CREDITO', importeNetoCentavos: 100000 },
            { forma: 'EFECTIVO', importeNetoCentavos: 132000 },
          ],
        },
      );
    expect(query.mock.calls[1][1][2]).toBe('660.00');
  });
  it('rechaza filtro de pago no resuelto y líneas duplicadas', async () => {
    const q1 = jest
      .fn()
      .mockResolvedValue([
        {
          ID_PROM: 7,
          ID: 'L1',
          CTD: 1,
          PVTA: 1000,
          PVTAT: 1000,
          F_PGO: 'TARJETA',
        },
      ]);
    await expect(prepararRifaVenta({ query: q1 }, base)).rejects.toThrow(
      'Tipo de forma',
    );
    const q2 = jest.fn().mockResolvedValue([
      { ID_PROM: 7, ID: 'L1', CTD: 1, PVTA: 1000, PVTAT: 1000 },
      { ID_PROM: 7, ID: 'L1', CTD: 1, PVTA: 1000, PVTAT: 1000 },
    ]);
    await expect(prepararRifaVenta({ query: q2 }, base)).rejects.toThrow(
      'duplicado',
    );
  });

  it('en ticket totalmente elegible emite solo por pago no crédito', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          ID_PROM: 7,
          ID: 'L1',
          CTD: 1,
          PVTA: 2000,
          PVTAT: 2000,
          F_PGO: 'TODO',
        },
      ])
      .mockResolvedValueOnce([{ ID_EVENTO: '8', REPETIDO: false }]);
    await prepararRifaVenta(
      { query },
      {
        ...base,
        formas: [
          { forma: 'CREDITO', importeNetoCentavos: 100000 },
          { forma: 'EFECTIVO', importeNetoCentavos: 132000 },
        ],
      },
    );
    expect(query.mock.calls[1][1][2]).toBe('1320.00');
  });

  it('respeta tipo de forma cuando todo el ticket es elegible', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          ID_PROM: 7,
          ID: 'L1',
          CTD: 1,
          PVTA: 2000,
          PVTAT: 2000,
          F_PGO: 'TARJETA',
        },
      ])
      .mockResolvedValueOnce([{ ID_EVENTO: '8', REPETIDO: false }]);
    await prepararRifaVenta(
      { query },
      {
        ...base,
        formas: [
          {
            forma: 'EFECTIVO',
            tipoForma: 'EFECTIVO',
            importeNetoCentavos: 100000,
          },
          {
            forma: 'TARJETA CREDITO',
            tipoForma: 'TARJETA',
            importeNetoCentavos: 132000,
          },
        ],
      },
    );
    expect(query.mock.calls[1][1][2]).toBe('1320.00');
  });
});
