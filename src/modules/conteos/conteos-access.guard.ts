import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AccessService } from '../access/access.service';

@Injectable()
export class ConteosAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const permissions = await this.access.getEffectiveCrudPermissions(
      request.user,
      'DAT_JAA_ALM',
      'conteos',
      true,
    );
    const rawRoutePath = request.route?.path;
    const routePath = typeof rawRoutePath === 'string'
      ? rawRoutePath.replace(/^\/conteos(?=\/|$)/, '').replace(/\/+$/, '') || '/'
      : null;
    const hasConteoParam = typeof request.params?.['cont'] === 'string' &&
      request.params['cont'].trim().length > 0;
    const capability = request.method === 'GET' && routePath === '/'
      ? permissions.canRead
      : request.method === 'GET' && hasConteoParam &&
          (routePath === '/:cont/det' || routePath === '/:cont/summary')
        ? permissions.canRead
        : request.method === 'POST' && hasConteoParam && routePath === '/:cont/upload-items'
          ? permissions.canCreate
          : request.method === 'POST' && hasConteoParam &&
              (routePath === '/:cont/process' ||
                routePath === '/:cont/apply-adjustment' ||
                routePath === '/:cont/sync-capturas')
            ? permissions.canUpdate
            : false;
    if (capability && request.method === 'POST' && routePath === '/:cont/sync-capturas') {
      const capturePermissions = await this.access.getEffectiveCrudPermissions(
        request.user,
        'DAT_CONT_CAPTURA',
        'capturas',
        true,
      );
      if (!capturePermissions.canRead) {
        throw new ForbiddenException('Usuario sin permiso de lectura para capturas');
      }
    }
    if (!capability) {
      throw new ForbiddenException('Usuario sin permiso CRUD para conteos');
    }
    return true;
  }
}
