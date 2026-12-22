const test = require('node:test');
const assert = require('node:assert/strict');

const {
  assertFcnrScaleZero,
  assertAppliedSnapshot,
  assertRollbackSnapshot,
  assertRollbackIntent,
  rollbackRecoveryState,
  normalizeSavedPreflight,
  expectedAppliedSnapshot,
  expectedTransactionProbeSnapshot,
  assertTransactionProbeSnapshot,
  snapshotsEqual,
} = require('./2026-12-20_mod_ventas_legacy_delete_preserve_dev.cjs');

function preflightSnapshot() {
  return {
    identity: {
      serverName: 'dd7842d7ba7e',
      databaseName: 'IOEDESARROLLO',
      state: 'ONLINE',
      isReadOnly: false,
    },
    inspectedAt: '2026-12-20T10:00:00.000Z',
    front: { id: 22012, code: 'MOD_VENTAS', active: true },
    backend: { id: 2006, code: 'MOD_VENTAS', active: true },
    groups: [
      { id: 13008, name: 'JEFE VENTAS', active: true },
      { id: 13010, name: 'VENTAS - EDICIÓN DE PROYECCIONES', active: true },
    ],
    links: [
      { groupId: 13008, frontId: 22012 },
      { groupId: 13010, frontId: 22012 },
    ],
    permissions: [
      {
        groupId: 13008,
        frontId: 22012,
        backendId: 2006,
        canRead: true,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
        active: true,
        stamp: '2026-12-12T00:49:03',
      },
      {
        groupId: 13010,
        frontId: 22012,
        backendId: 2006,
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: false,
        active: true,
        stamp: '2026-12-12T00:49:03',
      },
    ],
    legacy: [
      {
        roleId: 15011,
        legacyGroupId: 3003,
        backendId: 2006,
        backendCode: 'MOD_VENTAS',
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: true,
        active: true,
      },
    ],
    audience: [
      { groupId: 13008, users: 8, role15011Users: 1, otherRoleUsers: 7 },
      { groupId: 13010, users: 1, role15011Users: 1, otherRoleUsers: 0 },
    ],
    ums: { totalRows: 22, activeRows: 22, users: 2, branches: 11 },
    schema: { hasExpectedKey: true, fcnrType: 'datetime2', fcnrScale: 0, triggers: [] },
  };
}

test('FCNR guard accepts only datetime2 scale zero', () => {
  assert.doesNotThrow(() => assertFcnrScaleZero({ fcnrType: 'datetime2', fcnrScale: 0 }));
  assert.throws(() => assertFcnrScaleZero({ fcnrType: 'datetime2', fcnrScale: 7 }), /datetime2\(0\)/);
  assert.throws(() => assertFcnrScaleZero({ fcnrType: 'datetime', fcnrScale: 3 }), /datetime2\(0\)/);
  assert.throws(() => assertFcnrScaleZero({ fcnrType: 'datetime2' }), /datetime2\(0\)/);
});

test('apply comparison allows only target D flag and FCNR stamp to change', () => {
  const before = preflightSnapshot();
  const stamp = '2026-12-20T10:16:36';
  const applied = expectedAppliedSnapshot(before, stamp);
  applied.inspectedAt = '2026-12-20T10:01:00.000Z';
  assert.doesNotThrow(() => assertAppliedSnapshot(applied, before, stamp, 'unexpected'));

  for (const mutate of [
    (snapshot) => { snapshot.groups[0].name = 'changed'; },
    (snapshot) => { snapshot.links.pop(); },
    (snapshot) => { snapshot.legacy[0].canDelete = false; },
    (snapshot) => { snapshot.audience[1].users = 2; },
    (snapshot) => { snapshot.ums.activeRows = 21; },
    (snapshot) => { snapshot.schema.fcnrScale = 7; },
  ]) {
    const changed = structuredClone(applied);
    mutate(changed);
    assert.throws(() => assertAppliedSnapshot(changed, before, stamp, 'full snapshot mismatch'));
  }
});

test('rollback comparison requires complete preflight, including exact stamp precision', () => {
  const before = preflightSnapshot();
  const restored = structuredClone(before);
  restored.inspectedAt = '2026-12-20T10:05:00.000Z';
  assert.doesNotThrow(() => assertRollbackSnapshot(restored, before, 'unexpected'));

  const rounded = structuredClone(restored);
  rounded.permissions[1].stamp = '2026-12-12T00:49:03.001';
  assert.throws(() => assertRollbackSnapshot(rounded, before, 'stamp mismatch'));

  const changedAudience = structuredClone(restored);
  changedAudience.audience[1].users = 2;
  assert.throws(() => assertRollbackSnapshot(changedAudience, before, 'audience mismatch'));
});

test('transaction rollback probe toggles only target D and stamp for either persisted D state', () => {
  const before = preflightSnapshot();
  const probeStamp = '2026-12-20T10:30:00';
  const transientGrant = expectedTransactionProbeSnapshot(before, probeStamp);
  assert.equal(Number(transientGrant.permissions[1].canDelete), 1);
  assert.equal(transientGrant.permissions[1].stamp, probeStamp);
  assert.doesNotThrow(() => assertTransactionProbeSnapshot(transientGrant, before, probeStamp, 'mismatch'));

  const persistedGrant = expectedAppliedSnapshot(before, '2026-12-20T10:16:36');
  const transientRevoke = expectedTransactionProbeSnapshot(persistedGrant, probeStamp);
  assert.equal(Number(transientRevoke.permissions[1].canDelete), 0);
  assert.equal(transientRevoke.permissions[1].stamp, probeStamp);
  assert.equal(Number(persistedGrant.permissions[1].canDelete), 1);
  assert.equal(persistedGrant.permissions[1].stamp, '2026-12-20T10:16:36');

  const unexpected = structuredClone(transientRevoke);
  unexpected.audience[1].users = 2;
  assert.throws(() => assertTransactionProbeSnapshot(unexpected, persistedGrant, probeStamp, 'full snapshot mismatch'));
  assert.throws(() => expectedTransactionProbeSnapshot(before, 'invalid'), /sello inválido/);
});

test('rollback intent binds applied stamp and complete preflight snapshot', () => {
  const before = preflightSnapshot();
  const applied = { stamp: '2026-12-20T10:16:36', beforeStamp: '2026-12-12T00:49:03' };
  const intent = {
    intendedAt: '2026-12-20T10:20:00.000Z',
    appliedStamp: applied.stamp,
    restoreStamp: applied.beforeStamp,
    beforeSnapshot: structuredClone(before),
  };
  assert.doesNotThrow(() => assertRollbackIntent(intent, applied, before));

  const tampered = structuredClone(intent);
  tampered.beforeSnapshot.groups[0].name = 'changed';
  assert.throws(() => assertRollbackIntent(tampered, applied, before), /preflight/);
  assert.throws(() => assertRollbackIntent({ ...intent, appliedStamp: '2026-12-20T10:16:37' }, applied, before), /intent/);
});

test('rollback recovery accepts only exact preflight after commit and detects unapplied intent', () => {
  const before = preflightSnapshot();
  const stamp = '2026-12-20T10:16:36';
  const applied = expectedAppliedSnapshot(before, stamp);
  assert.equal(rollbackRecoveryState(before, before, stamp), 'rolled-back');
  assert.equal(rollbackRecoveryState(applied, before, stamp), 'still-applied');

  const drifted = structuredClone(before);
  drifted.groups[1].name = 'changed';
  assert.throws(() => rollbackRecoveryState(drifted, before, stamp), /snapshot completo/);
});

test('legacy preflight is reusable only when live schema proves datetime2(0)', () => {
  const legacy = preflightSnapshot();
  delete legacy.schema.fcnrScale;
  const live = preflightSnapshot();

  const normalized = normalizeSavedPreflight(legacy, live);
  assert.equal(normalized.schema.fcnrScale, 0);
  assert.equal(snapshotsEqual(normalized, live), true);

  const fractional = structuredClone(legacy);
  fractional.permissions[1].stamp += '.123';
  assert.throws(() => normalizeSavedPreflight(fractional, live), /escala FCNR 0/);

  const wrongLiveScale = structuredClone(live);
  wrongLiveScale.schema.fcnrScale = 7;
  assert.throws(() => normalizeSavedPreflight(legacy, wrongLiveScale), /escala FCNR 0/);
});
