import { FormasPagoCambiosService } from './formas-pago-cambios.service';

const actor = {sub:1,username:'ADMIN',roleId:1,suc:'DF01'} as any;
function setup(canUpdate = true) {
  const qr = {
    connect:jest.fn(), startTransaction:jest.fn(), isTransactionActive:true,
    rollbackTransaction:jest.fn(), release:jest.fn(), query:jest.fn(),
  };
  const db = {query:jest.fn(),createQueryRunner:jest.fn(()=>qr)};
  const access = {
    getEffectiveCrudPermissions:jest.fn().mockResolvedValue({canRead:true,canUpdate}),
    getUserBranchScope:jest.fn().mockResolvedValue({accesoTotal:false,sucursales:['DF02']}),
  };
  const service = new FormasPagoCambiosService(db as any,{} as never,access as any);
  return {service,db,qr,access};
}
it('respeta asignaciones incluso con nombre ADMIN',async()=>{
  const {service,db}=setup();
  await expect(service.alcance(actor)).resolves.toMatchObject({suc:'DF02',accesoTotal:false});
  await expect(service.listToday(actor,{suc:'DF01'})).rejects.toMatchObject({status:403});
  await expect(service.listToday(actor,{opv:'otro'})).rejects.toMatchObject({status:403});
  await expect(service.operadores(actor)).rejects.toMatchObject({status:403});
  expect(db.query).not.toHaveBeenCalled();
});
it('exige lectura para catálogo y actualización antes de validar supervisor',async()=>{
  const {service,db,access}=setup(false);
  await expect(service.updateForma('1',{} as any,actor,null)).rejects.toMatchObject({status:403});
  access.getEffectiveCrudPermissions.mockResolvedValue({canRead:false});
  await expect(service.listCatalog(actor)).rejects.toMatchObject({status:403});
  expect(db.query).not.toHaveBeenCalled();
});
it('mantiene autorización SUPERPV aunque tenga actualización',async()=>{
  const {service,db}=setup();
  await expect(service.updateForma('1',{newForm:'EFECTIVO'},actor,null)).rejects.toThrow('SUPERPV');
  expect(db.createQueryRunner).not.toHaveBeenCalled();
});
it.each(['DF01',null])('revierte si el folio bloqueado pertenece a %s',async SUC=>{
  const {service,qr}=setup();
  jest.spyOn(service as any,'findSuperPvAuthorizerByPassword').mockResolvedValue({idUsuario:1});
  jest.spyOn(service as any,'resolveFormTable').mockResolvedValue('dbo.PV_CTR_FOL_FORM');
  jest.spyOn(service as any,'hasColumn').mockResolvedValue(true);
  jest.spyOn(service as any,'ensureFormAllowed').mockResolvedValue(undefined);
  qr.query.mockResolvedValue([{SUC,IDF:'1',IDFOL:'F1',OPVM:'ADMIN'}]);
  await expect(service.updateForma('1',{newForm:'EFECTIVO',AUTH_PASSWORD:'fixture'},actor,null)).rejects.toThrow('Sucursal no autorizada');
  expect(qr.query).toHaveBeenCalledTimes(1);
  expect(qr.query.mock.calls[0][0]).toContain('A.SUC AS SUC');
  expect(qr.rollbackTransaction).toHaveBeenCalledTimes(1);
});
