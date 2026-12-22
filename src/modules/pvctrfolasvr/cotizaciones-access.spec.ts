import { PvCotizacionesCierreService } from './pv-cotizaciones-cierre.service';
import { PvCtrFolAsvrService } from './pvctrfolasvr.service';

const actor = {sub:1,roleId:1,username:'ADMIN',suc:'DF01'} as any;
function setup(canUpdate=false) {
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({canRead:true,canUpdate,canCreate:false,canDelete:false}),
    getUserBranchScope: jest.fn().mockResolvedValue({accesoTotal:false,sucursales:['DF02','DF03']}),
  };
  const repo = {
    remove:jest.fn(),
    save:jest.fn(async (row: any) => row),
    merge:jest.fn((row: any, patch: any) => ({...row,...patch})),
  };
  const qr = {
    query:jest.fn(async (sql: string, _parameters?: unknown[]) => sql.includes('sp_ps_folio_mutex_acquire')
      ? [{IDFOL_CURRENT:'F1',IDFOL_INITIAL:'F1',EXISTE:1}]
      : [{IDFOL:'F1',SUC:'DF02',AUT:'CP',ESTA:'PENDIENTE'}]),
    manager:{getRepository:jest.fn(()=>repo)},
    connect:jest.fn(),startTransaction:jest.fn(),commitTransaction:jest.fn(),
    rollbackTransaction:jest.fn(),release:jest.fn(),isTransactionActive:true,
  };
  const db = {query:jest.fn().mockResolvedValue([]),createQueryRunner:jest.fn(()=>qr)};
  const svc = new PvCtrFolAsvrService(repo as any,db as any,access as any,{} as never,{} as never);
  return {svc,db,repo,access,qr};
}

it('restringe la búsqueda cruzada a CP pendiente de sucursal asignada', async () => {
  const {svc,db}=setup();
  await svc.findAll({suc:'DF03',search:'1234'},actor);
  expect(db.query).toHaveBeenCalledTimes(2);
  const [sql,args]=db.query.mock.calls[1];
  expect(sql).toContain("a.AUT = 'CP'");
  expect(sql).toContain("a.ESTA = 'PENDIENTE'");
  expect(sql).toContain('a.SUC = @0');
  expect(args[0]).toBe('DF03');
});
it('lectura normaliza en memoria sin SQL de escritura',async()=>{
  const {svc,db}=setup();
  db.query.mockResolvedValue([{IDFOL:'F1',AUT:'CP',SUC:'DF02'}]);
  expect((await svc.findAll({},actor))[0].IDFOLINICIAL).toBe('F1');
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls[0][1][0]).toBe('DF02');
});
it('nombre ADMIN no concede directorio, otra sucursal ni altas',async()=>{
  const {svc,db}=setup();
  await expect(svc.operadores(actor)).rejects.toMatchObject({status:403});
  await expect(svc.findAll({suc:'DF01'},actor)).rejects.toMatchObject({status:403});
  await expect(svc.createAuto({},actor)).rejects.toMatchObject({status:403});
  await expect(svc.create({IDFOL:'F1'},actor)).rejects.toMatchObject({status:403});
  expect(db.query).not.toHaveBeenCalled();
});
it('verifica sucursal actual y destino del parche y permiso de baja',async()=>{
  const {svc,repo}=setup(true);
  const row={IDFOL:'F1',SUC:'DF01',AUT:'CP'};
  jest.spyOn(svc,'findOne').mockResolvedValue(row as any);
  await expect(svc.update('F1',{SUC:'DF02'},actor)).rejects.toMatchObject({status:403});
  row.SUC='DF02';
  await expect(svc.update('F1',{SUC:'DF01'},actor)).rejects.toMatchObject({status:403});
  await expect(svc.remove('F1',actor)).rejects.toMatchObject({status:403});
  expect(repo.remove).not.toHaveBeenCalled();
  expect(repo.save).not.toHaveBeenCalled();
});

it('bloquea nueva IDFOLINICIAL antes de guardar actualización de encabezado', async () => {
  const {svc,repo,qr}=setup(true);
  const row={IDFOL:'F1',IDFOLINICIAL:'F0',SUC:'DF02',AUT:'CP',ESTA:'PENDIENTE'};
  jest.spyOn(svc,'findOne').mockResolvedValue(row as any);
  await svc.update('F1',{IDFOLINICIAL:'F2'},actor);
  expect(qr.query).toHaveBeenCalledTimes(2);
  expect(String(qr.query.mock.calls[0][0])).toContain('sp_ps_folio_mutex_acquire');
  expect(qr.query.mock.calls[0][1]).toEqual(['F1',0,'F2']);
  expect(String(qr.query.mock.calls[1][0])).toContain('WITH (UPDLOCK, HOLDLOCK)');
  expect(repo.save).toHaveBeenCalled();
});

it('sin U no inicia cierre ni reintento de transmisión MB51', async () => {
  const {access,db}=setup();
  const service=new PvCotizacionesCierreService(db as any,{} as never,access as any);
  await expect(service.close('F1',{} as never,actor)).rejects.toMatchObject({status:403});
  await expect(service.retryMb51('F1',actor)).rejects.toMatchObject({status:403});
  expect(db.query).not.toHaveBeenCalled();
});
it('lectura, impresión y cupones validan sucursal real del folio', async () => {
  const {access,db}=setup();
  db.query.mockResolvedValue([{IDFOL:'F1',SUC:'DF01'}]);
  const service=new PvCotizacionesCierreService(db as any,{} as never,access as any);
  await expect(service.getContext('F1',actor)).rejects.toMatchObject({status:403});
  await expect(service.getPrintPreview('F1',actor)).rejects.toMatchObject({status:403});
  await expect(service.getRifaReimpresion('F1',actor)).rejects.toMatchObject({status:403});
  expect(db.query).toHaveBeenCalledTimes(3);
});
