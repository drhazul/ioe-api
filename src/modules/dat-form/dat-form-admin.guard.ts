import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';

const operations = { GET: 'canRead', HEAD: 'canRead', POST: 'canCreate', PATCH: 'canUpdate', DELETE: 'canDelete' } as const;

@Injectable()
export class DatFormAdminGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const operation = operations[String(request.method ?? '').toUpperCase() as keyof typeof operations];
    if (!operation) throw new ForbiddenException('Operación de formas de pago no permitida');
    const authorization = await this.access.getEffectiveCrudAuthorization(
      request.user,
      'ADMIN_DAT_FORM',
      'dat-form',
    );
    if (!authorization.accesoTotal) {
      throw new ForbiddenException('Se requiere ACCESO_TOTAL para acceder directamente a formas de pago');
    }
    if (!authorization.permissions[operation]) throw new ForbiddenException('Sin permiso para administrar formas de pago');
    return true;
  }
}
