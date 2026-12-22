import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';

@Injectable()
export class UsersCrudGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authorization = await this.access.getEffectiveCrudAuthorization(request.user, 'USUARIOS', 'users');
    const operation = { GET: 'canRead', HEAD: 'canRead', POST: 'canCreate', PATCH: 'canUpdate', DELETE: 'canDelete' }[String(request.method).toUpperCase()] as 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete' | undefined;
    if (!authorization.accesoTotal || !operation || !authorization.permissions[operation]) {
      throw new ForbiddenException('Se requiere ACCESO_TOTAL y permiso CRUD para administrar usuarios.');
    }
    return true;
  }
}
