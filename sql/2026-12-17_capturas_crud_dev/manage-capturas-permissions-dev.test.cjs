'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assertExact,
  buildExpectedPostimage,
  fingerprint,
  getRollbackScope,
  parseArgs,
  withTransaction,
} = require('./manage-capturas-permissions-dev.cjs');

const sample = {
  schema: { marker: 'schema' },
  frontModule: [{ IDMOD_FRONT: 4 }],
  backendModule: [{ IDMODULO: 9 }],
  frontGroups: [{ IDGRUPMOD_FRONT: 3 }, { IDGRUPMOD_FRONT: 1003 }],
  backendGroups: [{ IDGRUP_MODULO: 3 }, { IDGRUP_MODULO: 1003 }],
  frontGroupModules: [{ IDGRUPMOD_FRONT: 3, IDMOD_FRONT: 4 }, { IDGRUPMOD_FRONT: 1003, IDMOD_FRONT: 4 }],
  backendGroupModules: [{ IDGRUP_MODULO: 3, IDMODULO: 9 }, { IDGRUP_MODULO: 1003, IDMODULO: 9 }],
  frontRoleMappings: [],
  roleTotalMappings: [{ IDROL: 1, IDGRUPMOD_FRONT: 0, ACTIVO: true }],
  cohortUserMappings: [],
  cohortUsers: [],
  frontCrudScope: [],
  legacyPermissions: [],
  candidateUsers: [
    { IDUSUARIO: 3, USERNAME: 'user3', IDROL: 2, ESTATUS: 'ACTIVO', SUC: 'DF02', FRONT_GROUP_ID: 3, BRANCH_EXISTS: true },
    { IDUSUARIO: 1003, USERNAME: 'user1003', IDROL: 2, ESTATUS: 'ACTIVO', SUC: 'DF01', FRONT_GROUP_ID: 3, BRANCH_EXISTS: true },
    { IDUSUARIO: 2003, USERNAME: 'user2003', IDROL: 1002, ESTATUS: 'ACTIVO', SUC: 'DF01', FRONT_GROUP_ID: 1003, BRANCH_EXISTS: true },
    { IDUSUARIO: 3003, USERNAME: 'user3003', IDROL: 1002, ESTATUS: 'ACTIVO', SUC: 'DF04', FRONT_GROUP_ID: 1003, BRANCH_EXISTS: true },
    { IDUSUARIO: 3004, USERNAME: 'user3004', IDROL: 1002, ESTATUS: 'ACTIVO', SUC: 'DF05', FRONT_GROUP_ID: 1003, BRANCH_EXISTS: true },
    { IDUSUARIO: 3005, USERNAME: 'user3005', IDROL: 1002, ESTATUS: 'ACTIVO', SUC: 'DF06', FRONT_GROUP_ID: 1003, BRANCH_EXISTS: true },
    { IDUSUARIO: 29038, USERNAME: 'user29038', IDROL: 2, ESTATUS: 'ACTIVO', SUC: 'DF01', FRONT_GROUP_ID: 3, BRANCH_EXISTS: true },
  ],
  umsModuleRows: [],
  tableCounts: [],
};

test('preflight is default; mutations require explicit action', () => {
  assert.deepEqual(parseArgs([]), { mode: 'preflight' });
  assert.deepEqual(parseArgs(['--preflight']), { mode: 'preflight' });
  assert.deepEqual(parseArgs(['--apply']), { mode: 'apply' });
  assert.throws(() => parseArgs(['--apply', '--rollback', 'x']), /Uso:/);
});

test('postimage adds only two front CRUD rows and seven primary-branch UMS rows', () => {
  const post = buildExpectedPostimage(sample, '2026-12-17T20:15:00');
  assert.equal(post.frontCrudScope.length, 2);
  assert.equal(post.umsModuleRows.length, 7);
  assert.deepEqual(post.frontCrudScope.map((row) => [row.IDGRUPMOD_FRONT, row.IDMOD_FRONT, row.IDMODULO, row.CAN_READ, row.CAN_CREATE, row.CAN_UPDATE, row.CAN_DELETE]), [
    [3, 4, 9, true, true, false, false],
    [1003, 4, 9, true, true, false, false],
  ]);
  assert.equal(post.umsModuleRows.find((row) => row.USUARIO === 'user3').SUC, 'DF02');
  assert.equal(post.umsModuleRows.find((row) => row.USUARIO === 'user3005').SUC, 'DF06');
  assert.equal(sample.frontCrudScope.length, 0);
  assert.equal(sample.umsModuleRows.length, 0);
});

test('ownership proof sees changes in full scope, including FCNR and extra UMS rows', () => {
  const post = buildExpectedPostimage(sample, '2026-12-17T20:15:00');
  const scope = getRollbackScope(post);
  assert.doesNotThrow(() => assertExact(scope, getRollbackScope(post), 'postimage'));

  const changedTime = structuredClone(post);
  changedTime.frontCrudScope[0].FCNR = '2026-12-17T20:15:01';
  assert.throws(() => assertExact(getRollbackScope(changedTime), scope, 'ownership'), /snapshot cambió/);

  const expandedScope = structuredClone(post);
  expandedScope.umsModuleRows.push({ MODULO: 'DAT_CONT_CAPTURA', USUARIO: 'other', SUC: 'DF99', ACTIVO: true, FCNR: '2026-12-17T20:15:00' });
  assert.notEqual(fingerprint(getRollbackScope(expandedScope)), fingerprint(scope));
});

test('failure injected after first simulated insert invokes rollback and leaves no rows', async () => {
  const rows = [];
  const transaction = {
    began: false,
    committed: false,
    rolledBack: false,
    async begin() { this.began = true; },
    async commit() { this.committed = true; },
    async rollback() { this.rolledBack = true; rows.length = 0; },
  };

  await assert.rejects(
    withTransaction(transaction, async () => {
      rows.push('simulated CRUD insert');
      throw new Error('INJECTED_AFTER_FIRST_INSERT');
    }),
    /INJECTED_AFTER_FIRST_INSERT/,
  );
  assert.equal(transaction.began, true);
  assert.equal(transaction.committed, false);
  assert.equal(transaction.rolledBack, true);
  assert.deepEqual(rows, []);
});

test('verificar reversa requiere manifiesto y queda separado de rollback', () => {
  assert.deepEqual(parseArgs(['--verify-rollback', 'manifest.json']), {
    mode: 'verify-rollback', manifestPath: 'manifest.json',
  });
  assert.throws(() => parseArgs(['--verify-rollback']));
  assert.throws(() => parseArgs(['--verify-rollback', 'manifest.json', '--rollback']));
});
