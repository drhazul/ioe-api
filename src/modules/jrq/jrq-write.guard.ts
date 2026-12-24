import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { assertTraspasosBranchScope } from './jrq-branch-scope';
import { resolveJrqAuthorization } from './jrq-front';
import { isInsumosFrontCode } from '../access/front-backend-catalog';

@Injectable()
export class JrqWriteGuard implements CanActivate {
  constructor(
    private readonly access: AccessService,
    private readonly db: DataSource,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const { user, method, query } = ctx.switchToHttp().getRequest();
    // Legacy callers without Front context remain on DAT_JAA_CAT. Contextual callers
    // must name a Front mapped to JRQ, and its effective maximum flags govern request.
    const { front, permissions: flags } = await resolveJrqAuthorization(
      user as JwtPayload,
      query?.front,
      this.access,
    );
    const operation = {
      POST: 'canCreate',
      PATCH: 'canUpdate',
      DELETE: 'canDelete',
    }[String(method).toUpperCase()] as
      | 'canCreate'
      | 'canUpdate'
      | 'canDelete'
      | undefined;
    if (
      isInsumosFrontCode(front) &&
      !['GET', 'HEAD'].includes(String(method).toUpperCase())
    ) {
      throw new ForbiddenException('Insumos no puede modificar jerarquías.');
    }
    if (method === 'GET' || method === 'HEAD') {
      if (flags.canRead) {
        if (front === 'DAT_JAA_TRAS' || isInsumosFrontCode(front)) {
          await assertTraspasosBranchScope(
            user as JwtPayload,
            this.access,
            this.db,
            front,
          );
        }
        return true;
      }
      throw new ForbiddenException('Sin permiso para consultar jerarquias');
    }
    if (operation && flags[operation]) {
      if (front === 'DAT_JAA_TRAS' || isInsumosFrontCode(front)) {
        await assertTraspasosBranchScope(
          user as JwtPayload,
          this.access,
          this.db,
          front,
        );
      }
      return true;
    }
    throw new ForbiddenException('Sin permiso para modificar jerarquias');
  }
}
