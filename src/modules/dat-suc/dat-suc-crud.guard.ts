import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { assertTotalCrudAuthorization } from '../access/total-crud-authorization';

@Injectable()
export class DatSucCrudGuard implements CanActivate {
  constructor(private readonly access: AccessService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    await assertTotalCrudAuthorization(
      this.access,
      req.user,
      'SUCURSALES',
      'dat-suc',
      req.method,
    );
    return true;
  }
}
