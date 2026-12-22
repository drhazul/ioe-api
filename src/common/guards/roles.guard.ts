import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<number[]>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);

    if (!required || required.length === 0) return true;

    const req = ctx.switchToHttp().getRequest();
    const user = req.user;

    // viene del JWT payload: { roleId: number, ... }
    const rawRoleId = user?.roleId;
    if (rawRoleId == null || String(rawRoleId).trim() === '') return false;
    const roleId = Number(rawRoleId);
    if (!Number.isInteger(roleId)) return false;

    return required.includes(roleId);
  }
}
