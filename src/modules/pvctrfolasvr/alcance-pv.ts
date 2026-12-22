import { ForbiddenException } from '@nestjs/common';
import { parseIdentityNumber } from '../../common/security/admin-identity';
import type { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';

export async function alcancePv(
  access: AccessService,
  user: JwtPayload,
  backend: 'pv-devoluciones' | 'formas-pago-cambios' | 'pvctrfolasvr' | 'pvticketlog' | 'pvctrords' | 'pvctrordsdet' | 'pvctrfolform' | 'retiros' | 'refdetalle',
  action: 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete',
  opv: string,
) {
    const id = parseIdentityNumber(user?.sub);
    const role = parseIdentityNumber(user?.roleId);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(role) || role < 0) {
      throw new ForbiddenException('Identidad incompleta para Punto de Venta');
    }
    const flags = await access.getEffectiveCrudPermissions(user, 'PV_CAJAS', backend, true);
    if (!flags.canRead || !flags[action]) throw new ForbiddenException('Sin permiso de Punto de Venta');
    if (!opv) throw new ForbiddenException('Sin OPV');
    const scope = await access.getUserBranchScope(user, 'PV_CAJAS');
    const own = String(user.suc ?? '').trim().toUpperCase();
    const assigned = scope.sucursales.length ? scope.sucursales : [own];
    const sucursales = scope.accesoTotal ? [] : [...new Set(assigned.map(s => s.trim().toUpperCase()).filter(s => s && s !== '000'))];
    if (!scope.accesoTotal && !sucursales.length) throw new ForbiddenException('Sin sucursal autorizada');
    return {
      accesoTotal: scope.accesoTotal, sucursales, opv,
      suc: scope.accesoTotal || sucursales.includes(own) ? own : sucursales[0],
      canCreate: flags.canCreate, canUpdate: flags.canUpdate,
    };
}
