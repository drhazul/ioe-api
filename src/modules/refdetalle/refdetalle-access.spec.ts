import { ForbiddenException } from '@nestjs/common';
import { RefDetalleService } from './refdetalle.service';

const user = { sub: 7, roleId: 1, username: 'opv', suc: '000' } as any;
function setup(sucursales: string[], flags = { canRead: true, canUpdate: true, canDelete: true }) {
  const query = jest.fn();
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags),
    getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: false, sucursales }),
  };
  const service = new RefDetalleService({ query } as any, {
    transaction: (fn: Function) => fn({ query }),
  } as any, access as any);
  return { query, service, access };
}

describe('Referencias de pago en PV_CAJAS', () => {
  it('rol 1 y sede 000 sin asignaciones no conceden acceso general', async () => {
    const { service, query } = setup([]);
    await expect(service.findByFolioForPv({idfol:'F'}, user)).rejects.toThrow(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });
  it('lectura filtra referencia y folio con las mismas sucursales', async () => {
    const { service, query, access } = setup(['DF01','DF02']);
    await service.findByFolioForPv({idfol:'F', tipo:'CHEQUE'}, user);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(user,'PV_CAJAS','refdetalle',true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('f.SUC'), ['F','CHEQUE','DF01','DF02']);
    expect(query.mock.calls[0][0].match(/IN \(@2,@3\)/g)).toHaveLength(2);
  });
  it.each([[null,null],['DF02','DF01'],['DF01','DF02']])('rechaza sede %s y folio %s', async (SUC,FOLIO_SUC) => {
    const { service, query } = setup(['DF01']);
    query.mockResolvedValueOnce([{IDFOL:'F', SUC, FOLIO_SUC}]);
    await expect(service.removeForPv('R','F',user)).rejects.toThrow(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it.each([[null,'DF01'],['DF01',null]])('conserva sede histórica %s o %s', async (SUC,FOLIO_SUC) => {
    const { service, query } = setup(['DF01']);
    query.mockResolvedValueOnce([{IDFOL:'F', SUC, FOLIO_SUC}]);
    await expect(service.removeForPv('R','F',user)).resolves.toEqual({deleted:true,idref:'R'});
  });
  it('U no concede D', async () => {
    const { service, query } = setup(['DF01'], {canRead:true,canUpdate:true,canDelete:false});
    await expect(service.removeForPv('R','F',user)).rejects.toThrow(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });
});
