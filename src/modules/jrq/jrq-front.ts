import { ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { AccessService } from '../access/access.service';
import { getFrontCandidatesForBackend } from '../access/front-backend-catalog';
import { isInsumosFrontCode } from '../access/front-backend-catalog';
import type { JwtPayload } from '../auth/jwt.strategy';

const JRQ_FRONT_CODES = new Set(getFrontCandidatesForBackend('jrq'));

export function resolveJrqFront(value?: unknown): string {
  if (value !== undefined && typeof value !== 'string') {
    throw new ForbiddenException('Front inválido');
  }
  const supplied = typeof value === 'string' ? value.trim() : '';
  const front = supplied ? supplied.toUpperCase() : 'DAT_JAA_CAT';
  if (!JRQ_FRONT_CODES.has(front)) {
    throw new ForbiddenException('Front no autorizado para jerarquías.');
  }
  return front;
}

export async function resolveJrqAuthorization(
  user: JwtPayload,
  frontValue: unknown,
  access: Pick<AccessService, 'getEffectiveCrudPermissions'>,
  manager?: EntityManager,
) {
  const supplied =
    typeof frontValue === 'string' ? frontValue.trim().toUpperCase() : '';
  if (isInsumosFrontCode(supplied)) {
    const parent = await access.getEffectiveCrudPermissions(
      user,
      supplied,
      'traspasos-almacenes',
      true,
      manager,
    );
    return {
      front: supplied,
      // Insumos uses JRQ only to filter/read. CRUD flags must not authorize JRQ writes.
      permissions: {
        ...parent,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      },
    };
  }
  const front = resolveJrqFront(frontValue);
  const permissions = await access.getEffectiveCrudPermissions(
    user,
    front,
    'jrq',
    true,
    manager,
  );
  return { front, permissions };
}
