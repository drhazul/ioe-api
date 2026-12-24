import { ForbiddenException, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { getFrontCandidatesForBackend } from '../access/front-backend-catalog';
import { isInsumosFrontCode } from '../access/front-backend-catalog';
import type { JwtPayload } from '../auth/jwt.strategy';

type Operation = 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete';
const DATART_FRONT_CODES = new Set(getFrontCandidatesForBackend('datart'));

@Injectable()
export class DatArtAccess {
  constructor(private readonly access: AccessService) {}

  async resolve(
    user: JwtPayload,
    operation: Operation,
  ): Promise<string[] | null> {
    return this.resolveForFront(user, 'DAT_JAA_CAT', operation);
  }

  async resolveForFront(
    user: JwtPayload,
    front: string,
    operation: Operation,
  ): Promise<string[] | null> {
    const frontCode = front.trim().toUpperCase();
    const insumosRead =
      operation === 'canRead' && isInsumosFrontCode(frontCode);
    if (!DATART_FRONT_CODES.has(frontCode) && !insumosRead) {
      throw new ForbiddenException(
        'Módulo u operación de artículos no autorizado.',
      );
    }
    const backend = insumosRead ? 'traspasos-almacenes' : 'datart';
    const permissions = await this.access.getEffectiveCrudPermissions(
      user,
      frontCode,
      backend,
      true,
    );
    if (!permissions[operation]) {
      throw new ForbiddenException(
        'Sin permiso para esta operación de artículos.',
      );
    }
    const scope = await this.access.getUserBranchScope(user, frontCode);
    if (scope.accesoTotal) return null;
    const explicitlyAssigned = scope.sucursales.length > 0;
    const source = explicitlyAssigned ? scope.sucursales : [user.suc ?? ''];
    const branches = [
      ...new Set(
        source
          .map((s) => s.trim().toUpperCase())
          .filter(
            (s) => s && (explicitlyAssigned || s !== '000') && !s.includes(','),
          ),
      ),
    ];
    if (!branches.length)
      throw new ForbiddenException('Sin sucursales autorizadas.');
    return branches;
  }

  assertBranch(scope: string[] | null, value: unknown): void {
    const branch = typeof value === 'string' ? value.trim().toUpperCase() : '';
    if (!branch || branch.includes(',') || (scope && !scope.includes(branch))) {
      throw new ForbiddenException('Sucursal fuera de alcance.');
    }
  }

  /** Valida el lote completo antes de insertar staging o ejecutar el SP.
   * Las filas sin SUC siguen su tratamiento INVALIDO_UK del procedimiento. */
  assertBatchBranches(
    scope: string[] | null,
    rows: readonly { SUC: unknown }[],
  ): void {
    for (const row of rows) {
      if (row.SUC == null || (typeof row.SUC === 'string' && !row.SUC.trim()))
        continue;
      this.assertBranch(scope, row.SUC);
    }
  }
}
