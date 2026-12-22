const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const test = require('node:test');

const {
  loadApplyEvidence,
  validateApplyEvidence,
} = require('./rollback-evidence.cjs');

const target = {
  server: 'dd7842d7ba7e',
  database: 'IOEDESARROLLO',
  tunnelPort: 11434,
};
const validRecord = () => ({
  schemaVersion: 1,
  status: 'APPLIED',
  action: '--apply',
  runId: '02f1f965-061f-4e46-8a88-933a04cfaa11',
  target: { ...target },
  preflight: {
    identity: {
      server_name: target.server,
      database_name: target.database,
      state_desc: 'ONLINE',
      is_read_only: false,
    },
    tableExists: false,
    groupExists: false,
    groupCount: 0,
    groupName: 'VENTAS - EDICIÓN DE PROYECCIONES',
  },
  backup: { backupVerified: true },
  postflight: {
    tableExists: true,
    groupExists: true,
    editGroupId: 13010,
    editGroupName: 'VENTAS - EDICIÓN DE PROYECCIONES',
    editGroupActive: true,
    tablePermissionRows: 2,
    editGroupFrontModuleRows: 1,
    editGroupRoleEnrollmentRows: 0,
    editGroupUserEnrollmentRows: 1,
    editGroupPermissionRows: 1,
    permissionRows: [
      {
        IDGRUPMOD_FRONT: 13008,
        IDMOD_FRONT: 4,
        IDMODULO: 7,
        CAN_READ: 1,
        CAN_CREATE: 0,
        CAN_UPDATE: 0,
        CAN_DELETE: 0,
        ACTIVO: 1,
      },
      {
        IDGRUPMOD_FRONT: 13010,
        IDMOD_FRONT: 4,
        IDMODULO: 7,
        CAN_READ: 1,
        CAN_CREATE: 1,
        CAN_UPDATE: 1,
        CAN_DELETE: 0,
        ACTIVO: 1,
      },
    ],
    effectivePermissions: [
      {
        USERNAME: '5001',
        canRead: 1,
        canCreate: 0,
        canUpdate: 0,
        canDelete: 0,
      },
      {
        USERNAME: 'freddymh06',
        canRead: 1,
        canCreate: 1,
        canUpdate: 1,
        canDelete: 0,
      },
    ],
    activeBranchRows: { 5001: 11, freddymh06: 11 },
  },
  ownership: {
    tableCreatedByApply: true,
    groupCreatedByApply: true,
    readPermissionCreatedByApply: true,
  },
});

test('rollback rejects missing apply manifest before database access', () => {
  const missingDir = path.join(os.tmpdir(), `crud-front-dev-${randomUUID()}`);
  assert.throws(
    () => loadApplyEvidence(missingDir, target),
    /apply-manifest\.json/,
  );
});

test('rollback accepts matching, owned apply evidence', () => {
  const manifest = validRecord();
  const postflight = validRecord();
  assert.equal(validateApplyEvidence(manifest, postflight, target), manifest);
});

test('rollback rejects missing or unsafe ownership values', () => {
  for (const mutate of [
    (record) => {
      delete record.preflight.groupExists;
    },
    (record) => {
      record.preflight.tableExists = true;
    },
    (record) => {
      record.preflight.groupExists = true;
    },
    (record) => {
      record.target.database = 'IOEDESARROLLO; DROP TABLE';
    },
    (record) => {
      record.postflight.editGroupId = '13010';
    },
    (record) => {
      record.ownership.groupCreatedByApply = false;
    },
  ]) {
    const manifest = validRecord();
    const postflight = validRecord();
    mutate(manifest);
    assert.throws(
      () => validateApplyEvidence(manifest, postflight, target),
      /do not prove ownership/,
    );
  }
});

test('rollback requires manifest and postflight from same apply run', () => {
  const manifest = validRecord();
  const postflight = validRecord();
  postflight.runId = 'f2c7130a-6076-4cbe-a50c-52b178c03147';
  assert.throws(
    () => validateApplyEvidence(manifest, postflight, target),
    /do not prove ownership/,
  );
});
