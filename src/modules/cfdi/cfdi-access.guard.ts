import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { isAdminIdentity } from '../../common/security/admin-identity';

const requirement = Symbol('cfdi.permission');
type Operation = 'read' | 'create' | 'update' | 'certificate' | 'certificateList' | 'certificateCapabilities' | 'certificateFolioStatus';
type Resource = 'cfdi' | 'cfdi_correo';
type CrudPermissions = CertificateCapabilities;
type AccessUser = Parameters<AccessService['getEffectiveCrudAuthorization']>[0];

const certificateOperations = new Set<Operation>([
  'certificateCapabilities',
  'certificate',
  'certificateList',
  'certificateFolioStatus',
]);

export interface CertificateCapabilities {
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

export function resolveCertificateCapabilities(
  permissions: Partial<CertificateCapabilities>,
  isAdmin: boolean,
): CertificateCapabilities {
  const canRead = permissions.canRead === true;
  return {
    canRead,
    canCreate: canRead && permissions.canCreate === true && permissions.canUpdate === true && isAdmin,
    canUpdate: canRead && permissions.canUpdate === true && isAdmin,
    canDelete: false,
  };
}

export const CfdiPermission = (operation: Operation, resource: Resource = 'cfdi') =>
  SetMetadata(requirement, { operation, resource });

@Injectable()
export class CfdiAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext) {
    const rule = Reflect.getMetadata(requirement, context.getHandler()) as
      { operation: Operation; resource: Resource } | undefined;
    const user = context.switchToHttp().getRequest().user;
    if (!user || !rule) throw new ForbiddenException('Acceso fiscal no configurado.');
    const { operation, resource } = rule;
    if (certificateOperations.has(operation)) {
      return this.authorizeCertificate(context, user, operation);
    }

    const permissions = await this.access.getEffectiveCrudPermissions(
      user,
      'FACTURA_QUADRUM',
      resource,
      true,
    );
    if (!this.canUseQuadrumOperation(operation, permissions)) {
      throw new ForbiddenException('Sin permiso para esta operacion de QUADRUM.');
    }
    return true;
  }

  private async authorizeCertificate(
    context: ExecutionContext,
    user: AccessUser,
    operation: Operation,
  ): Promise<boolean> {
    if (operation === 'certificateFolioStatus') {
      const permissions = await this.access.getEffectiveCrudPermissions(
        user,
        'FACTURA_QUADRUM',
        'cfdi',
        true,
      );
      if (permissions.canRead) return true;
      throw new ForbiddenException(
        'Se requiere lectura de FACTURA_QUADRUM para consultar el CSD del folio.',
      );
    }

    const authorization = await this.access.getEffectiveCrudAuthorization(
      user,
      'FACTURA_CSD',
      'cfdi',
    );
    if (!authorization.accesoTotal) {
      throw new ForbiddenException('Se requiere ACCESO_TOTAL para consultar o administrar CSD.');
    }
    if (operation === 'certificateCapabilities') return true;

    const capabilities = resolveCertificateCapabilities(
      authorization.permissions,
      isAdminIdentity(user),
    );
    if (operation === 'certificateList' && capabilities.canRead) return true;
    const requestMethod = context.switchToHttp().getRequest().method;
    if (operation === 'certificate' && this.canManageCertificate(requestMethod, capabilities)) {
      return true;
    }
    throw new ForbiddenException('Sin permiso para administrar certificados.');
  }

  private canManageCertificate(
    method: string,
    capabilities: CrudPermissions,
  ): boolean {
    return capabilities.canUpdate && (method !== 'POST' || capabilities.canCreate);
  }

  private canUseQuadrumOperation(
    operation: Operation,
    permissions: CrudPermissions,
  ): boolean {
    if (!permissions.canRead) return false;
    if (operation === 'read') return true;
    if (operation === 'create') return permissions.canCreate;
    return operation === 'update' && permissions.canUpdate;
  }
}
