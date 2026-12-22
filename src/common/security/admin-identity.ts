type AdminIdentity = {
  roleId?: unknown;
  nivel?: unknown;
};

function parseIds(...values: Array<string | undefined>): number[] {
  const ids: number[] = [];
  for (const value of values) {
    for (const part of (value ?? '').split(',')) {
      const token = part.trim();
      if (!token) continue;
      const id = Number(token);
      if (Number.isFinite(id)) ids.push(id);
    }
  }
  return ids;
}

export function parseIdentityNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : Number.NaN;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value.trim())) return Number.NaN;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

export function isAdminIdentity(identity?: unknown): boolean {
  if (identity == null || typeof identity !== 'object') return false;
  const user = identity as AdminIdentity;
  const roleId = parseIdentityNumber(user.roleId);
  const nivel = parseIdentityNumber(user.nivel);
  const roles = parseIds(process.env.ADMIN_ROLE_IDS, process.env.ADMIN_ROLE_ID);
  const niveles = parseIds(
    process.env.ADMIN_NIVELES,
    process.env.ADMIN_NIVEL,
  );

  return (roles.length ? roles : [0]).includes(roleId) || niveles.includes(nivel);
}
