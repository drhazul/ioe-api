import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';

/** Preserve the existing branch gate for the traspasos Front on every JRQ path. */
export async function assertTraspasosBranchScope(
  user: JwtPayload,
  access: Pick<AccessService, 'getUserBranchScope'>,
  db: Pick<DataSource, 'query'>,
): Promise<void> {
  const scope = await access.getUserBranchScope(user, 'DAT_JAA_TRAS');
  if (scope.accesoTotal) return;
  const assigned = [
    ...new Set(
      scope.sucursales
        .map((value) => String(value ?? '').trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  const hasExplicitAssignments = assigned.length > 0;
  const candidates = hasExplicitAssignments
    ? assigned
    : [String(user.suc ?? '').trim().toUpperCase()];
  if (!candidates[0]) {
    throw new ForbiddenException(
      'Usuario sin sucursales autorizadas para traspasos.',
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
    rows.map((row) => String(row.SUC ?? '').trim().toUpperCase()),
  );
  if (!candidates.some((value) => value !== '000' && valid.has(value))) {
    throw new ForbiddenException(
      'Usuario sin sucursales autorizadas válidas para traspasos.',
    );
  }
}
