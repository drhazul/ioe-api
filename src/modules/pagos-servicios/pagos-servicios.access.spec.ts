import { PagosServiciosService } from './pagos-servicios.service';

describe('acceso al folio de pago de servicios', () => {
  const actor = { sub: 9, suc: 'DF01', roleId: 2, username: 'usuario' } as any;
  function setup(suc: string, total = false, sucursales: string[] = []) {
    const query = jest.fn().mockResolvedValueOnce([{ IDFOL: 'F1', SUC: suc, ESTA: null, AUT: null, ORIGEN_AUT: null, IDFOLINICIAL: null }]).mockResolvedValue([]);
    const getUserBranchScope = jest.fn().mockResolvedValue({ accesoTotal: total, sucursales });
    const service = new PagosServiciosService({ query } as any, {} as any, {} as any, { getUserBranchScope } as any);
    return { service, query, getUserBranchScope };
  }

  it('expone al selector solo las asignaciones y el OPV autenticado', async () => {
    const { service } = setup('DF02', false, ['DF02','DF03']);
    expect(await service.branchOptions(actor)).toEqual({
      suc: 'DF02', accesoTotal: false, sucursales: ['DF02','DF03'], opv: 'usuario'
    });
  });

  it('limita selección de otro OPV al alta con alcance total', async () => {
    const { service, query } = setup('DF01');
    await expect(service.operadoresAlta(actor)).rejects.toMatchObject({status:403});
    await expect(service.createFolio({suc:'DF01',opv:'otro'} as any, actor, null))
      .rejects.toMatchObject({status:403});
    expect(query).not.toHaveBeenCalled();
    const total = setup('DF01', true);
    await total.service.operadoresAlta(actor);
    expect(total.query).toHaveBeenCalledTimes(1);
  });

  it('rechaza otra sucursal antes de normalizar el folio', async () => {
    const { service, query } = setup('DF02');
    await expect(service.getPanel('F1', actor)).rejects.toThrow('otra sucursal');
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0][0])).toContain('SELECT TOP 1');
  });

  it('proyecta defaults en lectura sin persistir cambios', async () => {
    const { service, query, getUserBranchScope } = setup('DF01');
    const result = await service.getPanel('F1', actor);
    expect(getUserBranchScope).toHaveBeenCalledWith(actor, 'PV_CAJAS');
    expect(String(query.mock.calls[1][0])).toContain('PV_TICKET_LOG');
    expect(String(query.mock.calls[2][0])).toContain('sp_ps_panel_get');
    expect(query.mock.calls.some(([sql]) => /UPDATE\s+dbo\.PV_CTR_FOL_ASVR/i.test(String(sql)))).toBe(false);
    expect(result.header).toEqual(expect.objectContaining({
      IDFOL: 'F1',
      AUT: 'PS',
      ESTA: 'PENDIENTE',
      IDFOLINICIAL: 'F1',
      ORIGEN_AUT: 'CA',
    }));
  });

  it('mantiene normalización persistente dentro de un flujo de escritura', async () => {
    const folio = {
      IDFOL: 'F1', SUC: 'DF01', ESTA: null, OPV: 'usuario', CLIEN: null,
      AUT: null, ORIGEN_AUT: null, IDFOLINICIAL: null,
    };
    const query = jest.fn()
      .mockResolvedValueOnce([folio])
      .mockResolvedValueOnce([{ ART: 'DC' }]);
    const runner = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('sp_ps_folio_mutex_acquire')) {
          return [{ IDFOL_CURRENT: 'F1', IDFOL_INITIAL: 'F1', EXISTE: 1 }];
        }
        if (sql.includes('WITH (UPDLOCK, HOLDLOCK)')) return [folio];
        return [];
      }),
      connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(), release: jest.fn(),
      isTransactionActive: true,
    };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: true, sucursales: [] }),
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true, canUpdate: true }),
    };
    const service = new PagosServiciosService(
      { query, createQueryRunner: jest.fn(() => runner) } as any,
      { log: jest.fn() } as any,
      {} as any,
      access as any,
    );

    await service.addTicketService('F1', { ids: 'DC' } as any, actor, null);

    expect(String(query.mock.calls[0][0])).toContain('SELECT TOP 1');
    expect(String(query.mock.calls[1][0])).toContain('sp_ps_ticket_add_service');
    expect(String(runner.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
    expect(String(runner.query.mock.calls[1][0])).toContain('WITH (UPDLOCK, HOLDLOCK)');
    expect(String(runner.query.mock.calls[2][0])).toContain('UPDATE dbo.PV_CTR_FOL_ASVR');
    expect(runner.commitTransaction).toHaveBeenCalled();
  });

  it.each([{sub:null},{roleId:undefined},{suc:'000'},{username:''}])('deniega actor incompleto o sin alcance %j', async changes => {
    const {service} = setup('DF01');
    await expect(service.listFolios({}, {...actor,...changes})).rejects.toMatchObject({status:403});
  });

  it('total explicito permite sucursal ajena y conserva filtro de OPV', async () => {
    const { service } = setup('DF02', true);
    await service.getPanel('F1',actor);
    await expect(service.listFolios({opv:'otro'},actor)).rejects.toMatchObject({status:403});
  });

  it('asignaciones sustituyen sucursal propia y limitan alta', async () => {
    const {service, query} = setup('DF01',false,['DF02']);
    await expect(service.createFolio({suc:'DF01'} as any,actor,null)).rejects.toMatchObject({status:403});
    expect(query).not.toHaveBeenCalled();
    await service.listFolios({},actor);
    expect(query.mock.calls[0][1][0]).toBe('DF02');
  });
});
