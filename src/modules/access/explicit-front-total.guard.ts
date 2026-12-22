import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { parseIdentityNumber } from '../../common/security/admin-identity';
import { AccessService } from './access.service';

@Injectable()
export class ExplicitFrontTotalGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest()?.user;
    const userId = parseIdentityNumber(user?.sub);
    const roleId = parseIdentityNumber(user?.roleId);
    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      !Number.isSafeInteger(roleId) ||
      roleId < 0
    ) {
      throw new ForbiddenException('Se requiere ACCESO_TOTAL explícito');
    }

    if (!(await this.access.hasExplicitFrontTotal(userId, roleId))) {
      throw new ForbiddenException('Se requiere ACCESO_TOTAL explícito');
    }
    return true;
  }
}
