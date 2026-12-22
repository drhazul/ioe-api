import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { alcancePv } from '../pvctrfolasvr/alcance-pv';

export const RetiroAction = Reflector.createDecorator<Parameters<typeof alcancePv>[3]>();

@Injectable()
export class RetirosGuard implements CanActivate {
  constructor(private readonly access: AccessService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const action = this.reflector.get(RetiroAction, context.getHandler());
    if (!action) throw new ForbiddenException('Operación de retiro sin configurar');
    const user: JwtPayload = context.switchToHttp().getRequest().user;
    const scope = await alcancePv(this.access, user, 'retiros', action, user?.username?.trim() ?? '');
    // El SP usa OPV, sin parámetro de sucursal. Nunca sustituir la sede del
    // operador por la primera asignación de otra sucursal.
    const own = user.suc?.trim().toUpperCase();
    if (!scope.accesoTotal && (!own || !scope.sucursales.includes(own))) {
      throw new ForbiddenException('Sucursal del operador fuera de alcance');
    }
    return true;
  }
}
