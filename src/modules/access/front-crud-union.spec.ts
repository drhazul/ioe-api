import { expandFrontCrud, hasUnreconciledInactiveFlags, losesDivergentFrontCrud, unionActiveFrontCrud } from './front-crud-union';

describe('unionActiveFrontCrud', () => {
  it('conserva el mayor permiso activo por Front sin mezclar otros Front ni filas inactivas', () => {
    const flags = (idModFront: number, activo: boolean, canRead: boolean, canCreate: boolean, canUpdate: boolean, canDelete: boolean) =>
      ({ idModFront, activo, canRead, canCreate, canUpdate, canDelete });
    const result = unionActiveFrontCrud([
      flags(1, true, true, true, false, false),
      flags(1, true, true, false, true, false),
      flags(1, false, true, true, true, true),
      flags(2, true, false, false, false, true),
      flags(3, false, true, true, true, true),
    ]);
    expect(result.get(1)).toEqual({ canRead: true, canCreate: true, canUpdate: true, canDelete: false });
    expect(result.get(2)).toEqual({ canRead: false, canCreate: false, canUpdate: false, canDelete: true });
    expect(result.has(3)).toBe(false);
  });

  it('expande todas las banderas a cada Backend y conserva otros Front', () => {
    const read = { canRead: true, canCreate: false, canUpdate: false, canDelete: false, activo: true };
    const all = { canRead: true, canCreate: true, canUpdate: true, canDelete: false, activo: true };
    const original = [{ idModFront: 2, idModulo: 20, ...read }, { idModFront: 1, idModulo: 10, ...read }];
    expect(expandFrontCrud(original, 1, [10, 11], all)).toEqual([
      original[0], { idModFront: 1, idModulo: 10, ...all }, { idModFront: 1, idModulo: 11, ...all },
    ]);
    expect(original[1]).toMatchObject(read);
  });

  it('al añadir una relación Backend propaga el máximo ya concedido al Front completo', () => {
    const previous = { idModFront: 1, idModulo: 10, activo: true, canRead: true, canCreate: true, canUpdate: true, canDelete: false };
    const requested = { canRead: true, canCreate: false, canUpdate: false, canDelete: false, activo: true };
    expect(expandFrontCrud([previous], 1, [10, 11], requested)).toEqual([
      { ...previous },
      { ...previous, idModulo: 11 },
    ]);
  });

  it('permite revocar una bandera uniformemente cuando el mapa Backend ya está completo', () => {
    const previous = [10, 11].map((idModulo) => ({
      idModFront: 1, idModulo, activo: true, canRead: true, canCreate: true, canUpdate: false, canDelete: false,
    }));
    const requested = { canRead: true, canCreate: false, canUpdate: false, canDelete: false, activo: true };
    expect(expandFrontCrud(previous, 1, [10, 11], requested).every((row) => !row.canCreate)).toBe(true);
  });

  it('rechaza relaciones incompletas, duplicadas o sin conciliar', () => {
    const row = { idModFront: 1, idModulo: 10, canRead: true, canCreate: false, canUpdate: false, canDelete: false, activo: true };
    expect(() => expandFrontCrud([row], 1, [11], row)).toThrow('no conciliadas');
    expect(() => expandFrontCrud([row], 1, [10, 10], row)).toThrow('inválidas');
    expect(() => expandFrontCrud([row], 1, [], row)).toThrow('inválidas');
  });

  it('detecta flags latentes adicionales sin mezclar Front ni bloquear filas exclusivamente inactivas', () => {
    const active = { idModFront: 1, activo: true, canRead: true, canCreate: false, canUpdate: false, canDelete: false };
    const latent = { ...active, activo: false, canCreate: true };
    expect(hasUnreconciledInactiveFlags([active, latent], 1)).toBe(true);
    expect(hasUnreconciledInactiveFlags([latent], 1)).toBe(false);
    expect(hasUnreconciledInactiveFlags([active, { ...latent, idModFront: 2 }], 1)).toBe(false);
    expect(hasUnreconciledInactiveFlags([active, { ...active, activo: false }], 1)).toBe(false);
  });

  it('impide perder máximos en conciliación divergente y permite revocar luego de conciliar', () => {
    const a = { idModFront: 1, activo: true, canRead: true, canCreate: true, canUpdate: false, canDelete: false };
    const b = { ...a, canCreate: false, canUpdate: true };
    expect(losesDivergentFrontCrud([a, b], 1, { ...a, canCreate: false })).toBe(true);
    expect(losesDivergentFrontCrud([a, b], 1, { ...a, canUpdate: true })).toBe(false);
    expect(losesDivergentFrontCrud([a, b], 1, { ...a, canCreate: true, canUpdate: true, activo: false })).toBe(false);
    expect(losesDivergentFrontCrud([a, b], 1, { ...a, canCreate: false, canUpdate: true, activo: false })).toBe(true);
    expect(losesDivergentFrontCrud([a, a], 1, { ...a, canCreate: false })).toBe(false);
    expect(losesDivergentFrontCrud([a, { ...b, idModFront: 2 }], 1, { ...a, canCreate: false })).toBe(false);
  });
});
