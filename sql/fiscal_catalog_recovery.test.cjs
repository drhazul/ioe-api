const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  EXPECTED_DATABASE_IDENTITY,
  isValidPreparedEvidence,
  recoveryState,
  reconcilePreparedEvidence,
} = require('./fiscal_catalog_recovery.cjs');

const prepared = {
  identity: { ...EXPECTED_DATABASE_IDENTITY },
  at: '2026-12-20T12:00:00.000Z',
  row: { id: 42, stamp: '2026-12-20T12:00:00' },
};
const row = {
  ...prepared.row,
  code: 'ADMIN_CATALOGOS_FISCALES',
  name: 'Administración de catálogos fiscales',
  active: true,
  depto: null,
  links: 0,
  grants: 0,
};

test('prepared evidence validates expected database identity and row token', () => {
  assert.equal(isValidPreparedEvidence(prepared), true);
  assert.equal(
    isValidPreparedEvidence({ ...prepared, row: { id: 0, stamp: '' } }),
    false,
  );
  assert.equal(
    isValidPreparedEvidence({
      ...prepared,
      identity: { ...prepared.identity, db: 'IOELOCAL' },
    }),
    false,
  );
});

test('valid prepared evidence with absent row reports not-present', () => {
  const result = reconcilePreparedEvidence(
    prepared,
    EXPECTED_DATABASE_IDENTITY,
    [],
  );

  assert.equal(result.evidenceStatus, 'valid');
  assert.equal(result.schemaStatus, 'verified');
  assert.equal(result.rowStatus, 'not-present');
  assert.equal(result.state, 'not-present');
  assert.equal(result.referenceStatus, 'not-applicable');
  assert.equal(result.dmlAuthorized, false);
});

test('matching persisted row reports reference counts', () => {
  const result = reconcilePreparedEvidence(
    prepared,
    EXPECTED_DATABASE_IDENTITY,
    [row],
  );

  assert.equal(result.rowStatus, 'matching-row');
  assert.equal(result.referenceStatus, 'none');
  assert.deepEqual(result.references, { links: 0, grants: 0 });
  assert.equal(result.dmlAuthorized, false);
});

test('changed and multiple rows report conflict', () => {
  assert.equal(
    recoveryState(prepared.row, [{ ...row, name: 'Otro catálogo' }]),
    'conflict',
  );
  assert.equal(recoveryState(prepared.row, [row, row]), 'conflict');
  assert.equal(
    reconcilePreparedEvidence(prepared, EXPECTED_DATABASE_IDENTITY, [row, row])
      .dmlAuthorized,
    false,
  );
});

test('present references are surfaced without implying reversibility', () => {
  const result = reconcilePreparedEvidence(
    prepared,
    EXPECTED_DATABASE_IDENTITY,
    [{ ...row, links: 2, grants: '1' }],
  );

  assert.equal(result.rowStatus, 'matching-row');
  assert.equal(result.referenceStatus, 'present');
  assert.deepEqual(result.references, { links: 2, grants: 1 });
  assert.equal(result.dmlAuthorized, false);
});

test('invalid evidence and schema identity remain diagnostic-only', () => {
  const invalidEvidence = reconcilePreparedEvidence(
    { ...prepared, row: null },
    EXPECTED_DATABASE_IDENTITY,
    [row],
  );
  const invalidSchema = reconcilePreparedEvidence(prepared, { db: 'IOELOCAL' }, [row]);

  assert.equal(invalidEvidence.evidenceStatus, 'invalid');
  assert.equal(invalidEvidence.state, 'invalid-evidence');
  assert.equal(invalidSchema.schemaStatus, 'mismatch');
  assert.equal(invalidSchema.state, 'invalid-schema');
  assert.equal(invalidEvidence.dmlAuthorized, false);
  assert.equal(invalidSchema.dmlAuthorized, false);
});

test('reconciler import does not read files or load environment/SQL drivers', () => {
  const reconcilerPath = path.join(__dirname, 'fiscal_catalog_reconcile_dev.cjs');
  const script = `
    const Module = require('node:module');
    const fs = require('node:fs');
    const originalLoad = Module._load;
    const originalReadFileSync = fs.readFileSync;
    Module._load = function (request, parent, isMain) {
      if (request === 'dotenv' || request === 'mssql') {
        throw new Error('driver or dotenv loaded during import');
      }
      return originalLoad.call(this, request, parent, isMain);
    };
    fs.readFileSync = function (file, ...args) {
      const name = String(file).toLowerCase();
      if (name.endsWith('.env') || name.includes('fiscal_catalog_dev')) {
        throw new Error('runtime data read during import');
      }
      return originalReadFileSync.call(this, file, ...args);
    };
    const reconciler = require(${JSON.stringify(reconcilerPath)});
    if (typeof reconciler.main !== 'function') throw new Error('main export missing');
  `;
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('console snapshot keeps row and reference counts in one read-only query', () => {
  const { SNAPSHOT_QUERY } = require('./fiscal_catalog_reconcile_dev.cjs');

  assert.match(SNAPSHOT_QUERY, /^\s*SELECT\b/i);
  assert.match(SNAPSHOT_QUERY, /GRUPMOD_FRONT_MOD/);
  assert.match(SNAPSHOT_QUERY, /GRUPMOD_FRONT_PERM/);
  assert.doesNotMatch(
    SNAPSHOT_QUERY,
    /\b(INSERT|UPDATE|DELETE|MERGE|EXEC|DROP|ALTER|CREATE|TRUNCATE)\b/i,
  );
});

test('migration runner continues to allow only preflight and ensayo', () => {
  const runnerPath = path.join(__dirname, '2026-12-20_fiscal_catalog_dev.cjs');
  const source = fs.readFileSync(runnerPath, 'utf8');

  assert.match(
    source,
    /if\s*\(!\['preflight',\s*'ensayo'\]\.includes\(mode\)\)/,
  );
});

