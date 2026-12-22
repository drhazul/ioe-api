import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { isAdminIdentity } from '../security/admin-identity';

@Injectable()
export class AdminOnlyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const user = req.user;

    if (!user) throw new UnauthorizedException('No autenticado');

    if (!isAdminIdentity(user)) {
      throw new ForbiddenException('Solo ADMIN puede realizar esta acción');
    }

    return true;
  }
}
