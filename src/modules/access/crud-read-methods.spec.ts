import { ForbiddenException } from '@nestjs/common';
import { DatFormAdminGuard } from '../dat-form/dat-form-admin.guard';
import { DatContCtrlAccessGuard } from '../datcontctrl/datcontctrl-access.guard';
import { DatDetSvrAccessGuard } from '../datdetsvr/datdetsvr-access.guard';
import { CapturasAccessGuard } from '../datcontcap/capturas-access.guard';
import { DeptosCrudGuard } from '../deptos/deptos-crud.guard';
import { TraspasosAlmacenesCrudGuard } from '../traspasos-almacenes/traspasos-almacenes-crud.guard';
import { SucursalesCrudGuard } from '../sucursales/sucursales-crud.guard';
const guards = [
  DatFormAdminGuard,
  DatContCtrlAccessGuard,
  DatDetSvrAccessGuard,
  CapturasAccessGuard,
  DeptosCrudGuard,
  TraspasosAlmacenesCrudGuard,
  SucursalesCrudGuard,
];
describe.each(guards)('%p: lectura', (Guard) => {
  it.each(['GET', 'HEAD'])('exige R en %s aun con C/U/D', async (method) => {
    const access = {
      getEffectiveCrudPermissions: jest
        .fn()
        .mockResolvedValueOnce({ canRead: false, canCreate: true, canUpdate: true, canDelete: true })
        .mockResolvedValueOnce({ canRead: true, canCreate: false, canUpdate: false, canDelete: false }),
      getEffectiveCrudAuthorization: jest
        .fn()
        .mockResolvedValueOnce({
          accesoTotal: true,
          permissions: { canRead: false, canCreate: true, canUpdate: true, canDelete: true },
        })
        .mockResolvedValueOnce({
          accesoTotal: true,
          permissions: { canRead: true, canCreate: false, canUpdate: false, canDelete: false },
        })
    };
    const guard = new Guard(access as any);
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: 3, roleId: 1 }, method }),
      }),
    } as any;
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });
});
