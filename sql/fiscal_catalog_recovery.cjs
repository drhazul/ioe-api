const EXPECTED_DATABASE_IDENTITY = Object.freeze({
  db: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
});

const EXPECTED_CATALOG_ROW = Object.freeze({
  code: 'ADMIN_CATALOGOS_FISCALES',
  name: 'Administración de catálogos fiscales',
  active: true,
  depto: null,
});

const DIAGNOSTIC_WARNING =
  'Solo lectura; este resultado no autoriza DML, una reversa ni modifica apply.json.';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidDatabaseIdentity(identity) {
  return (
    isRecord(identity) &&
    identity.db === EXPECTED_DATABASE_IDENTITY.db &&
    identity.serverName === EXPECTED_DATABASE_IDENTITY.serverName
  );
}

function isValidPreparedRow(row) {
  return (
    isRecord(row) &&
    Number.isSafeInteger(row.id) &&
    row.id > 0 &&
    typeof row.stamp === 'string' &&
    row.stamp.length > 0
  );
}

function isValidPreparedEvidence(evidence) {
  return (
    isRecord(evidence) &&
    isValidDatabaseIdentity(evidence.identity) &&
    typeof evidence.at === 'string' &&
    Number.isFinite(Date.parse(evidence.at)) &&
    isValidPreparedRow(evidence.row)
  );
}

// Prepared evidence alone cannot prove that the transaction committed.
function recoveryState(prepared, current) {
  if (!isValidPreparedRow(prepared)) return 'invalid-evidence';
  if (!Array.isArray(current)) return 'invalid-state';
  if (current.length === 0) return 'not-present';
  if (current.length !== 1) return 'conflict';

  const row = current[0];
  if (!isRecord(row)) return 'conflict';
  return row.id === prepared.id &&
    row.stamp === prepared.stamp &&
    row.code === EXPECTED_CATALOG_ROW.code &&
    row.name === EXPECTED_CATALOG_ROW.name &&
    row.active === EXPECTED_CATALOG_ROW.active &&
    row.depto === EXPECTED_CATALOG_ROW.depto
    ? 'matching-row'
    : 'conflict';
}

function normalizeCount(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'bigint') {
    return value >= 0n ? value.toString() : null;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;

  const normalized = BigInt(value).toString();
  const asNumber = Number(normalized);
  return Number.isSafeInteger(asNumber) ? asNumber : normalized;
}

function isPositiveCount(value) {
  return typeof value === 'string' ? BigInt(value) > 0n : value > 0;
}

function referenceSummary(row, rowStatus) {
  if (rowStatus !== 'matching-row') {
    return { status: 'not-applicable', counts: null };
  }

  const links = normalizeCount(row?.links);
  const grants = normalizeCount(row?.grants);
  if (links === null || grants === null) {
    return { status: 'invalid', counts: null };
  }

  return {
    status: isPositiveCount(links) || isPositiveCount(grants) ? 'present' : 'none',
    counts: { links, grants },
  };
}

function reconcilePreparedEvidence(evidence, identity, snapshotRows) {
  const evidenceStatus = isValidPreparedEvidence(evidence) ? 'valid' : 'invalid';
  const schemaStatus = isValidDatabaseIdentity(identity) ? 'verified' : 'mismatch';
  const rowStatus = recoveryState(evidence?.row, snapshotRows);
  const matchingRow = rowStatus === 'matching-row' ? snapshotRows[0] : null;
  const reference = referenceSummary(matchingRow, rowStatus);

  let state = rowStatus;
  if (evidenceStatus !== 'valid') state = 'invalid-evidence';
  else if (schemaStatus !== 'verified') state = 'invalid-schema';
  else if (reference.status === 'invalid') state = 'invalid-references';

  return {
    evidenceStatus,
    schemaStatus,
    rowStatus,
    referenceStatus: reference.status,
    references: reference.counts,
    state,
    dmlAuthorized: false,
    warning: DIAGNOSTIC_WARNING,
  };
}

module.exports = {
  DIAGNOSTIC_WARNING,
  EXPECTED_CATALOG_ROW,
  EXPECTED_DATABASE_IDENTITY,
  isValidDatabaseIdentity,
  isValidPreparedEvidence,
  recoveryState,
  reconcilePreparedEvidence,
};
