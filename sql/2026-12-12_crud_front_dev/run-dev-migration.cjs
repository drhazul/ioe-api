const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const dotenv = require('dotenv');
const sql = require('mssql');
const {
  EDIT_GROUP_NAME,
  loadApplyEvidence,
} = require('./rollback-evidence.cjs');

const root = path.resolve(__dirname, '..', '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const target = {
  server: 'dd7842d7ba7e',
  database: 'IOEDESARROLLO',
  envHost: '172.16.100.40',
  envPort: 1434,
  tunnelHost: '127.0.0.1',
  tunnelPort: 11434,
};
const action = process.argv[2];
if (!['--apply', '--rollback'].includes(action)) {
  console.error('Uso: node run-dev-migration.cjs --apply|--rollback');
  process.exit(2);
}
if (
  env.DB_HOST?.trim() !== target.envHost ||
  Number(env.DB_PORT) !== target.envPort ||
  env.DB_NAME !== target.database ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  console.error(
    JSON.stringify({
      ok: false,
      stage: 'env-guard',
      reason: 'DB target mismatch',
    }),
  );
  process.exit(2);
}

const pool = new sql.ConnectionPool({
  server: target.tunnelHost,
  port: target.tunnelPort,
  database: target.database,
  user: env.DB_USER,
  password: env.DB_PASS,
  connectionTimeout: 10000,
  requestTimeout: 30 * 60 * 1000,
  options: { encrypt: false, trustServerCertificate: true },
});
const evidenceDir = path.join(root, 'outputs', 'crud_front_dev_20261212');
const migrationFile = (name) => path.join(__dirname, name);
const rollbackGuardTable = '#CRUD_FRONT_DEV_ROLLBACK_AUTH';

function rollbackEvidenceError(reason) {
  const error = new Error(reason);
  error.code = 'ROLLBACK_EVIDENCE';
  return error;
}

async function assertIdentity(executor) {
  const result = await executor.request().query(
    `SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name,
            d.state_desc, d.is_read_only
     FROM sys.databases d WHERE d.name = DB_NAME();`,
  );
  const row = result.recordset[0];
  if (
    row?.server_name !== target.server ||
    row.database_name !== target.database ||
    row.state_desc !== 'ONLINE' ||
    row.is_read_only !== false
  ) {
    throw new Error(
      'Connected database did not pass exact development identity guard.',
    );
  }
  return row;
}

async function ownershipPreflight(executor) {
  const tableResult = await executor
    .request()
    .query(
      `SELECT CASE WHEN OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM', N'U') IS NULL THEN 0 ELSE 1 END AS table_exists;`,
    );
  const groupResult = await executor.request().query(
    `SELECT COUNT_BIG(*) AS group_count FROM dbo.GRUPMOD_FRONT
     WHERE NOMBRE = N'${EDIT_GROUP_NAME}';`,
  );
  return {
    tableExists: Number(tableResult.recordset[0].table_exists) === 1,
    groupExists: Number(groupResult.recordset[0].group_count) !== 0,
    groupCount: Number(groupResult.recordset[0].group_count),
    groupName: EDIT_GROUP_NAME,
  };
}

function assertFreshApplyState(preflight) {
  if (
    preflight.tableExists ||
    preflight.groupExists ||
    preflight.groupCount !== 0
  ) {
    throw new Error(
      'Apply requires absent GRUPMOD_FRONT_PERM table and target group.',
    );
  }
}

async function takeVerifiedBackup() {
  const result = await pool.request().query(
    `SELECT TOP (1)
       v.available_bytes / 1024 / 1024 AS available_mb,
       b.compressed_backup_size / 1024 / 1024 AS prior_compressed_mb
     FROM sys.database_files f
     CROSS APPLY sys.dm_os_volume_stats(DB_ID(), f.file_id) v
     OUTER APPLY (
       SELECT TOP (1) compressed_backup_size FROM msdb.dbo.backupset
       WHERE database_name = DB_NAME() AND type = 'D'
       ORDER BY backup_finish_date DESC
     ) b
     WHERE f.type_desc = 'ROWS';`,
  );
  const capacity = result.recordset[0];
  if (
    capacity?.available_mb == null ||
    capacity?.prior_compressed_mb == null ||
    Number(capacity.available_mb) < Number(capacity.prior_compressed_mb) + 512
  ) {
    throw new Error(
      'Insufficient verified free space for a fresh compressed backup.',
    );
  }

  const stamp = new Date()
    .toISOString()
    .replace(/[-:.]/g, '')
    .replace('T', '_')
    .replace('Z', '');
  const backupPath = `/var/opt/mssql/data/IOEDESARROLLO_pre_crud_front_${stamp}_${randomUUID().slice(0, 8)}.bak`;
  const backup = pool.request();
  backup.input('backupPath', sql.NVarChar(4000), backupPath);
  await backup.query(
    'BACKUP DATABASE [IOEDESARROLLO] TO DISK = @backupPath WITH COPY_ONLY, CHECKSUM, COMPRESSION, STATS = 10;',
  );
  const verify = pool.request();
  verify.input('backupPath', sql.NVarChar(4000), backupPath);
  await verify.query(
    'RESTORE VERIFYONLY FROM DISK = @backupPath WITH CHECKSUM;',
  );
  return { backupPath, backupVerified: true, capacity };
}

async function postflight(executor) {
  const tableResult = await executor
    .request()
    .query(
      `SELECT CASE WHEN OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM', N'U') IS NULL THEN 0 ELSE 1 END AS table_exists;`,
    );
  const tableExists = Number(tableResult.recordset[0].table_exists) === 1;
  if (!tableExists) return { tableExists };

  const permissions = await executor.request().query(
    `;WITH targets AS (
       SELECT IDUSUARIO, USERNAME, IDROL FROM dbo.USUARIO
       WHERE USERNAME IN (N'freddymh06', N'5001') AND ESTATUS = N'ACTIVO'
     ), effective_groups AS (
       SELECT t.USERNAME, ug.IDGRUPMOD_FRONT
       FROM targets t
       JOIN dbo.USR_GRUPMOD_FRONT ug ON ug.IDUSUARIO = t.IDUSUARIO AND ug.ACTIVO = 1
       UNION ALL
       SELECT t.USERNAME, rg.IDGRUPMOD_FRONT
       FROM targets t
       JOIN dbo.ROL_GRUPMOD_FRONT rg ON rg.IDROL = t.IDROL AND rg.ACTIVO = 1
       WHERE NOT EXISTS (
         SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ug
         WHERE ug.IDUSUARIO = t.IDUSUARIO AND ug.ACTIVO = 1
       )
     )
     SELECT t.USERNAME,
       CASE WHEN t.IDROL = 0 OR MAX(CASE WHEN eg.IDGRUPMOD_FRONT = 0 THEN 1 ELSE 0 END) = 1
            THEN 1 ELSE COALESCE(MAX(CASE WHEN p.ACTIVO = 1 AND gf.IDGRUPMOD_FRONT IS NOT NULL
              AND gm.IDMOD_FRONT IS NOT NULL AND mf.IDMOD_FRONT IS NOT NULL AND m.IDMODULO IS NOT NULL
              AND m.CODIGO = N'MOD_VENTAS' THEN CONVERT(int, p.CAN_READ) END), 0) END AS canRead,
       CASE WHEN t.IDROL = 0 OR MAX(CASE WHEN eg.IDGRUPMOD_FRONT = 0 THEN 1 ELSE 0 END) = 1
            THEN 1 ELSE COALESCE(MAX(CASE WHEN p.ACTIVO = 1 AND gf.IDGRUPMOD_FRONT IS NOT NULL
              AND gm.IDMOD_FRONT IS NOT NULL AND mf.IDMOD_FRONT IS NOT NULL AND m.IDMODULO IS NOT NULL
              AND m.CODIGO = N'MOD_VENTAS' THEN CONVERT(int, p.CAN_CREATE) END), 0) END AS canCreate,
       CASE WHEN t.IDROL = 0 OR MAX(CASE WHEN eg.IDGRUPMOD_FRONT = 0 THEN 1 ELSE 0 END) = 1
            THEN 1 ELSE COALESCE(MAX(CASE WHEN p.ACTIVO = 1 AND gf.IDGRUPMOD_FRONT IS NOT NULL
              AND gm.IDMOD_FRONT IS NOT NULL AND mf.IDMOD_FRONT IS NOT NULL AND m.IDMODULO IS NOT NULL
              AND m.CODIGO = N'MOD_VENTAS' THEN CONVERT(int, p.CAN_UPDATE) END), 0) END AS canUpdate,
       CASE WHEN t.IDROL = 0 OR MAX(CASE WHEN eg.IDGRUPMOD_FRONT = 0 THEN 1 ELSE 0 END) = 1
            THEN 1 ELSE COALESCE(MAX(CASE WHEN p.ACTIVO = 1 AND gf.IDGRUPMOD_FRONT IS NOT NULL
              AND gm.IDMOD_FRONT IS NOT NULL AND mf.IDMOD_FRONT IS NOT NULL AND m.IDMODULO IS NOT NULL
              AND m.CODIGO = N'MOD_VENTAS' THEN CONVERT(int, p.CAN_DELETE) END), 0) END AS canDelete
     FROM targets t
     LEFT JOIN effective_groups eg ON eg.USERNAME = t.USERNAME
     LEFT JOIN dbo.GRUPMOD_FRONT_PERM p
       ON p.IDGRUPMOD_FRONT = eg.IDGRUPMOD_FRONT AND p.ACTIVO = 1
     LEFT JOIN dbo.GRUPMOD_FRONT_MOD gm
       ON gm.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT = p.IDMOD_FRONT
     LEFT JOIN dbo.GRUPMOD_FRONT gf ON gf.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT AND gf.ACTIVO = 1
     LEFT JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT = p.IDMOD_FRONT AND mf.ACTIVO = 1
     LEFT JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO AND m.ACTIVO = 1
     GROUP BY t.USERNAME, t.IDROL;`,
  );
  const branches = await executor.request().query(
    `SELECT USUARIO, COUNT_BIG(*) AS active_branch_rows
     FROM dbo.USR_MOD_SUC
     WHERE UPPER(MODULO) = N'MOD_VENTAS' AND ACTIVO = 1
       AND USUARIO IN (N'freddymh06', N'5001')
     GROUP BY USUARIO;`,
  );
  const group = await executor.request().query(
    `SELECT IDGRUPMOD_FRONT, NOMBRE, ACTIVO FROM dbo.GRUPMOD_FRONT
     WHERE NOMBRE = N'${EDIT_GROUP_NAME}';`,
  );
  if (group.recordset.length !== 1) {
    throw new Error('Expected one projection-edit group in DEV postflight.');
  }
  const editGroupId = Number(group.recordset[0]?.IDGRUPMOD_FRONT);
  const moduleIds = await executor.request().query(
    `SELECT
       (SELECT COUNT_BIG(*) FROM dbo.MOD_FRONT WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1) AS front_count,
       (SELECT MIN(IDMOD_FRONT) FROM dbo.MOD_FRONT WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1) AS front_id,
       (SELECT COUNT_BIG(*) FROM dbo.MODULO WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1) AS backend_count,
       (SELECT MIN(IDMODULO) FROM dbo.MODULO WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1) AS backend_id;`,
  );
  const frontId = Number(moduleIds.recordset[0].front_id);
  const backendId = Number(moduleIds.recordset[0].backend_id);
  const shape = await executor
    .request()
    .input('editGroupId', sql.Int, editGroupId)
    .query(
      `SELECT
         (SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_PERM) AS tablePermissionRows,
         (SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_MOD WHERE IDGRUPMOD_FRONT = @editGroupId) AS editGroupFrontModuleRows,
         (SELECT COUNT_BIG(*) FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT = @editGroupId) AS editGroupRoleEnrollmentRows,
         (SELECT COUNT_BIG(*) FROM dbo.USR_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT = @editGroupId) AS editGroupUserEnrollmentRows,
         (SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT = @editGroupId) AS editGroupPermissionRows;`,
    );
  const permissionRows = (
    await executor.request().query(
      `SELECT IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO,
         CONVERT(int, CAN_READ) AS CAN_READ, CONVERT(int, CAN_CREATE) AS CAN_CREATE,
         CONVERT(int, CAN_UPDATE) AS CAN_UPDATE, CONVERT(int, CAN_DELETE) AS CAN_DELETE,
         CONVERT(int, ACTIVO) AS ACTIVO
       FROM dbo.GRUPMOD_FRONT_PERM ORDER BY IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO;`,
    )
  ).recordset.map((row) => ({
    IDGRUPMOD_FRONT: Number(row.IDGRUPMOD_FRONT),
    IDMOD_FRONT: Number(row.IDMOD_FRONT),
    IDMODULO: Number(row.IDMODULO),
    CAN_READ: Number(row.CAN_READ),
    CAN_CREATE: Number(row.CAN_CREATE),
    CAN_UPDATE: Number(row.CAN_UPDATE),
    CAN_DELETE: Number(row.CAN_DELETE),
    ACTIVO: Number(row.ACTIVO),
  }));
  const shapeState = Object.fromEntries(
    Object.entries(shape.recordset[0]).map(([key, value]) => [
      key,
      Number(value),
    ]),
  );
  const byUser = Object.fromEntries(
    permissions.recordset.map((row) => [row.USERNAME.toLowerCase(), row]),
  );
  const branchCounts = Object.fromEntries(
    branches.recordset.map((row) => [
      row.USUARIO.toLowerCase(),
      Number(row.active_branch_rows),
    ]),
  );
  if (
    !byUser.freddymh06 ||
    Number(byUser.freddymh06.canRead) !== 1 ||
    Number(byUser.freddymh06.canCreate) !== 1 ||
    Number(byUser.freddymh06.canUpdate) !== 1 ||
    Number(byUser.freddymh06.canDelete) !== 0 ||
    !byUser['5001'] ||
    Number(byUser['5001'].canRead) !== 1 ||
    Number(byUser['5001'].canCreate) !== 0 ||
    Number(byUser['5001'].canUpdate) !== 0 ||
    Number(byUser['5001'].canDelete) !== 0 ||
    branchCounts.freddymh06 !== 11 ||
    branchCounts['5001'] !== 11 ||
    group.recordset.length !== 1 ||
    Number(group.recordset[0].ACTIVO) !== 1 ||
    Number(moduleIds.recordset[0].front_count) !== 1 ||
    Number(moduleIds.recordset[0].backend_count) !== 1 ||
    shapeState.tablePermissionRows !== 2 ||
    shapeState.editGroupFrontModuleRows !== 1 ||
    shapeState.editGroupRoleEnrollmentRows !== 0 ||
    shapeState.editGroupUserEnrollmentRows !== 1 ||
    shapeState.editGroupPermissionRows !== 1 ||
    permissionRows.length !== 2 ||
    JSON.stringify(permissionRows) !==
      JSON.stringify(
        [
          {
            IDGRUPMOD_FRONT: 13008,
            IDMOD_FRONT: frontId,
            IDMODULO: backendId,
            CAN_READ: 1,
            CAN_CREATE: 0,
            CAN_UPDATE: 0,
            CAN_DELETE: 0,
            ACTIVO: 1,
          },
          {
            IDGRUPMOD_FRONT: editGroupId,
            IDMOD_FRONT: frontId,
            IDMODULO: backendId,
            CAN_READ: 1,
            CAN_CREATE: 1,
            CAN_UPDATE: 1,
            CAN_DELETE: 0,
            ACTIVO: 1,
          },
        ].sort((left, right) => left.IDGRUPMOD_FRONT - right.IDGRUPMOD_FRONT),
      )
  ) {
    throw new Error(
      'CRUD or branch-scope postflight did not match expected DEV state.',
    );
  }
  return {
    tableExists,
    groupExists: true,
    editGroupId,
    editGroupName: group.recordset[0].NOMBRE,
    editGroupActive: true,
    ...shapeState,
    permissionRows,
    effectivePermissions: permissions.recordset
      .map((row) => ({
        USERNAME: row.USERNAME,
        canRead: Number(row.canRead),
        canCreate: Number(row.canCreate),
        canUpdate: Number(row.canUpdate),
        canDelete: Number(row.canDelete),
      }))
      .sort((left, right) => left.USERNAME.localeCompare(right.USERNAME)),
    activeBranchRows: {
      5001: branchCounts['5001'],
      freddymh06: branchCounts.freddymh06,
    },
  };
}

function assertRollbackState(current, manifest) {
  if (JSON.stringify(current) !== JSON.stringify(manifest.postflight)) {
    throw rollbackEvidenceError(
      'Current DEV state differs from apply evidence; rollback stopped.',
    );
  }
}

async function verifyRollbackComplete(executor) {
  const state = await ownershipPreflight(executor);
  if (state.tableExists || state.groupExists || state.groupCount !== 0) {
    throw rollbackEvidenceError('Rollback left owned table or group present.');
  }
  return state;
}

async function writeEvidence(file, value) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(
    path.join(evidenceDir, file),
    `${JSON.stringify(value, null, 2)}\n`,
    { mode: 0o600 },
  );
}

async function run() {
  const applyEvidence =
    action === '--rollback' ? loadApplyEvidence(evidenceDir, target) : null;
  await pool.connect();
  const identity = await assertIdentity(pool);
  const stateBeforeBackup =
    action === '--apply'
      ? await ownershipPreflight(pool)
      : await postflight(pool);
  if (action === '--apply') assertFreshApplyState(stateBeforeBackup);
  else assertRollbackState(stateBeforeBackup, applyEvidence);
  const backup = await takeVerifiedBackup();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  const runId = action === '--apply' ? randomUUID() : applyEvidence.runId;
  try {
    if (action === '--apply') {
      const preflight = await ownershipPreflight(transaction);
      assertFreshApplyState(preflight);
      await transaction
        .request()
        .batch(
          fs.readFileSync(
            migrationFile('001_create_grupmod_front_perm.sql'),
            'utf8',
          ),
        );
      await transaction
        .request()
        .batch(
          fs.readFileSync(migrationFile('002_seed_ventas_dev.sql'), 'utf8'),
        );
      const appliedState = await postflight(transaction);
      const result = {
        schemaVersion: 1,
        status: 'APPLIED',
        action,
        runId,
        completedAtUtc: new Date().toISOString(),
        target: {
          server: target.server,
          database: target.database,
          tunnelPort: target.tunnelPort,
        },
        backup,
        preflight: { identity, ...preflight },
        ownership: {
          tableCreatedByApply: true,
          groupCreatedByApply: true,
          readPermissionCreatedByApply: true,
        },
        postflight: appliedState,
      };
      await transaction.commit();
      await writeEvidence('apply-manifest.json', result);
      await writeEvidence('postflight.json', result);
      console.log(JSON.stringify(result, null, 2));
      return;
    } else {
      const currentState = await postflight(transaction);
      assertRollbackState(currentState, applyEvidence);
      const authorization = transaction.request();
      authorization.input(
        'editGroupId',
        sql.Int,
        applyEvidence.postflight.editGroupId,
      );
      await authorization.query(
        `CREATE TABLE ${rollbackGuardTable} (
           edit_group_id int NOT NULL,
           table_created_by_apply bit NOT NULL,
           group_created_by_apply bit NOT NULL,
           read_permission_created_by_apply bit NOT NULL
         );
         INSERT ${rollbackGuardTable}
           (edit_group_id, table_created_by_apply, group_created_by_apply, read_permission_created_by_apply)
         VALUES (@editGroupId, 1, 1, 1);`,
      );
      await transaction
        .request()
        .batch(
          fs.readFileSync(migrationFile('003_rollback_ventas_dev.sql'), 'utf8'),
        );
      await transaction
        .request()
        .batch(
          fs.readFileSync(
            migrationFile('004_drop_empty_grupmod_front_perm.sql'),
            'utf8',
          ),
        );
      var rollbackPostflight = await verifyRollbackComplete(transaction);
    }
    await transaction.commit();
  } catch (error) {
    await transaction.rollback().catch(() => {});
    throw error;
  }

  const result = {
    schemaVersion: 1,
    status: 'ROLLED_BACK',
    runId,
    completedAtUtc: new Date().toISOString(),
    action,
    target: {
      server: target.server,
      database: target.database,
      tunnelPort: target.tunnelPort,
    },
    backup,
    preflight: { identity, stateBeforeBackup },
    postflight: rollbackPostflight,
  };
  await writeEvidence('rollback.json', result);
  console.log(JSON.stringify(result, null, 2));
}

run()
  .catch((error) => {
    const result = {
      ok: false,
      action,
      errorType: error?.code || error?.name || 'unknown',
    };
    if (error?.code === 'ROLLBACK_EVIDENCE') {
      result.stage = 'rollback-evidence';
      result.reason = error.message;
    }
    console.error(JSON.stringify(result));
    process.exitCode = 1;
  })
  .finally(() => pool.close().catch(() => {}));
