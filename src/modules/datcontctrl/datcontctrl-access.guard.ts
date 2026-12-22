import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';

@Injectable()
export class DatContCtrlAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const permissions = await this.access.getEffectiveCrudPermissions(
      request.user, 'DAT_JAA_ALM', 'datcontctrl', true,
    );
    const allowed = ['GET', 'HEAD'].includes(request.method) ? permissions.canRead
      : request.method === 'POST' ? permissions.canCreate
        : request.method === 'PATCH' ? permissions.canUpdate
          : request.method === 'DELETE' ? permissions.canDelete
            : false;
    if (!allowed) throw new ForbiddenException('Usuario sin permiso CRUD para controles de inventario');
    return true;
  }
}
