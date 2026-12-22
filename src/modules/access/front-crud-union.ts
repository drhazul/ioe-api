export type CrudFlags = {
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
};

export type CrudGrant = CrudFlags & {
  idModFront: number;
  activo: boolean;
};

/** Combina solo concesiones activas del mismo grupo y Front. */
export function unionActiveFrontCrud(grants: readonly CrudGrant[]): Map<number, CrudFlags> {
  const result = new Map<number, CrudFlags>();
  for (const grant of grants) {
    if (!grant.activo) continue;
    const previous = result.get(grant.idModFront) ?? {
      canRead: false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    };
    result.set(grant.idModFront, {
      canRead: previous.canRead || grant.canRead,
      canCreate: previous.canCreate || grant.canCreate,
      canUpdate: previous.canUpdate || grant.canUpdate,
      canDelete: previous.canDelete || grant.canDelete,
    });
  }
  return result;
}

export function hasUnreconciledInactiveFlags(grants: readonly CrudGrant[], idModFront: number): boolean {
  const relevant = grants.filter((grant) => grant.idModFront === idModFront);
  const active = relevant.filter((grant) => grant.activo);
  if (!active.length) return false;
  const union = unionActiveFrontCrud(active).get(idModFront)!;
  return relevant.some((grant) => !grant.activo && (
    (grant.canRead && !union.canRead) || (grant.canCreate && !union.canCreate) ||
    (grant.canUpdate && !union.canUpdate) || (grant.canDelete && !union.canDelete)
  ));
}

/** Evita reducir permisos durante la conciliación de Backend divergentes. */
export function losesDivergentFrontCrud(grants: readonly CrudGrant[], idModFront: number, desired: CrudFlags & { activo: boolean }): boolean {
  const active = grants.filter((grant) => grant.idModFront === idModFront && grant.activo);
  if (active.length < 2) return false;
  const keys: Array<keyof CrudFlags> = ['canRead', 'canCreate', 'canUpdate', 'canDelete'];
  const divergent = keys.some((key) => active.some((grant) => grant[key] !== active[0][key]));
  // Deactivation is valid when the inactive replacement still carries every
  // active flag. Prevent only a reduction of the stored maximum.
  return divergent && keys.some((key) => active.some((grant) => grant[key]) && !desired[key]);
}

/** Prepara la expansión de un Front sin modificar permisos de otros Front. */
export function expandFrontCrud<T extends CrudGrant & { idModulo: number }>(
  current: readonly T[],
  idModFront: number,
  backendIds: readonly number[],
  flags: CrudFlags & { activo: boolean },
): Array<CrudGrant & { idModulo: number }> {
  const ids = new Set(backendIds);
  if (!Number.isSafeInteger(idModFront) || idModFront <= 0 || !ids.size ||
      [...ids].some((id) => !Number.isSafeInteger(id) || id <= 0) || ids.size !== backendIds.length) {
    throw new Error('Relaciones Front/Backend inválidas');
  }
  if (current.some((row) => row.idModFront === idModFront && !ids.has(row.idModulo))) {
    throw new Error('Existen relaciones no conciliadas para este Front');
  }
  const existing = current.filter((row) => row.idModFront === idModFront);
  const mappingChanged = existing.length !== ids.size || existing.some((row) => !ids.has(row.idModulo));
  const previousMaximum = mappingChanged ? unionActiveFrontCrud(existing).get(idModFront) : undefined;
  const inherited = previousMaximum ? {
    canRead: flags.canRead || previousMaximum.canRead,
    canCreate: flags.canCreate || previousMaximum.canCreate,
    canUpdate: flags.canUpdate || previousMaximum.canUpdate,
    canDelete: flags.canDelete || previousMaximum.canDelete,
    activo: flags.activo || existing.some((row) => row.activo),
  } : flags;
  return [
    ...current.filter((row) => row.idModFront !== idModFront),
    ...[...ids].map((idModulo) => ({
      idModFront, idModulo, activo: inherited.activo, canRead: inherited.canRead,
      canCreate: inherited.canCreate, canUpdate: inherited.canUpdate, canDelete: inherited.canDelete,
    })),
  ];
}
