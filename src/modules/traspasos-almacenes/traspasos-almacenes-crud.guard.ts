import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { isInsumosFrontCode } from '../access/front-backend-catalog';

const operationByMethod = {
  GET: 'canRead',
  HEAD: 'canRead',
  POST: 'canCreate',
  PATCH: 'canUpdate',
  DELETE: 'canDelete',
} as const;

@Injectable()
export class TraspasosAlmacenesCrudGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const operation =
      operationByMethod[
        String(
          request.method ?? '',
        ).toUpperCase() as keyof typeof operationByMethod
      ];
    if (!operation) {
      throw new ForbiddenException('Operación de traspasos no permitida.');
    }

    const routePath = String(request.route?.path ?? '');
    const isInsumosDownload =
      String(request.method ?? '').toUpperCase() === 'POST' &&
      routePath === '/insumos-descargar';
    const isInsumosHistory =
      String(request.method ?? '').toUpperCase() === 'GET' &&
      routePath.startsWith('/insumos-historial');
    const rawFront = String(request.query?.front ?? '')
      .trim()
      .toUpperCase();
    let front = 'DAT_JAA_TRAS';
    if (isInsumosDownload || isInsumosHistory) {
      if (!isInsumosFrontCode(rawFront)) {
        throw new ForbiddenException('Módulo Front de insumos inválido.');
      }
      front = rawFront;
    } else if (
      String(request.method ?? '').toUpperCase() === 'GET' &&
      rawFront
    ) {
      // Generic transfer read endpoints are shared with the Insumos screens.
      // Writes never accept this override.
      if (rawFront !== 'DAT_JAA_TRAS' && !isInsumosFrontCode(rawFront)) {
        throw new ForbiddenException(
          'Módulo Front no autorizado para traspasos.',
        );
      }
      front = rawFront;
    }

    const permissions = await this.access.getEffectiveCrudPermissions(
      request.user,
      front,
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
