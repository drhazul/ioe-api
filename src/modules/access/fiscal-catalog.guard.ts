import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from './access.service';

const operationByMethod = {
  GET: 'canRead',
  HEAD: 'canRead',
  POST: 'canCreate',
  PATCH: 'canUpdate',
  DELETE: 'canDelete',
} as const;

const contextualFronts = new Set([
  'PV_CAJAS',
  'FACTURA',
  'FACTURA_MTTOCLIENTE',
  'GES_CRED',
  'FACTURA_QUADRUM',
]);

type FiscalCatalogRequest = {
  method: string;
  operation: (typeof operationByMethod)[keyof typeof operationByMethod];
  backend: string;
  front: string;
  contextual: boolean;
};

function resolveRequest(context: ExecutionContext): FiscalCatalogRequest {
  const request = context.switchToHttp().getRequest();
  const method = String(request.method).toUpperCase();
  const operation = operationByMethod[method as keyof typeof operationByMethod];
  const backend = Reflect.getMetadata('path', context.getClass());
  if (!operation || (backend !== 'datcatreg' && backend !== 'datcatuso')) {
    throw new ForbiddenException();
  }

  const contextual =
    (method === 'GET' || method === 'HEAD') &&
    typeof request.params.front === 'string';
  const front = contextual ? request.params.front : 'ADMIN_CATALOGOS_FISCALES';
  if (contextual && !contextualFronts.has(front)) throw new ForbiddenException();
  return { method, operation, backend, front, contextual };
}

@Injectable()
export class FiscalCatalogGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const route = resolveRequest(context);
    const request = context.switchToHttp().getRequest();
    const authorization = await this.access.getEffectiveCrudAuthorization(
      request.user,
      route.front,
      route.backend,
    );
    if (route.contextual) return this.requireContextualRead(authorization.permissions.canRead);
    return this.requireDirectAccess(
      route.method,
      route.operation,
      authorization.accesoTotal,
      authorization.permissions[route.operation],
    );
  }

  private requireContextualRead(canRead: boolean): true {
    if (!canRead) throw new ForbiddenException('Sin lectura del módulo Front consumidor.');
    return true;
  }

  private requireDirectAccess(
    method: string,
    operation: FiscalCatalogRequest['operation'],
    accesoTotal: boolean,
    hasCrudFlag: boolean,
  ): true {
    if (!accesoTotal) {
      throw new ForbiddenException('Se requiere ACCESO_TOTAL para acceso directo al catálogo fiscal.');
    }
    if (method === 'GET' || method === 'HEAD') {
      return true;
    }
    if (!hasCrudFlag) {
      throw new ForbiddenException('Sin permiso para administrar catálogos fiscales');
    }
    return true;
  }
}
