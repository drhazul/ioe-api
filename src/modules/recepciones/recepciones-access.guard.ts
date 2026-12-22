import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessService } from '../access/access.service';

type Permission = 'canRead' | 'canCreate' | 'canUpdate';
const key = 'recepciones:permissions';
export const RecepcionPermissions = (...flags: Permission[]) => SetMetadata(key, flags);

@Injectable()
export class RecepcionesAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const flags = this.reflector.get<Permission[]>(key, context.getHandler());
    if (!flags?.length) throw new ForbiddenException('Operacion de recepciones sin permiso definido.');
    const { user } = context.switchToHttp().getRequest();
    const permissions = await this.access.getEffectiveCrudPermissions(user, 'DAT_REC', 'recepciones', true);
    if (!flags.every(flag => permissions[flag])) {
      throw new ForbiddenException('Sin permiso para esta operacion de recepciones.');
    }
    return true;
  }
}
