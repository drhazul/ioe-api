const path = require('path');
const assert = require('node:assert/strict');
const apiRoot = path.resolve(__dirname, '..');
require(path.join(apiRoot, 'node_modules/dotenv')).config({
  path: path.join(apiRoot, '.env'),
  quiet: true,
});
const sql = require(path.join(apiRoot, 'node_modules/mssql'));

const TARGET = Object.freeze({
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  server: 'dd7842d7ba7e',
  frontCode: 'PV_PROMO_GES',
  frontId: 13006,
  groupName: 'OPERACION',
  groupId: 2,
  moduleCode: 'promociones',
  moduleName: 'Promociones',
  members: ['5001', 'superpdf01'],
  branchesPerMember: 7,
  assignmentsTotal: 14,
});

function assertEnvTarget() {
  if (
    process.env.DB_HOST !== TARGET.host ||
    Number(process.env.DB_PORT) !== TARGET.port ||
    process.env.DB_NAME !== TARGET.database ||
    !process.env.DB_USER ||
    !process.env.DB_PASS
  ) {
    throw new Error('Configuración local no coincide con destino DEV autorizado.');
  }
}

function normalizeNames(rows) {
  return rows
    .map((row) => String(row.USERNAME ?? '').trim().toLowerCase())
    .sort();
}

async function inspect(pool, tx) {
  const request = () => (tx ? new sql.Request(tx) : pool.request());
  const identity = (
    await request().query(
      `SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName,
              d.state_desc AS state, d.is_read_only AS isReadOnly
       FROM sys.databases d WHERE d.name = DB_NAME()`,
    )
  ).recordset[0];
  assert.equal(identity.databaseName, TARGET.database);
  assert.equal(identity.serverName, TARGET.server);
  assert.equal(identity.state, 'ONLINE');
  assert.equal(identity.isReadOnly, false);

  const fronts = (
    await request().query(
      `SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active
       FROM dbo.MOD_FRONT WHERE CODIGO = N'${TARGET.frontCode}' AND ACTIVO = 1`,
    )
  ).recordset;
  assert.equal(fronts.length, 1, 'Front activo debe ser único.');
  assert.equal(Number(fronts[0].id), TARGET.frontId);

  const groups = (
    await request().query(
      `SELECT IDGRUPMOD_FRONT AS id, NOMBRE AS name, ACTIVO AS active
       FROM dbo.GRUPMOD_FRONT
       WHERE IDGRUPMOD_FRONT = ${TARGET.groupId} AND ACTIVO = 1`,
    )
  ).recordset;
  assert.equal(groups.length, 1, 'Grupo Front activo cambió.');
  assert.equal(groups[0].name, TARGET.groupName);

  const groupFront = (
    await request().query(
      `SELECT COUNT(*) AS total FROM dbo.GRUPMOD_FRONT_MOD
       WHERE IDGRUPMOD_FRONT = ${TARGET.groupId} AND IDMOD_FRONT = ${TARGET.frontId}`,
    )
  ).recordset[0];
  assert.equal(Number(groupFront.total), 1, 'Vínculo grupo–Front cambió.');

  const members = (
    await request().query(
      `SELECT u.IDUSUARIO, u.USERNAME, u.IDROL, UPPER(LTRIM(RTRIM(u.ESTATUS))) AS status
       FROM dbo.USR_GRUPMOD_FRONT ug
       INNER JOIN dbo.USUARIO u ON u.IDUSUARIO = ug.IDUSUARIO
       WHERE ug.IDGRUPMOD_FRONT = ${TARGET.groupId} AND ug.ACTIVO = 1
       ORDER BY u.USERNAME`,
    )
  ).recordset;
  assert.deepEqual(normalizeNames(members), TARGET.members.slice().sort());
  assert(members.every((member) => member.status === 'ACTIVO'));

  const activeRoles = (
    await request().query(
      `SELECT COUNT(*) AS total FROM dbo.ROL_GRUPMOD_FRONT
       WHERE IDGRUPMOD_FRONT = ${TARGET.groupId} AND ACTIVO = 1`,
    )
  ).recordset[0];
  assert.equal(Number(activeRoles.total), 0, 'Grupo ahora tiene roles activos.');

  const branches = (
    await request().query(
      `SELECT LOWER(LTRIM(RTRIM(u.USERNAME))) AS username,
              UPPER(LTRIM(RTRIM(ums.SUC))) AS suc
       FROM dbo.USR_MOD_SUC ums
       INNER JOIN dbo.USUARIO u
         ON UPPER(LTRIM(RTRIM(u.USERNAME))) = UPPER(LTRIM(RTRIM(ums.USUARIO)))
       WHERE ums.ACTIVO = 1 AND UPPER(LTRIM(RTRIM(ums.MODULO))) = N'${TARGET.frontCode}'
         AND u.USERNAME IN (N'5001', N'superpdf01')
       ORDER BY LOWER(LTRIM(RTRIM(u.USERNAME))), UPPER(LTRIM(RTRIM(ums.SUC)))`,
    )
  ).recordset;
  assert.equal(branches.length, TARGET.assignmentsTotal);
  for (const username of TARGET.members) {
    assert.equal(
      branches.filter((row) => row.username === username).length,
      TARGET.branchesPerMember,
    );
  }

  const targetModules = (
    await request().query(
      `SELECT IDMODULO AS id, CODIGO AS code, NOMBRE AS name, ACTIVO AS active, FCNR AS stamp
       FROM dbo.MODULO WHERE CODIGO = N'${TARGET.moduleCode}'`,
    )
  ).recordset;
  const targetPermissions = (
    await request().query(
      `SELECT p.IDGRUPMOD_FRONT AS groupId, p.IDMOD_FRONT AS frontId,
              p.IDMODULO AS moduleId, p.CAN_READ AS canRead,
              p.CAN_CREATE AS canCreate, p.CAN_UPDATE AS canUpdate,
              p.CAN_DELETE AS canDelete, p.ACTIVO AS active, p.FCNR AS stamp
       FROM dbo.GRUPMOD_FRONT_PERM p
       INNER JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO
       WHERE m.CODIGO = N'${TARGET.moduleCode}'`,
    )
  ).recordset;
  const targetPairRows = (
    await request().query(
      `SELECT COUNT(*) AS total FROM dbo.GRUPMOD_FRONT_PERM
       WHERE IDGRUPMOD_FRONT = ${TARGET.groupId} AND IDMOD_FRONT = ${TARGET.frontId}`,
    )
  ).recordset[0];
  const triggers = (
    await request().query(
      `SELECT t.name, OBJECT_NAME(t.parent_id) AS parentName
       FROM sys.triggers t
       WHERE t.is_disabled = 0
         AND t.parent_id IN (OBJECT_ID(N'dbo.MODULO'), OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM'))`,
    )
  ).recordset;
  assert.equal(triggers.length, 0, 'Trigger activo en tablas destino requiere conciliación.');

  return {
    identity,
    front: fronts[0],
    group: groups[0],
    members: members.map((member) => ({
      id: member.IDUSUARIO,
      username: member.USERNAME,
      roleId: member.IDROL,
    })),
    branchAssignments: branches,
    targetModules,
    targetPermissions,
    targetPairRows: Number(targetPairRows.total),
  };
}

function assertPreimage(snapshot) {
  assert.equal(snapshot.targetModules.length, 0, 'MODULO promociones ya existe.');
  assert.equal(snapshot.targetPermissions.length, 0, 'Permiso promociones ya existe.');
  assert.equal(snapshot.targetPairRows, 0, 'El grupo ya tiene permisos Front/backend.');
}

function stampParam(request, stamp) {
  if (stamp != null) request.input('stamp', sql.NVarChar(30), stamp);
  return 'TRY_CONVERT(datetime2(0), @stamp, 126)';
}

function validateStamp(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value ?? '')) {
    throw new Error('Estampa requerida: formato YYYY-MM-DDTHH:mm:ss.');
  }
  return value;
}

async function applyPermission(pool, mode, requestedStamp) {
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    await new sql.Request(transaction).query('SET XACT_ABORT ON;');
    const before = await inspect(pool, transaction);
    if (mode === 'aplicar' || mode === 'ensayo') {
      assertPreimage(before);
      const stamp = requestedStamp ?? new Date().toISOString().slice(0, 19);
      const insert = new sql.Request(transaction);
      const stampSql = stampParam(insert, stamp);
      const moduleRow = (
        await insert.query(
          `INSERT dbo.MODULO (CODIGO, NOMBRE, ACTIVO, FCNR)
           VALUES (N'${TARGET.moduleCode}', N'${TARGET.moduleName}', 1, ${stampSql});
           SELECT CONVERT(int, SCOPE_IDENTITY()) AS moduleId;`,
        )
      ).recordset[0];
      const permissionInsert = new sql.Request(transaction);
      const permissionStampSql = stampParam(permissionInsert, stamp);
      await permissionInsert.query(
        `INSERT dbo.GRUPMOD_FRONT_PERM
           (IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO, CAN_READ, CAN_CREATE,
            CAN_UPDATE, CAN_DELETE, ACTIVO, FCNR)
         VALUES (${TARGET.groupId}, ${TARGET.frontId}, ${Number(moduleRow.moduleId)},
                 1, 1, 1, 1, 1, ${permissionStampSql});`,
      );
      const inside = await inspect(pool, transaction);
      assert.equal(inside.targetModules.length, 1);
      assert.equal(inside.targetPermissions.length, 1);
      const permission = inside.targetPermissions[0];
      assert.equal(Number(permission.groupId), TARGET.groupId);
      assert.equal(Number(permission.frontId), TARGET.frontId);
      for (const key of ['canRead', 'canCreate', 'canUpdate', 'canDelete', 'active']) {
        assert.equal(Number(permission[key]), 1, `Bandera ${key} inesperada.`);
      }
      if (mode === 'ensayo') {
        await transaction.rollback();
        const after = await inspect(pool);
        assertPreimage(after);
        assert.deepEqual(after.branchAssignments, before.branchAssignments);
        return {
          mode,
          result: 'ENSAYO_OK; transacción revertida',
          moduleIdentityAllocated: Number(moduleRow.moduleId),
          branchAssignmentsUnchanged: true,
        };
      }
      await transaction.commit();
      const after = await inspect(pool);
      assert.equal(after.targetModules.length, 1);
      assert.equal(after.targetPermissions.length, 1);
      assert.deepEqual(after.branchAssignments, before.branchAssignments);
      return {
        mode,
        result: 'APLICADO_Y_VERIFICADO',
        stamp,
        moduleId: Number(moduleRow.moduleId),
        members: after.members,
        branchAssignmentsUnchanged: true,
      };
    }

    const stamp = validateStamp(requestedStamp);
    const stampRequest = new sql.Request(transaction);
    const stampSql = stampParam(stampRequest, stamp);
    const ownedModules = (
      await stampRequest.query(
        `SELECT IDMODULO FROM dbo.MODULO WITH (UPDLOCK, HOLDLOCK)
         WHERE CODIGO = N'${TARGET.moduleCode}' AND NOMBRE = N'${TARGET.moduleName}'
           AND ACTIVO = 1 AND FCNR = ${stampSql}`,
      )
    ).recordset;
    assert.equal(ownedModules.length, 1, 'No se encontró módulo propiedad de esta migración.');
    const moduleId = Number(ownedModules[0].IDMODULO);
    const rows = (
      await new sql.Request(transaction).query(
        `SELECT IDGRUPMOD_FRONT AS groupId, IDMOD_FRONT AS frontId,
                CAN_READ AS canRead, CAN_CREATE AS canCreate, CAN_UPDATE AS canUpdate,
                CAN_DELETE AS canDelete, ACTIVO AS active, FCNR AS stamp
         FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK, HOLDLOCK)
         WHERE IDMODULO = ${moduleId}`,
      )
    ).recordset;
    assert.equal(rows.length, 1, 'El módulo adquirió dependencias; rollback detenido.');
    assert.equal(Number(rows[0].groupId), TARGET.groupId);
    assert.equal(Number(rows[0].frontId), TARGET.frontId);
    for (const key of ['canRead', 'canCreate', 'canUpdate', 'canDelete', 'active']) {
      assert.equal(Number(rows[0][key]), 1, `Permiso ${key} cambió; rollback detenido.`);
    }
    const groupModuleRefs = (
      await new sql.Request(transaction).query(
        `SELECT COUNT(*) AS total FROM dbo.GRUPMOD_MODULO WHERE IDMODULO = ${moduleId}`,
      )
    ).recordset[0];
    assert.equal(Number(groupModuleRefs.total), 0, 'El módulo tiene otra dependencia.');
    const deletePermission = new sql.Request(transaction);
    const deleteStampSql = stampParam(deletePermission, stamp);
    await deletePermission.query(
      `DELETE dbo.GRUPMOD_FRONT_PERM
       WHERE IDGRUPMOD_FRONT = ${TARGET.groupId} AND IDMOD_FRONT = ${TARGET.frontId}
         AND IDMODULO = ${moduleId} AND FCNR = ${deleteStampSql}`,
    );
    assert.equal(deletePermission.rowsAffected[0], 1);
    const deleteModule = new sql.Request(transaction);
    const deleteModuleStampSql = stampParam(deleteModule, stamp);
    await deleteModule.query(
      `DELETE dbo.MODULO WHERE IDMODULO = ${moduleId}
        AND CODIGO = N'${TARGET.moduleCode}' AND NOMBRE = N'${TARGET.moduleName}'
        AND ACTIVO = 1 AND FCNR = ${deleteModuleStampSql}`,
    );
    assert.equal(deleteModule.rowsAffected[0], 1);
    await transaction.commit();
    const after = await inspect(pool);
    assertPreimage(after);
    assert.deepEqual(after.branchAssignments, before.branchAssignments);
    return { mode, result: 'ROLLBACK_OK', stamp, branchAssignmentsUnchanged: true };
  } catch (error) {
    if (transaction._aborted !== true) {
      try {
        await transaction.rollback();
      } catch {}
    }
    throw error;
  }
}

async function main() {
  const mode = (process.argv[2] ?? 'preflight').toLowerCase();
  const requestedStamp = process.argv[3];
  if (!['preflight', 'ensayo', 'aplicar', 'verificar', 'rollback'].includes(mode)) {
    throw new Error('Uso: node sql/dev_promociones_crud.cjs [preflight|ensayo|aplicar|verificar|rollback] [estampa].');
  }
  assertEnvTarget();
  const pool = await new sql.ConnectionPool({
    server: process.env.DB_HOST,
    port: TARGET.port,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    options: { encrypt: false, trustServerCertificate: true },
  }).connect();
  try {
    const snapshot = await inspect(pool);
    if (mode === 'preflight') {
      assertPreimage(snapshot);
      console.log(JSON.stringify({ mode, result: 'PREFLIGHT_OK', ...snapshot }));
      return;
    }
    if (mode === 'verificar') {
      assert.equal(snapshot.targetModules.length, 1);
      assert.equal(snapshot.targetPermissions.length, 1);
      const permission = snapshot.targetPermissions[0];
      assert.equal(Number(permission.groupId), TARGET.groupId);
      assert.equal(Number(permission.frontId), TARGET.frontId);
      for (const key of ['canRead', 'canCreate', 'canUpdate', 'canDelete', 'active']) {
        assert.equal(Number(permission[key]), 1);
      }
      console.log(JSON.stringify({ mode, result: 'VERIFICACION_OK', ...snapshot }));
      return;
    }
    console.log(JSON.stringify(await applyPermission(pool, mode, requestedStamp)));
  } finally {
    await pool.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
