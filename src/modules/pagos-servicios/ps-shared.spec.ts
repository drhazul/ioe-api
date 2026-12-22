import { PvCtrFolAsvrService } from '../pvctrfolasvr/pvctrfolasvr.service';
import { PagosServiciosService } from './pagos-servicios.service';

describe('folio compartido de Pago de Servicios', () => {
  const actor = {sub:2,username:'opv',roleId:1,suc:'DF02'} as any;
  function setup(ESTA = 'PENDIENTE', canUpdate = true, SUC = 'DF02') {
    const row = {IDFOL:'PS1',AUT:'PCR',ESTA,SUC};
    const repo = {update:jest.fn().mockResolvedValue({affected:1}),remove:jest.fn()};
    const runner = {
      query:jest.fn(async (sql: string) => sql.includes('sp_ps_folio_mutex_acquire')
        ? [{IDFOL_CURRENT:'PS1',IDFOL_INITIAL:'PS1',EXISTE:1}]
        : [row]),
      manager:{getRepository:jest.fn(()=>repo)},
      connect:jest.fn(),startTransaction:jest.fn(),commitTransaction:jest.fn(),
      rollbackTransaction:jest.fn(),release:jest.fn(),isTransactionActive:true,
    };
    const db = {query:jest.fn().mockResolvedValue([]),createQueryRunner:jest.fn(()=>runner)};
    const access = {
      getEffectiveCrudPermissions:jest.fn().mockResolvedValue({canRead:true,canUpdate,canDelete:false}),
      getUserBranchScope:jest.fn().mockResolvedValue({accesoTotal:false,sucursales:[]}),
    };
    const ps = new PagosServiciosService(db as any,{} as any,{} as any,access as any);
    const service = new PvCtrFolAsvrService(repo as any,db as any,{} as any,ps,{} as never);
    jest.spyOn(service,'findOne').mockResolvedValue(row as any);
    return {service,repo,db,row,access,runner};
  }
  it.each([['PENDIENTE','ANULADO'],['PAGADO','CERRADO_PS']])('autoriza %s a %s con U', async (status,ESTA) => {
    const {service,repo,row,runner} = setup(status);
    await service.update('PS1',{ESTA},actor);
    expect(String(runner.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
    expect(String(runner.query.mock.calls[1][0])).toContain('PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)');
    expect(repo.update).toHaveBeenCalledWith(
      {IDFOL:row.IDFOL,ESTA:row.ESTA,AUT:row.AUT,SUC:row.SUC},
      {ESTA},
    );
    expect(runner.commitTransaction).toHaveBeenCalled();
  });
  it.each([{ESTA:'ANULADO',SUC:'DF03'},{ESTA:'PAGADO'},{ESTA:'CERRADO_PS'},{IMPT:0}])('rechaza parche no permitido %j',async dto=>{
    const {service,repo,runner}=setup();
    await expect(service.update('PS1',dto,actor)).rejects.toMatchObject({status:403});
    expect(repo.update).not.toHaveBeenCalled();
    expect(runner.rollbackTransaction).toHaveBeenCalled();
  });
  it('rechaza parches de lectura y borrado sin D',async()=>{
    const {service,repo}=setup('PENDIENTE',false);
    await expect(service.update('PS1',{ESTA:'ANULADO'},actor)).rejects.toMatchObject({status:403});
    await expect(service.remove('PS1',actor)).rejects.toMatchObject({status:403});
    expect(repo.remove).not.toHaveBeenCalled();
  });
  it('reimpresión filtra el recuento y la página cuando se omite la sucursal', async () => {
    const { service, db } = setup();
    db.query.mockResolvedValueOnce([{total:1}]).mockResolvedValueOnce([]);
    await service.findForReimpresion({search:'folio'},actor);
    expect(db.query).toHaveBeenCalledTimes(2);
    for (const [sql,params] of db.query.mock.calls) {
      expect(sql).toContain('a.SUC IN (@0)');
      expect(params[0]).toBe('DF02');
    }
  });
  it('deniega reimpresión de sucursal ajena sin consultar registros', async () => {
    const { service, db } = setup();
    await expect(service.findForReimpresion({search:'folio',suc:'DF03'},actor)).rejects.toMatchObject({status:403});
    expect(db.query).not.toHaveBeenCalled();
  });
  it('rechaza GET y PATCH de otra sucursal',async()=>{
    const {service,db,row}=setup('PENDIENTE',true,'DF03');
    db.query.mockResolvedValueOnce([row]);
    await expect(service.findOneForRead('PS1',actor)).rejects.toMatchObject({status:403});
    await expect(service.update('PS1',{ESTA:'ANULADO'},actor)).rejects.toMatchObject({status:403});
  });
  it.each(['PS','PAD','PAP','PCR','PDC','PDG','AD','AP','CR','DC','DG'])(
    'rechaza crear AUT de Pago de Servicios por POST genérico (%s)',
    async AUT => {
      const repo = { exist: jest.fn(), create: jest.fn(), save: jest.fn() };
      const service = new PvCtrFolAsvrService(repo as any, {} as any, {} as any, {} as any, {} as never);
      await expect(service.create({ IDFOL: 'PS1', AUT } as any,actor)).rejects.toMatchObject({status:403});
      expect(repo.exist).not.toHaveBeenCalled();
      expect(repo.save).not.toHaveBeenCalled();
    },
  );
  it('conserva la creación de cotización por POST genérico', async () => {
    const entity = { IDFOL: 'CA1', AUT: 'CA' };
    const repo = {
      exist: jest.fn().mockResolvedValue(false),
      create: jest.fn().mockReturnValue(entity),
      save: jest.fn().mockResolvedValue(entity),
    };
    const runner = {
      query: jest.fn().mockResolvedValue([{IDFOL_CURRENT:null,IDFOL_INITIAL:'CA1',EXISTE:0}]),
      manager:{getRepository:jest.fn(()=>repo)},
      connect:jest.fn(),startTransaction:jest.fn(),commitTransaction:jest.fn(),
      rollbackTransaction:jest.fn(),release:jest.fn(),isTransactionActive:true,
    };
    const service = new PvCtrFolAsvrService(repo as any, {createQueryRunner:jest.fn(()=>runner)} as any, {} as any, {} as any, {} as never);
    jest.spyOn(service, 'alcance').mockResolvedValue({accesoTotal:false,sucursales:['DF02'],suc:'DF02',opv:'opv',canCreate:true,canUpdate:true});
    jest.spyOn(service as any, 'normalizeOpvToUsername').mockResolvedValue('opv');

    await expect(service.create({ IDFOL: 'CA1', AUT: 'CA' } as any,actor)).resolves.toBe(entity);
    expect(String(runner.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
    expect(repo.save).toHaveBeenCalled();
  });
});
