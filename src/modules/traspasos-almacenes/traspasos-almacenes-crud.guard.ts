import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AccessService } from '../access/access.service';

const operationByMethod = {
  GET: 'canRead', HEAD: 'canRead',
  POST: 'canCreate',
  PATCH: 'canUpdate',
  DELETE: 'canDelete',
} as const;

@Injectable()
export class TraspasosAlmacenesCrudGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const operation = operationByMethod[
      String(request.method ?? '').toUpperCase() as keyof typeof operationByMethod
    ];
    if (!operation) {
      throw new ForbiddenException('Operación de traspasos no permitida.');
    }

    const permissions = await this.access.getEffectiveCrudPermissions(
      request.user,
      'DAT_JAA_TRAS',
      'traspasos-almacenes',
      true,
    );
    if (!permissions[operation]) {
      throw new ForbiddenException(
        `Sin permiso ${operation.replace('can', '')} para traspasos.`,
      );
    }
    return true;
  }
}
