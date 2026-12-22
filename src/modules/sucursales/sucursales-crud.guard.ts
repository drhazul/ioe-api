import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { assertTotalCrudAuthorization } from '../access/total-crud-authorization';

@Injectable()
export class SucursalesCrudGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    await assertTotalCrudAuthorization(
      this.access,
      req.user,
      'SUCURSALES',
      'sucursales',
      req.method,
    );
    return true;
  }
}
