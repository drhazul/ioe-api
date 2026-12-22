const fs = require('node:fs');
const path = require('node:path');

const EDIT_GROUP_NAME = 'VENTAS - EDICIÓN DE PROYECCIONES';

function evidenceError(message) {
  const error = new Error(message);
  error.code = 'ROLLBACK_EVIDENCE';
  return error;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw evidenceError(
        `Required rollback evidence is missing: ${path.basename(file)}.`,
      );
    }
    throw evidenceError(
      `Required rollback evidence is invalid: ${path.basename(file)}.`,
    );
  }
}

function isRunId(value) {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

function isPositiveSqlId(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}

function hasExactPostflight(record) {
  const state = record.postflight;
  if (
    !state ||
    state.tableExists !== true ||
    state.groupExists !== true ||
    state.editGroupName !== EDIT_GROUP_NAME ||
    state.editGroupActive !== true ||
    !isPositiveSqlId(state.editGroupId) ||
    state.tablePermissionRows !== 2 ||
    state.editGroupFrontModuleRows !== 1 ||
    state.editGroupRoleEnrollmentRows !== 0 ||
    state.editGroupUserEnrollmentRows !== 1 ||
    state.editGroupPermissionRows !== 1 ||
    !Array.isArray(state.permissionRows) ||
    !Array.isArray(state.effectivePermissions)
  ) {
    return false;
  }

  const [readPermission, editPermission] = [...state.permissionRows].sort(
    (left, right) => left.IDGRUPMOD_FRONT - right.IDGRUPMOD_FRONT,
  );
  const [user5001, freddy] = state.effectivePermissions;
  const expectedRead = {
    IDGRUPMOD_FRONT: 13008,
    IDMOD_FRONT: readPermission?.IDMOD_FRONT,
    IDMODULO: readPermission?.IDMODULO,
    CAN_READ: 1,
    CAN_CREATE: 0,
    CAN_UPDATE: 0,
    CAN_DELETE: 0,
    ACTIVO: 1,
  };
  const expectedEdit = {
    IDGRUPMOD_FRONT: state.editGroupId,
    IDMOD_FRONT: readPermission?.IDMOD_FRONT,
    IDMODULO: readPermission?.IDMODULO,
    CAN_READ: 1,
    CAN_CREATE: 1,
    CAN_UPDATE: 1,
    CAN_DELETE: 0,
    ACTIVO: 1,
  };
  return (
    state.permissionRows.length === 2 &&
    state.editGroupId !== 13008 &&
    isPositiveSqlId(readPermission?.IDMOD_FRONT) &&
    isPositiveSqlId(readPermission?.IDMODULO) &&
    JSON.stringify(readPermission) === JSON.stringify(expectedRead) &&
    JSON.stringify(editPermission) === JSON.stringify(expectedEdit) &&
    user5001?.USERNAME === '5001' &&
    user5001.canRead === 1 &&
    user5001.canCreate === 0 &&
    user5001.canUpdate === 0 &&
    user5001.canDelete === 0 &&
    freddy?.USERNAME === 'freddymh06' &&
    freddy.canRead === 1 &&
    freddy.canCreate === 1 &&
    freddy.canUpdate === 1 &&
    freddy.canDelete === 0 &&
    state.activeBranchRows?.['5001'] === 11 &&
    state.activeBranchRows?.freddymh06 === 11
  );
}

function validateApplyEvidence(manifest, postflight, target) {
  const validApplyRecord = (record) =>
    record &&
    record.schemaVersion === 1 &&
    record.status === 'APPLIED' &&
    record.action === '--apply' &&
    isRunId(record.runId) &&
    record.target?.server === target.server &&
    record.target?.database === target.database &&
    record.target?.tunnelPort === target.tunnelPort &&
    record.preflight?.tableExists === false &&
    record.preflight?.groupExists === false &&
    record.preflight?.groupCount === 0 &&
    record.preflight?.groupName === EDIT_GROUP_NAME &&
    record.preflight?.identity?.server_name === target.server &&
    record.preflight?.identity?.database_name === target.database &&
    record.preflight?.identity?.state_desc === 'ONLINE' &&
    record.preflight?.identity?.is_read_only === false &&
    record.backup?.backupVerified === true &&
    hasExactPostflight(record) &&
    record.ownership?.tableCreatedByApply === true &&
    record.ownership?.groupCreatedByApply === true &&
    record.ownership?.readPermissionCreatedByApply === true;

  if (
    !validApplyRecord(manifest) ||
    !validApplyRecord(postflight) ||
    manifest.runId !== postflight.runId ||
    manifest.postflight.editGroupId !== postflight.postflight.editGroupId ||
    JSON.stringify(manifest.postflight) !==
      JSON.stringify(postflight.postflight) ||
    JSON.stringify(manifest.preflight) !== JSON.stringify(postflight.preflight)
  ) {
    throw evidenceError(
      'Apply manifest and postflight do not prove ownership for this DEV target.',
    );
  }
  return manifest;
}

function loadApplyEvidence(evidenceDir, target) {
  const manifest = readJson(path.join(evidenceDir, 'apply-manifest.json'));
  const postflight = readJson(path.join(evidenceDir, 'postflight.json'));
  return validateApplyEvidence(manifest, postflight, target);
}

module.exports = { EDIT_GROUP_NAME, loadApplyEvidence, validateApplyEvidence };
