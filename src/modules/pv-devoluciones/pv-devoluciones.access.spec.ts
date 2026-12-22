import { PvDevolucionesService } from './pv-devoluciones.service';
import { PvCtrFolAsvrService } from '../pvctrfolasvr/pvctrfolasvr.service';

const actor = { sub: 4, roleId: 1, username: 'ADMIN', suc: 'DF01' } as any;
function setup(total = false, sucursales = ['DF02'], canUpdate = false) {
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: true, canCreate: false, canUpdate, canDelete: false,
    }),
    getUserBranchScope: jest.fn().mockResolvedValue({accesoTotal: total, sucursales}),
  };
  const row = {IDFOL:'F1',SUC:'DF01',AUT:'DCA',ESTA:'PENDIENTE'};
  const repo = {update:jest.fn().mockResolvedValue({affected:1}), save:jest.fn()};
  const qr = {
    query:jest.fn(async (sql: string) => {
      if (sql.includes('sp_ps_folio_mutex_acquire')) {
        return [{IDFOL_CURRENT:'F1',IDFOL_INITIAL:'F1',EXISTE:1}];
      }
      if (sql.includes('PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)')) return [row];
      return [];
    }),
    connect:jest.fn(),startTransaction:jest.fn(),isTransactionActive:true,
    manager:{getRepository:jest.fn(()=>repo)},commitTransaction:jest.fn(),
    rollbackTransaction:jest.fn(),release:jest.fn(),
  };
  const db = {query: jest.fn().mockResolvedValue([]),createQueryRunner:jest.fn(()=>qr)};
  const dev = new PvDevolucionesService(db as any, {} as never, {get:jest.fn()} as any, access as any);
  const shared = new PvCtrFolAsvrService(repo as any,db as any,{} as never,{} as never,dev);
  return { access, db, dev, repo, qr, shared, row };
}

it.each(['', '000'])('sin asignaciones %s no concede alcance general', async suc => {
  const {dev} = setup(false, []);
  await expect(dev.alcance({...actor,suc})).rejects.toMatchObject({status:403});
});
it('asignaciones sustituyen sucursal y nombre ADMIN no otorga acceso total', async () => {
  const {dev,db} = setup();
  expect(await dev.alcance(actor)).toMatchObject({suc:'DF02',accesoTotal:false});
  await expect(dev.list({suc:'DF01'},actor)).rejects.toMatchObject({status:403});
  await expect(dev.list({suc:'DF02',opv:'OTRO'},actor)).rejects.toMatchObject({status:403});
  await expect(dev.operadores(actor)).rejects.toMatchObject({status:403});
  expect(db.query).not.toHaveBeenCalled();
  await dev.list({},actor);
  expect(db.query.mock.calls[0][1].slice(0,2)).toEqual(['DF02','ADMIN']);
});
it('total con R habilita selector pero R sola no habilita escrituras', async () => {
  const {dev,access} = setup(true);
  await expect(dev.operadores(actor)).resolves.toEqual({items:[]});
  await expect(dev.create({} as never,actor,null)).rejects.toMatchObject({status:403});
  await expect(dev.devolverTodo('F1',actor)).rejects.toMatchObject({status:403});
  access.getEffectiveCrudPermissions.mockResolvedValue({canRead:false,canUpdate:true});
  await expect(dev.printPreview('F1',actor)).rejects.toMatchObject({status:403});
});
it.each([['DCA','PENDIENTE','ANULADO'],['DVF','PAGADO','MB51PROCES']])('folio compartido %s limita cambio por sucursal y estado', async (AUT,ESTA,next) => {
  const {shared,repo,row} = setup(false,['DF02'],true);
  row.AUT = AUT;
  row.ESTA = ESTA;
  jest.spyOn(shared,'findOne').mockResolvedValue(row as any);
  await expect(shared.update('F1',{ESTA:next},actor)).rejects.toMatchObject({status:403});
  row.SUC='DF02';
  await expect(shared.update('F1',{ESTA:next,SUC:'DF03'},actor)).rejects.toMatchObject({status:403});
  await expect(shared.remove('F1',actor)).rejects.toMatchObject({status:403});
  expect(repo.update).not.toHaveBeenCalled();
  await shared.update('F1',{ESTA:next},actor);
  expect(repo.update).toHaveBeenCalledWith(
    {IDFOL:'F1',ESTA,AUT,SUC:'DF02'},
    {ESTA:next},
  );
});
