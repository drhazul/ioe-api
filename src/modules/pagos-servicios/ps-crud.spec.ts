import { PagosServiciosController, PsCrudGuard } from './pagos-servicios.controller';
import { PagosServiciosService } from './pagos-servicios.service';

describe('operaciones con PV_CAJAS', () => {
  const actor = { sub: 4, roleId: 1, username: 'ADMIN' };
  const permissions = jest.fn();
  const guard = new PsCrudGuard({ getEffectiveCrudPermissions: permissions } as any);
  const check = (name: string) => guard.canActivate({
    getHandler: () => ({ name }),
    switchToHttp: () => ({ getRequest: () => ({ user: actor }) }),
  } as any);

  it('cubre las rutas y deniega operaciones nuevas por defecto', async () => {
    const methods = Object.getOwnPropertyNames(PagosServiciosController.prototype)
      .filter(name => !['constructor', 'requestIp'].includes(name));
    expect(methods).toHaveLength(19);
    permissions.mockResolvedValue({canRead:true,canUpdate:true,canCreate:true,canDelete:true});
    for (const name of methods) expect(await check(name)).toBe(true);
    expect(await check('otra')).toBe(false);
    expect(permissions).toHaveBeenCalledWith(actor,'PV_CAJAS','pagos-servicios',true);
  });

  it('lectura no concede cambios ni alta', async () => {
    permissions.mockResolvedValue({canRead:true,canUpdate:false,canCreate:false,canDelete:false});
    for (const name of ['listFolios','getAdeudosCliente','summaryFormaPago']) expect(await check(name)).toBe(true);
    for (const name of ['operadoresAlta','createFolio','procesar','deleteTicketLine','finalizarPago','deleteFormaPago']) expect(await check(name)).toBe(false);
  });

  it('editar el borrador no permite borrar formas guardadas ni crear folios',async () => {
    permissions.mockResolvedValue({canRead:true,canUpdate:true,canCreate:false,canDelete:false});
    expect(await check('deleteTicketLine')).toBe(false);
    expect(await check('createFolio')).toBe(false);
    expect(await check('deleteFormaPago')).toBe(false);
    permissions.mockResolvedValue({canRead:true,canUpdate:false,canDelete:true});
    expect(await check('deleteTicketLine')).toBe(true);
    permissions.mockResolvedValue({canRead:false,canDelete:true});
    expect(await check('deleteFormaPago')).toBe(false);
  });

  it.each(['PAGADO','CERRADO_PS','TRANSMITIR'])('bloquea quitar líneas en %s',async ESTA => {
    const query = jest.fn();
    const svc = new PagosServiciosService({query} as any,{} as any,{} as any,{} as any);
    jest.spyOn(svc as any,'loadFolio').mockResolvedValue({ESTA});
    await expect(svc.deleteTicketLine('PS',{art:'1'},actor as any,null)).rejects.toMatchObject({status:403});
    expect(query).not.toHaveBeenCalled();
  });
});
