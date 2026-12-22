import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessService } from '../access/access.service';

type Permission = 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete';
type FrontModule = 'DAT_JAA_SUG' | 'DAT_ORD_COMP';
type PermissionScope = FrontModule | 'sucursal-selector' | 'either';
type PermissionRule = {
  scope: PermissionScope;
  flags: Permission[];
};

const permissionKey = 'sugeridos:permissions';
const frontModules: FrontModule[] = ['DAT_JAA_SUG', 'DAT_ORD_COMP'];

export const SugeridoPermissions = (
  scope: PermissionScope,
  ...flags: Permission[]
) => SetMetadata(permissionKey, { scope, flags } satisfies PermissionRule);

@Injectable()
export class SugeridosAccessGuard implements CanActivate {
  constructor(
    private readonly access: AccessService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.get<PermissionRule>(
      permissionKey,
      context.getHandler(),
    );
    if (!rule?.flags.length) {
      throw new ForbiddenException(
        'Operacion de sugeridos sin permiso definido.',
      );
    }

    const request = context.switchToHttp().getRequest();
    const modules = this.resolveModules(rule.scope, request.query);
    for (const frontModule of modules) {
      const permissions = await this.access.getEffectiveCrudPermissions(
        request.user,
        frontModule,
        'sugeridos',
        true,
      );
      if (rule.flags.every((flag) => permissions[flag])) return true;
    }

    throw new ForbiddenException('Sin permiso para esta operacion de sugeridos.');
  }

  private resolveModules(
    scope: PermissionScope,
    query?: Record<string, unknown>,
  ): FrontModule[] {
    if (scope === 'sucursal-selector') {
      return [query?.ordenes === '1' ? 'DAT_ORD_COMP' : 'DAT_JAA_SUG'];
    }
    if (scope === 'either') return frontModules;
    return [scope];
  }
}
