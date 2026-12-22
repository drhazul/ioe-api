import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessService } from '../access/access.service';

type Permission = 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete';
const key = 'devoluciones-proveedor:permissions';
export const DevolucionPermissions = (...flags: Permission[]) => SetMetadata(key, flags);

@Injectable()
export class DevolucionesProveedorAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const flags = this.reflector.get<Permission[]>(key, context.getHandler());
    if (!flags?.length) throw new ForbiddenException('Operacion de devoluciones-proveedor sin permiso definido.');
    const { user } = context.switchToHttp().getRequest();
    const permissions = await this.access.getEffectiveCrudPermissions(user, 'DEV_PROVD', 'devoluciones-proveedor', true);
    if (!flags.every(flag => permissions[flag])) {
      throw new ForbiddenException('Sin permiso para esta operacion de devoluciones-proveedor.');
    }
    return true;
  }
}
