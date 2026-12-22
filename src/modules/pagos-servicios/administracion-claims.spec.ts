import { FormasPagoCambiosService } from '../formas-pago-cambios/formas-pago-cambios.service';
import { PvCtrFolAsvrService } from '../pvctrfolasvr/pvctrfolasvr.service';
import { PvDevolucionesService } from '../pv-devoluciones/pv-devoluciones.service';


describe('claims administrativos de punto de venta', () => {
  it.each([null, '', undefined])('devoluciones deniega rol ausente %p antes del alcance', async roleId => {
    const service = Object.create(PvDevolucionesService.prototype);
    const quotes = Object.create(PvCtrFolAsvrService.prototype);
    await expect(quotes.alcance({ sub: 1, username: 'ADMIN', roleId })).rejects.toMatchObject({status:403});
    const changes = Object.create(FormasPagoCambiosService.prototype);
    await expect(changes.alcance({ sub: 1, username: 'ADMIN', roleId })).rejects.toMatchObject({status:403});
    await expect(service.alcance({ sub: 1, username: 'ADMIN', roleId })).rejects.toMatchObject({status:403});
  });

});
