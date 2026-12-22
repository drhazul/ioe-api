import { PvTicketLogService } from './pvticketlog.service';

const actor = {sub:1, roleId:1, username:'ADMIN', suc:'DF01'} as any;
function setup(canUpdate=false, SUC='DF02', ESTA='PENDIENTE', canDelete=false, sucursales=['DF02'], destinationSuc=SUC) {
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({canRead:true,canUpdate,canDelete}),
    getUserBranchScope: jest.fn().mockResolvedValue({accesoTotal:false,sucursales}),
  };
  const line = {ID:'L1',IDFOL:'F1',CTD:1,PVTA:10};
  const repo = {
    findOne:jest.fn().mockResolvedValue(line),find:jest.fn().mockResolvedValue([line]),
    merge:jest.fn((row, partial)=>Object.assign(row,partial)),
    save:jest.fn(async (row)=>row),
  };
  const qr = {query:jest.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('sp_ps_folio_mutex_acquire_set')) {
      return [
        {REQUEST_ID:1,IDFOL_CURRENT:'F1',IDFOL_INITIAL:'F1',EXISTIA:1},
        ...(String(params?.[5] ?? '') === 'F2'
          ? [{REQUEST_ID:2,IDFOL_CURRENT:'F2',IDFOL_INITIAL:'F2',EXISTIA:1}]
          : []),
      ];
    }
    if (sql.includes('sp_ps_folio_mutex_acquire')) {
      return [{IDFOL_CURRENT:'F1', IDFOL_INITIAL:'F1', EXISTE:1}];
    }
    if (sql.includes('FROM dbo.PV_TICKET_LOG WITH')) return [line];
    if (sql.includes('FROM dbo.PV_CTR_FOL_ASVR')) {
      const idfol = String(params?.[0] ?? '');
      return [{SUC:idfol === 'F2' ? destinationSuc : SUC,ESTA,AUT:'CP'}];
    }
    return [];
  }),
    connect:jest.fn(),startTransaction:jest.fn(),isTransactionActive:true,
    manager:{getRepository:jest.fn(()=>repo)},commitTransaction:jest.fn(),rollbackTransaction:jest.fn(),release:jest.fn()};
  const db = {query:jest.fn().mockResolvedValue([{SUC,ESTA,AUT:'CP'}]),createQueryRunner:jest.fn(()=>qr)};
  const promotions = {aplicarLinea:jest.fn().mockResolvedValue(undefined)};
  const svc = new PvTicketLogService(repo as any,db as any,{} as never,promotions as never,access as any);
  return {svc,repo,db,access,qr,promotions,line};
}
it('solo lectura no permite editar líneas ni precio',async()=>{
  const {svc,db}=setup();
  await expect(svc.create({ID:'L1',IDFOL:'F1'} as any,actor)).rejects.toMatchObject({status:403});
  await expect(svc.update('L1',{},actor)).rejects.toMatchObject({status:403});
  await expect(svc.updatePrice('L1',{PVTA:9},actor,null)).rejects.toMatchObject({status:403});
  await expect(svc.remove('L1',actor)).rejects.toMatchObject({status:403});
  expect(db.query).not.toHaveBeenCalled();
  expect(db.createQueryRunner).not.toHaveBeenCalled();
  await expect(svc.findAll(actor,'F1')).resolves.toHaveLength(1);
});
it('U sin D no permite eliminar una línea persistida',async()=>{
  const {svc,db}=setup(true);
  await expect(svc.remove('L1',actor)).rejects.toMatchObject({status:403});
  expect(db.createQueryRunner).not.toHaveBeenCalled();
});
it('deniega lectura ajena por línea y folio, incluso con nombre ADMIN',async()=>{
  const {svc}=setup(true,'DF01');
  await expect(svc.findOne('L1',actor)).rejects.toMatchObject({status:403});
  await expect(svc.findAll(actor,'F1')).rejects.toMatchObject({status:403});
});
it.each([['DF01','PENDIENTE'],['DF02','PAGADO']])('revierte baja de línea %s %s',async(suc,estado)=>{
  const {svc,qr}=setup(true,suc,estado,true);
  await expect(svc.remove('L1',actor)).rejects.toMatchObject({status:403});
  expect(qr.rollbackTransaction).toHaveBeenCalled();
  expect(qr.query).toHaveBeenCalledTimes(3);
  expect(String(qr.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
  expect(String(qr.query.mock.calls[1][0])).toContain('PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)');
});
it('D permite quitar línea de borrador',async()=>{
  const {svc,qr,repo}=setup(true,'DF02','PENDIENTE',true);
  await svc.remove('L1',actor);
  expect(qr.commitTransaction).toHaveBeenCalled();
  expect(String(qr.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
  expect(String(qr.query.mock.calls[1][0])).toContain('PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)');
  expect(String(qr.query.mock.calls.at(-1)?.[0])).toContain('DELETE FROM dbo.PV_TICKET_LOG');
});

it('preserva traslado entre folios editables bloqueando ambos y validando sus sucursales',async()=>{
  const {svc,qr,repo,promotions}=setup(true,'DF02','PENDIENTE',false,['DF02','DF03'],'DF03');
  await svc.update('L1',{IDFOL:'F2'},actor);
  const mutexCall = qr.query.mock.calls.find(([sql]) => String(sql).includes('sp_ps_folio_mutex_acquire_set'));
  expect(mutexCall?.[1]).toEqual([1,'F1',0,null,2,'F2',0,null]);
  expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({IDFOL:'F2'}));
  expect(promotions.aplicarLinea).toHaveBeenCalledWith('L1',{generarGratis:false},actor);
  expect(qr.commitTransaction).toHaveBeenCalled();
});

it('deniega traslado si sucursal destino no está asignada',async()=>{
  const {svc,qr,repo}=setup(true,'DF02','PENDIENTE',false,['DF02'],'DF03');
  await expect(svc.update('L1',{IDFOL:'F2'},actor)).rejects.toMatchObject({status:403});
  expect(repo.save).not.toHaveBeenCalled();
  expect(qr.rollbackTransaction).toHaveBeenCalled();
});

it('deniega traslado de renglón con ORD para no separar el vínculo',async()=>{
  const {svc,qr,repo,line}=setup(true,'DF02','PENDIENTE',false,['DF02','DF03'],'DF03');
  line.ORD='ORD-1';
  await expect(svc.update('L1',{IDFOL:'F2'},actor)).rejects.toMatchObject({status:403});
  expect(repo.save).not.toHaveBeenCalled();
  expect(qr.rollbackTransaction).toHaveBeenCalled();
});
it('deniega traslado que asigna ORD en el mismo PATCH',async()=>{
  const {svc,qr,repo}=setup(true,'DF02','PENDIENTE',false,['DF02','DF03'],'DF03');
  await expect(svc.update('L1',{IDFOL:'F2',ORD:'ORD-2'},actor)).rejects.toMatchObject({status:403});
  expect(repo.save).not.toHaveBeenCalled();
  expect(qr.rollbackTransaction).toHaveBeenCalled();
});
it('deniega traslado que agrega TICKET_REL en el mismo PATCH',async()=>{
  const {svc,qr,repo}=setup(true,'DF02','PENDIENTE',false,['DF02','DF03'],'DF03');
  await expect(svc.update('L1',{IDFOL:'F2',TICKET_REL:'F3'},actor)).rejects.toMatchObject({status:403});
  expect(repo.save).not.toHaveBeenCalled();
  expect(qr.rollbackTransaction).toHaveBeenCalled();
});
it('D puede autorizar eliminación aunque U no esté concedido',async()=>{
  const {svc,qr}=setup(false,'DF02','PENDIENTE',true);
  await svc.remove('L1',actor);
  expect(qr.commitTransaction).toHaveBeenCalled();
});
