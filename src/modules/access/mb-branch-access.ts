import { ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { JwtPayload } from '../auth/jwt.strategy';
import { AccessService } from './access.service';
import { isInsumosFrontCode } from './front-backend-catalog';

type Module = 'datmb51' | 'datmb52';
type Write = 'canCreate' | 'canUpdate' | 'canDelete';

@Injectable()
export class MbBranchAccess {
  constructor(
    private readonly access: AccessService,
    private readonly db: DataSource,
  ) {}

  async resolve(
    user: JwtPayload,
    backend: Module,
    write?: Write,
    frontOverride?: string,
  ) {
    const supplied = String(frontOverride ?? '')
      .trim()
      .toUpperCase();
    const insumosRead =
      backend === 'datmb52' && !write && isInsumosFrontCode(supplied);
    if (supplied && supplied !== 'DAT_JAA_MB52' && !insumosRead) {
      throw new ForbiddenException(
        'Front no autorizado para consulta de inventario.',
      );
    }
    const front = insumosRead
      ? supplied
      : backend === 'datmb51'
        ? 'DAT_JAA_MB51'
        : 'DAT_JAA_MB52';
    const authorizationBackend = insumosRead ? 'traspasos-almacenes' : backend;
    const flags = await this.access.getEffectiveCrudPermissions(
      user,
      front,
      authorizationBackend,
      true,
    );
    if (!flags.canRead || (write && !flags[write])) {
      throw new ForbiddenException(
        'Sin permiso para esta operacion de inventario.',
      );
    }
    const scope = await this.access.getUserBranchScope(user, front);
    if (scope.accesoTotal) return null;
    const list = scope.sucursales.length ? scope.sucursales : [user.suc ?? ''];
    const branches = list
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s && s !== '000' && !s.includes(','));
    if (!branches.length)
      throw new ForbiddenException('Sin sucursales autorizadas.');
    return branches;
  }

  select(scope: string[] | null, requested: string[] = []) {
    const selected = requested
      .map((s) =>
        String(s ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean);
    if (
      selected.some((s) => s.includes(',') || (scope && !scope.includes(s)))
    ) {
      throw new ForbiddenException('Sucursal fuera de alcance.');
    }
    return selected.length ? [...new Set(selected)] : (scope ?? []);
  }

  check(scope: string[] | null, value: unknown) {
    const suc = String(value ?? '')
      .trim()
      .toUpperCase();
    if (scope && (!suc || !scope.includes(suc)))
      throw new ForbiddenException('Sucursal fuera de alcance.');
  }

  async catalog(user: JwtPayload, backend: Module) {
    const branches = await this.resolve(user, backend);
    const condition = branches
      ? 'AND SUC IN (' + branches.map((_, i) => '@' + i).join(',') + ')'
      : '';
    return this.db.query(
      `SELECT LTRIM(RTRIM(SUC)) SUC, [DESC] FROM dbo.DAT_SUC WHERE LTRIM(RTRIM(SUC)) <> '' ${condition} ORDER BY SUC`,
      branches ?? [],
    );
  }
}
