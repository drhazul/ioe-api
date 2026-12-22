import { PagosServiciosService } from './pagos-servicios.service';

describe('Pago de Servicios por sucursal de origen', () => {
  const user = { sub: 7, username: 'ADMIN', roleId: 1, suc: 'DF01' } as any;
  const folio = { IDFOL: 'PS', SUC: 'DF02', CLIEN: 45, ESTA: 'PENDIENTE', AUT: 'PS', IDFOLINICIAL: 'PS', ORIGEN_AUT: 'CA' };
  function setup() {
    const query = jest.fn();
    const getUserBranchScope = jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: ['DF02','DF03'] });
    const service = new PagosServiciosService({ query } as any, {} as any, {} as any, { getUserBranchScope } as any);
    return { query, service };
  }

  it('filtra ambos agregados, incluidos origen ambiguo y referencia ausente', async () => {
    const { query, service } = setup();
    const data = JSON.stringify(['A','B','C','D'].map(IDFOL => ({ IDFOL })));
    query.mockResolvedValueOnce([{ ADEUDOS_R_JSON: data, ADEUDOS_RES_JSON: data }])
      .mockResolvedValueOnce([{ ref:'A', suc:'df03 ' },{ ref:'B', suc:'DF01' },{ ref:'C',suc:'DF03' },{ ref:'C',suc:null }]);
    const result = await service.getAdeudosCliente('45', user);
    expect(query.mock.calls[1][1][2]).toBe(0);
    expect(result.adeudosR).toEqual([{ IDFOL: 'A' }]);
    expect(result.adeudosRes).toEqual(result.adeudosR);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('rechaza detalle directo aun con nombre ADMIN y rol 1', async () => {
    const { query, service } = setup();
    query.mockResolvedValueOnce([{ ref:'B', suc:'DF01' }]);
    await expect(service.getAdeudosFolioDetalle('45','B',user)).rejects.toMatchObject({status:403});
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('permite detalle de otra sucursal asignada', async () => {
    const { query, service } = setup();
    query.mockResolvedValueOnce([{ ref:'A', suc:'DF03' }]).mockResolvedValueOnce([{ DETALLE_JSON:'[{}]' }]);
    expect((await service.getAdeudosFolioDetalle('45','A',user)).items).toEqual([{}]);
    expect(query.mock.calls[0][1][2]).toBe(0);
  });

  it('impide vincular NDOC con dos origenes de distinto alcance', async () => {
    const { query, service } = setup();
    query.mockResolvedValueOnce([folio]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ref:'B', suc:'DF02' },{ ref:'B', suc:'DF04' }]);
    await expect(service.setTicketReferenceFolio('PS',{ art:'1', idFolRef:'B' },user,null)).rejects.toMatchObject({status:403});
    expect(query.mock.calls.flat().join(' ')).not.toContain('sp_ps_ticket_set_reference_folio');
    expect(query.mock.calls[2][1][2]).toBe(1);
  });

  it('no persiste cambio de origen antes de que la SP de referencia lo aplique', async () => {
    const current = { ...folio, ORIGEN_AUT: 'VF' };
    const dataQuery = jest.fn()
      .mockResolvedValueOnce([current])
      .mockResolvedValueOnce([{ ok: true }]);
    const runner = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('sp_ps_folio_mutex_acquire')) {
          return [{ IDFOL_CURRENT: 'PS', IDFOL_INITIAL: 'PS', EXISTE: 1 }];
        }
        if (sql.includes('WITH (UPDLOCK, HOLDLOCK)')) return [current];
        return [];
      }),
      connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true,
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: true, sucursales: [] }),
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true, canUpdate: true }),
    };
    const service = new PagosServiciosService(
      { query: dataQuery, createQueryRunner: jest.fn(() => runner) } as any,
      { log: jest.fn() } as any,
      {} as any,
      access as any,
    );

    await service.setTicketReferenceGasto(
      'PS', { art: '1', refGasto: 'GASTO-1' } as any, user, null,
    );

    expect(String(runner.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
    expect(String(runner.query.mock.calls[1][0])).toContain('PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)');
    expect(String(runner.query.mock.calls[2][0])).toContain('PV_TICKET_LOG');
    expect(runner.query.mock.calls.some(([sql]) => /UPDATE\s+dbo\.PV_CTR_FOL_ASVR/i.test(String(sql)))).toBe(false);
    expect(runner.commitTransaction).toHaveBeenCalled();
    expect(String(dataQuery.mock.calls[1][0])).toContain('sp_ps_ticket_set_reference_gasto');
  });

  it('revierte regularización si helper rechaza folio ambiguo', async () => {
    const dataQuery = jest.fn().mockResolvedValueOnce([folio]);
    const denial = new Error('PS_FOLIO_MUTEX_AMBIGUOUS');
    const runner = {
      query: jest.fn().mockRejectedValue(denial),
      connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true,
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: true, sucursales: [] }),
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true, canUpdate: true }),
    };
    const service = new PagosServiciosService(
      { query: dataQuery, createQueryRunner: jest.fn(() => runner) } as any,
      { log: jest.fn() } as any,
      {} as any,
      access as any,
    );

    await expect(
      service.setTicketReferenceGasto('PS', { art: '1', refGasto: 'G1' } as any, user, null),
    ).rejects.toBeDefined();
    expect(runner.rollbackTransaction).toHaveBeenCalled();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(dataQuery).toHaveBeenCalledTimes(1);
  });

  it.each(['panel','procesar','finalizar'])('comprueba referencias previas antes de %s', async op => {
    const { query, service } = setup();
    query.mockResolvedValueOnce([folio]).mockResolvedValueOnce([{ ORD:'A' },{ ORD:'B' }])
      .mockResolvedValueOnce([{ ref:'A', suc:'DF03' },{ ref:'B', suc:'DF04' }]);
    const action = op === 'panel' ? service.getPanel('PS',user) : op === 'procesar'
      ? service.procesar('PS',user,null) : service.finalizarPago('PS',{formas:[]},user,null);
    await expect(action).rejects.toMatchObject({status:403});
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2][1][2]).toBe(1);
    expect(query.mock.calls.flat().join(' ')).not.toMatch(/UPDATE|EXEC /);
  });
});
