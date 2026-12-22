import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';

@Injectable()
export class CapturasAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const permissions = await this.access.getEffectiveCrudPermissions(
      request.user, 'DAT_CONT_CAPTURA', 'capturas', true,
    );
    if ((['GET', 'HEAD'].includes(request.method) && permissions.canRead) ||
        (request.method === 'POST' && permissions.canCreate)) return true;
    throw new ForbiddenException('Usuario sin permiso para capturas');
  }
}
