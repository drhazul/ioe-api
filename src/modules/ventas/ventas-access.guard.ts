import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { MeService } from '../me/me.service';
import { AccessService } from '../access/access.service';

@Injectable()
export class VentasAccessGuard implements CanActivate {
  constructor(
    private readonly me: MeService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest().user;
    const userId = Number(user?.sub);
    const roleId = Number(user?.roleId);
    if (!Number.isInteger(userId) || userId <= 0 || user?.roleId == null || String(user.roleId).trim() === '' || !Number.isInteger(roleId)) {
      throw new ForbiddenException('Usuario sin autorización para ventas');
    }
    const access = await this.me.getRoleDatmodulos(userId, roleId);
    if (!access.accesoTotal && !access.modulos.some((module) => module.activo && module.codigo?.trim().toUpperCase() === 'MOD_VENTAS')) {
      throw new ForbiddenException('Usuario sin autorización para ventas');
    }
    const request = context.switchToHttp().getRequest();
    if (request.method === 'GET' || request.method === 'HEAD') {
      const permissions = await this.access.getEffectiveCrudPermissions(
        user,
        'MOD_VENTAS',
        'MOD_VENTAS',
        true,
      );
      if (!permissions.canRead) {
        throw new ForbiddenException('Usuario sin permiso de lectura para ventas');
      }
    }
    return true;
  }
}
