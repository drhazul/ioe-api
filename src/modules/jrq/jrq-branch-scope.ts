import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { isInsumosFrontCode } from '../access/front-backend-catalog';

/** Preserve the existing branch gate for the traspasos Front on every JRQ path. */
export async function assertTraspasosBranchScope(
  user: JwtPayload,
  access: Pick<AccessService, 'getUserBranchScope'>,
  db: Pick<DataSource, 'query'>,
  frontCode = 'DAT_JAA_TRAS',
): Promise<void> {
  if (frontCode !== 'DAT_JAA_TRAS' && !isInsumosFrontCode(frontCode)) {
    throw new ForbiddenException('Front no autorizado para jerarquías.');
  }
  const scope = await access.getUserBranchScope(user, frontCode);
  if (scope.accesoTotal) return;
  const assigned = [
    ...new Set(
      scope.sucursales
        .map((value) =>
          String(value ?? '')
            .trim()
            .toUpperCase(),
        )
        .filter(Boolean),
    ),
  ];
  const hasExplicitAssignments = assigned.length > 0;
  const candidates = hasExplicitAssignments
    ? assigned
    : [
        String(user.suc ?? '')
          .trim()
          .toUpperCase(),
      ];
  if (!candidates[0]) {
    throw new ForbiddenException(
      frontCode === 'DAT_JAA_TRAS'
        ? 'Usuario sin sucursales autorizadas para traspasos.'
        : 'Usuario sin sucursales autorizadas para el módulo.',
    );
  }
  const placeholders = candidates.map((_, index) => `@${index}`);
  const rows = (await db.query(
    `SELECT DISTINCT UPPER(LTRIM(RTRIM(SUC))) AS SUC
     FROM dbo.DAT_SUC
     WHERE LTRIM(RTRIM(ISNULL(SUC, ''))) NOT IN ('', '000')
       AND UPPER(LTRIM(RTRIM(SUC))) IN (${placeholders.join(', ')})`,
    candidates,
  )) as Array<{ SUC?: unknown }>;
  const valid = new Set(
    rows.map((row) =>
      String(row.SUC ?? '')
        .trim()
        .toUpperCase(),
    ),
  );
  if (!candidates.some((value) => value !== '000' && valid.has(value))) {
    throw new ForbiddenException(
      frontCode === 'DAT_JAA_TRAS'
        ? 'Usuario sin sucursales autorizadas válidas para traspasos.'
        : 'Usuario sin sucursales autorizadas válidas para el módulo.',
    );
  }
}
