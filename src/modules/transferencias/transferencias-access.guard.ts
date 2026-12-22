import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessService } from '../access/access.service';

type Operation = 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete' | 'report' | 'branches';
const key = 'transferencias:operation';
export const TransferOperation = (op: Operation) => SetMetadata(key, op);

@Injectable()
export class TransferenciasAccessGuard implements CanActivate {
  constructor(private readonly access: AccessService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const op = this.reflector.get<Operation>(key, context.getHandler());
    if (!op) throw new ForbiddenException('Accion de transferencias sin permiso definido.');
    const { user, query } = context.switchToHttp().getRequest();
    const report = op === 'report' || (op === 'branches' && query?.reportes === '1');
    const flags = await this.access.getEffectiveCrudPermissions(
      user, report ? 'DAT_REP_TRAN' : 'DAT_JAA_TRAN', 'transferencias', true,
    );
    if (!flags.canRead || (op !== 'report' && op !== 'branches' && !flags[op])) {
      throw new ForbiddenException('Sin permiso para esta accion de transferencias.');
    }
    return true;
  }
}
