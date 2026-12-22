'use strict';

// Read-only preflight by default. Writes require --apply; rollback requires --rollback <manifest>.
// Target is pinned to IOEDESARROLLO and never inferred from arbitrary environment values.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../..');
const dotenv = require(path.join(repoRoot, 'node_modules', 'dotenv'));
const sql = require(path.join(repoRoot, 'node_modules', 'mssql'));
const envPath = path.join(repoRoot, '.env');
if (!fs.existsSync(envPath)) throw new Error('ioe-api/.env ausente; no se abrió conexión.');
const env = dotenv.parse(fs.readFileSync(envPath));

const TARGET = Object.freeze({
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
});
const FRONT = Object.freeze({ id: 4, code: 'DAT_CONT_CAPTURA', name: 'Captura de inventario por Almacen' });
const BACKEND = Object.freeze({ id: 9, code: 'capturas', name: 'Capturas' });
const GROUPS = Object.freeze([
  Object.freeze({ id: 3, name: 'JEFE INV', roleId: 2, roleName: 'JEFE DE INVENTARIOS' }),
  Object.freeze({ id: 1003, name: 'TOMADOR INV', roleId: 1002, roleName: 'TOMADOR DE INVENTARIOS' }),
]);
const CANDIDATES = Object.freeze([
  Object.freeze({ id: 3, roleId: 2, suc: 'DF02' }),
  Object.freeze({ id: 1003, roleId: 2, suc: 'DF01' }),
  Object.freeze({ id: 2003, roleId: 1002, suc: 'DF01' }),
  Object.freeze({ id: 3003, roleId: 1002, suc: 'DF04' }),
  Object.freeze({ id: 3004, roleId: 1002, suc: 'DF05' }),
  Object.freeze({ id: 3005, roleId: 1002, suc: 'DF06' }),
  Object.freeze({ id: 29038, roleId: 2, suc: 'DF01' }),
]);
const FLAGS = Object.freeze({
  CAN_READ: true,
  CAN_CREATE: true,
  CAN_UPDATE: false,
  CAN_DELETE: false,
  ACTIVO: true,
});
const UMS_MODULE = 'DAT_CONT_CAPTURA';
const EVIDENCE_DIR = path.join(repoRoot, '.tmp', 'capturas_crud_permissions_dev');

function fail(message) {
  const safe = String(message)
    .replaceAll(env.DB_PASS || '__NO_DB_PASS__', '[REDACTED]')
    .replaceAll(env.API_ODOO_TEST || '__NO_ODOO_TEST_KEY__', '[REDACTED]');
  throw new Error(safe);
}

function assertTargetConfig() {
  if (
    env.DB_HOST !== TARGET.host ||
    Number(env.DB_PORT) !== TARGET.port ||
    env.DB_NAME !== TARGET.database ||
    !env.DB_USER ||
    !env.DB_PASS
  ) {
    fail('Configuración SQL no coincide con destino fijo IOEDESARROLLO; no se abrió conexión.');
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function fingerprint(value) {
  return crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertExact(actual, expected, label) {
  if (canonicalJson(actual) !== canonicalJson(expected)) {
    fail(`${label}: snapshot cambió; no continuar.`);
  }
}

function getRollbackScope(snapshot) {
  return {
    schema: snapshot.schema,
    frontModule: snapshot.frontModule,
    backendModule: snapshot.backendModule,
    frontGroups: snapshot.frontGroups,
    backendGroups: snapshot.backendGroups,
    frontGroupModules: snapshot.frontGroupModules,
    backendGroupModules: snapshot.backendGroupModules,
    frontRoleMappings: snapshot.frontRoleMappings,
    roleTotalMappings: snapshot.roleTotalMappings,
    cohortUserMappings: snapshot.cohortUserMappings,
    cohortUsers: snapshot.cohortUsers,
    frontCrudScope: snapshot.frontCrudScope,
    legacyPermissions: snapshot.legacyPermissions,
    candidateUsers: snapshot.candidateUsers,
    umsModuleRows: snapshot.umsModuleRows,
  };
}

function buildExpectedPostimage(preflight, createdAt) {
  const expected = clone(preflight);
  const crudRows = GROUPS.map((group) => ({
    IDGRUPMOD_FRONT: group.id,
    IDMOD_FRONT: FRONT.id,
    IDMODULO: BACKEND.id,
    CAN_READ: FLAGS.CAN_READ,
    CAN_CREATE: FLAGS.CAN_CREATE,
    CAN_UPDATE: FLAGS.CAN_UPDATE,
    CAN_DELETE: FLAGS.CAN_DELETE,
    ACTIVO: FLAGS.ACTIVO,
    FCNR: createdAt,
  }));
  const umsRows = preflight.candidateUsers.map((user) => ({
    MODULO: UMS_MODULE,
    USUARIO: user.USERNAME,
    SUC: user.SUC,
    ACTIVO: true,
    FCNR: createdAt,
  }));
  expected.frontCrudScope = [...expected.frontCrudScope, ...crudRows]
    .sort((a, b) => a.IDGRUPMOD_FRONT - b.IDGRUPMOD_FRONT || a.IDMODULO - b.IDMODULO);
  expected.umsModuleRows = [...expected.umsModuleRows, ...umsRows]
    .sort((a, b) => a.USUARIO.localeCompare(b.USUARIO) || a.SUC.localeCompare(b.SUC));
  return expected;
}

function validateSchema(schema) {
  const expectedColumns = {
    GRUPMOD_FRONT_PERM: {
      IDGRUPMOD_FRONT: ['int', false, 0],
      IDMOD_FRONT: ['int', false, 0],
      IDMODULO: ['int', false, 0],
      CAN_READ: ['bit', false, 0],
      CAN_CREATE: ['bit', false, 0],
      CAN_UPDATE: ['bit', false, 0],
      CAN_DELETE: ['bit', false, 0],
      ACTIVO: ['bit', false, 0],
      FCNR: ['datetime2', false, 0],
    },
    USR_MOD_SUC: {
      MODULO: ['nvarchar', false, 0],
      USUARIO: ['nvarchar', false, 0],
      SUC: ['nvarchar', false, 0],
      ACTIVO: ['bit', false, 0],
      FCNR: ['datetime2', false, 0],
    },
  };
  for (const [table, expected] of Object.entries(expectedColumns)) {
    const actual = schema.columns.filter((row) => row.table_name === table);
    const actualByName = new Map(actual.map((row) => [row.column_name, row]));
    if (actual.length !== Object.keys(expected).length) fail(`Esquema ${table} tiene columnas distintas a las revisadas.`);
    for (const [column, [type, nullable, scale]] of Object.entries(expected)) {
      const row = actualByName.get(column);
      if (!row || row.type_name !== type || row.is_nullable !== nullable || Number(row.scale) !== scale) {
        fail(`Esquema ${table}.${column} cambió; no continuar.`);
      }
    }
  }

  const expectedKeys = {
    GRUPMOD_FRONT_PERM: ['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO'],
    USR_MOD_SUC: ['MODULO', 'USUARIO', 'SUC'],
  };
  for (const [table, expected] of Object.entries(expectedKeys)) {
    const rows = schema.primaryKeys.filter((row) => row.table_name === table);
    if (rows.map((row) => row.column_name).join('|') !== expected.join('|')) {
      fail(`PK ${table} cambió; no continuar.`);
    }
  }

  const expectedForeignKeys = [
    ['GRUPMOD_FRONT_PERM', 'IDGRUPMOD_FRONT', 'GRUPMOD_FRONT_MOD', 'IDGRUPMOD_FRONT'],
    ['GRUPMOD_FRONT_PERM', 'IDMOD_FRONT', 'GRUPMOD_FRONT_MOD', 'IDMOD_FRONT'],
    ['GRUPMOD_FRONT_PERM', 'IDMODULO', 'MODULO', 'IDMODULO'],
    ['USR_MOD_SUC', 'USUARIO', 'USUARIO', 'USERNAME'],
    ['USR_MOD_SUC', 'SUC', 'DAT_SUC', 'SUC'],
  ].map((parts) => parts.join('|')).sort();
  const actualForeignKeys = schema.foreignKeys
    .map((row) => [row.child_table, row.child_column, row.parent_table, row.parent_column].join('|'))
    .sort();
  assertExact(actualForeignKeys, expectedForeignKeys, 'FKs de permisos');
  for (const fk of schema.foreignKeys) {
    const expectedDelete = 'NO_ACTION';
    const expectedUpdate = fk.child_table === 'USR_MOD_SUC' && fk.child_column === 'USUARIO'
      ? 'CASCADE'
      : 'NO_ACTION';
    if (fk.delete_referential_action_desc !== expectedDelete || fk.update_referential_action_desc !== expectedUpdate) {
      fail(`Acción referencial de ${fk.child_table}.${fk.child_column} cambió; no continuar.`);
    }
  }
  const expectedTimestampDefaults = [
    ['GRUPMOD_FRONT_PERM', 'FCNR', '(sysdatetime())'],
    ['USR_MOD_SUC', 'FCNR', '(sysdatetime())'],
  ];
  for (const [table, column, definition] of expectedTimestampDefaults) {
    const row = schema.columns.find((item) => item.table_name === table && item.column_name === column);
    if (String(row?.default_definition ?? '').toLowerCase() !== definition) {
      fail(`Default ${table}.${column} cambió; no continuar.`);
    }
  }
  if (schema.triggers.length !== 0) fail('Hay triggers nuevos en tablas de destino; revisión requerida.');
}

function assertExpectedPreflight(snapshot) {
  validateSchema(snapshot.schema);
  if (
    snapshot.frontModule.length !== 1 ||
    snapshot.frontModule[0].IDMOD_FRONT !== FRONT.id ||
    snapshot.frontModule[0].CODIGO !== FRONT.code ||
    snapshot.frontModule[0].NOMBRE !== FRONT.name ||
    snapshot.frontModule[0].ACTIVO !== true
  ) fail('Módulo front esperado no coincide.');
  if (
    snapshot.backendModule.length !== 1 ||
    snapshot.backendModule[0].IDMODULO !== BACKEND.id ||
    snapshot.backendModule[0].CODIGO !== BACKEND.code ||
    snapshot.backendModule[0].NOMBRE !== BACKEND.name ||
    snapshot.backendModule[0].ACTIVO !== true
  ) fail('Módulo backend esperado no coincide.');

  assertExact(
    snapshot.frontGroups.map(({ IDGRUPMOD_FRONT, NOMBRE, ACTIVO }) => ({ IDGRUPMOD_FRONT, NOMBRE, ACTIVO })),
    GROUPS.map(({ id, name }) => ({ IDGRUPMOD_FRONT: id, NOMBRE: name, ACTIVO: true })),
    'Grupos front',
  );
  assertExact(
    snapshot.backendGroups.map(({ IDGRUP_MODULO, NOMBRE, ACTIVO }) => ({ IDGRUP_MODULO, NOMBRE, ACTIVO })),
    GROUPS.map(({ id, name }) => ({ IDGRUP_MODULO: id, NOMBRE: name, ACTIVO: true })),
    'Grupos backend',
  );
  assertExact(
    snapshot.frontGroupModules.map((row) => [row.IDGRUPMOD_FRONT, row.IDMOD_FRONT]),
    GROUPS.map((group) => [group.id, FRONT.id]),
    'Vínculos grupo front-módulo',
  );
  assertExact(
    snapshot.backendGroupModules.map((row) => [row.IDGRUP_MODULO, row.IDMODULO]),
    GROUPS.map((group) => [group.id, BACKEND.id]),
    'Vínculos grupo backend-módulo',
  );

  for (const group of GROUPS) {
    if (!snapshot.frontRoleMappings.some((row) => row.IDROL === group.roleId && row.IDGRUPMOD_FRONT === group.id && row.ACTIVO)) {
      fail(`Rol ${group.roleId} no conserva grupo front ${group.id}.`);
    }
  }
  const unexpectedActiveRoles = snapshot.frontRoleMappings
    .filter((row) => row.ACTIVO && ![1, 2, 1002].includes(row.IDROL));
  if (unexpectedActiveRoles.length) fail('Grupo front incluye rol activo fuera de alcance; revisión requerida.');
  if (!snapshot.roleTotalMappings.some((row) => row.IDROL === 1 && row.ACTIVO)) {
    fail('Administrador perdió enrolamiento role-level ACCESO_TOTAL; revisar alcance.');
  }
  if (snapshot.roleTotalMappings.some((row) => [2, 1002].includes(row.IDROL) && row.ACTIVO)) {
    fail('Rol candidato tiene ACCESO_TOTAL; no asignar UMS/CRUD sin revisar.');
  }
  if (snapshot.cohortUserMappings.some((row) => row.IDGRUPMOD_FRONT !== null && row.ACTIVO)) {
    fail('Cohorte tiene enrolamiento front directo activo que reemplaza asignación por rol.');
  }

  const expectedLegacy = [
    { IDROL: 2, IDGRUP_MODULO: 3, CAN_READ: true, CAN_CREATE: true, CAN_UPDATE: true, CAN_DELETE: true, ACTIVO: true },
    { IDROL: 1, IDGRUP_MODULO: 1003, CAN_READ: true, CAN_CREATE: true, CAN_UPDATE: true, CAN_DELETE: false, ACTIVO: true },
    { IDROL: 1002, IDGRUP_MODULO: 1003, CAN_READ: true, CAN_CREATE: true, CAN_UPDATE: true, CAN_DELETE: true, ACTIVO: true },
  ];
  assertExact(
    snapshot.legacyPermissions.map(({ IDROL, IDGRUP_MODULO, CAN_READ, CAN_CREATE, CAN_UPDATE, CAN_DELETE, ACTIVO }) => ({ IDROL, IDGRUP_MODULO, CAN_READ, CAN_CREATE, CAN_UPDATE, CAN_DELETE, ACTIVO })),
    expectedLegacy,
    'Permisos backend legacy R/C/U/D',
  );

  const expectedUsers = CANDIDATES.map((candidate) => ({
    IDUSUARIO: candidate.id,
    IDROL: candidate.roleId,
    ESTATUS: 'ACTIVO',
    SUC: candidate.suc,
    FRONT_GROUP_ID: candidate.roleId === 2 ? 3 : 1003,
    BRANCH_EXISTS: true,
  }));
  assertExact(
    snapshot.candidateUsers.map(({ IDUSUARIO, IDROL, ESTATUS, SUC, FRONT_GROUP_ID, BRANCH_EXISTS }) => ({ IDUSUARIO, IDROL, ESTATUS, SUC, FRONT_GROUP_ID, BRANCH_EXISTS })),
    expectedUsers,
    'Candidatos UMS activos/rol/sucursal',
  );
  if (snapshot.frontCrudScope.some((row) => row.IDMODULO === BACKEND.id)) {
    fail('Ya existe permiso CRUD destino para grupo Capturas; no sobrescribir.');
  }
  if (snapshot.umsModuleRows.length !== 0) {
    fail('Ya existen filas UMS para DAT_CONT_CAPTURA; no ampliar ni corregir scope automáticamente.');
  }
}

async function readIdentity(queryable) {
  const row = (await queryable.request().query(`
    SELECT @@SERVERNAME AS serverName, DB_NAME() AS databaseName,
      d.state_desc AS state, d.is_read_only AS isReadOnly,
      d.user_access_desc AS userAccess
    FROM sys.databases d WHERE d.name=DB_NAME();
  `)).recordset[0];
  if (
    row?.serverName !== TARGET.serverName ||
    row?.databaseName !== TARGET.database ||
    row?.state !== 'ONLINE' ||
    row?.isReadOnly !== false ||
    row?.userAccess !== 'MULTI_USER'
  ) fail('Identidad/estado SQL no coincide con IOEDESARROLLO esperado.');
  return row;
}

async function readSchema(queryable) {
  const columns = (await queryable.request().query(`
    SELECT t.name AS table_name,c.name AS column_name,ty.name AS type_name,
      c.is_nullable,c.precision,c.scale,dc.definition AS default_definition
    FROM sys.tables t JOIN sys.columns c ON c.object_id=t.object_id
    JOIN sys.types ty ON ty.user_type_id=c.user_type_id
    LEFT JOIN sys.default_constraints dc
      ON dc.parent_object_id=t.object_id AND dc.parent_column_id=c.column_id
    WHERE t.name IN(N'GRUPMOD_FRONT_PERM',N'USR_MOD_SUC')
    ORDER BY t.name,c.column_id;
  `)).recordset;
  const primaryKeys = (await queryable.request().query(`
    SELECT t.name AS table_name,c.name AS column_name,ic.key_ordinal
    FROM sys.tables t JOIN sys.key_constraints k
      ON k.parent_object_id=t.object_id AND k.type='PK'
    JOIN sys.index_columns ic
      ON ic.object_id=k.parent_object_id AND ic.index_id=k.unique_index_id
    JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
    WHERE t.name IN(N'GRUPMOD_FRONT_PERM',N'USR_MOD_SUC')
    ORDER BY t.name,ic.key_ordinal;
  `)).recordset;
  const foreignKeys = (await queryable.request().query(`
    SELECT t.name AS child_table,c.name AS child_column,
      rt.name AS parent_table,rc.name AS parent_column,fc.constraint_column_id,
      f.delete_referential_action_desc,f.update_referential_action_desc
    FROM sys.foreign_keys f JOIN sys.foreign_key_columns fc
      ON fc.constraint_object_id=f.object_id
    JOIN sys.tables t ON t.object_id=fc.parent_object_id
    JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id
    JOIN sys.tables rt ON rt.object_id=fc.referenced_object_id
    JOIN sys.columns rc ON rc.object_id=fc.referenced_object_id AND rc.column_id=fc.referenced_column_id
    WHERE t.name IN(N'GRUPMOD_FRONT_PERM',N'USR_MOD_SUC')
    ORDER BY t.name,f.name,fc.constraint_column_id;
  `)).recordset;
  const triggers = (await queryable.request().query(`
    SELECT t.name AS table_name,tr.name AS trigger_name,tr.is_disabled
    FROM sys.triggers tr JOIN sys.tables t ON t.object_id=tr.parent_id
    WHERE t.name IN(N'GRUPMOD_FRONT_PERM',N'USR_MOD_SUC')
    ORDER BY t.name,tr.name;
  `)).recordset;
  return { columns, primaryKeys, foreignKeys, triggers };
}

async function readSnapshot(queryable) {
  const schema = await readSchema(queryable);
  const frontModule = (await queryable.request().query(`
    SELECT IDMOD_FRONT,CODIGO,NOMBRE,ACTIVO
    FROM dbo.MOD_FRONT WHERE IDMOD_FRONT=4 OR CODIGO=N'DAT_CONT_CAPTURA'
    ORDER BY IDMOD_FRONT;
  `)).recordset;
  const backendModule = (await queryable.request().query(`
    SELECT IDMODULO,CODIGO,NOMBRE,ACTIVO
    FROM dbo.MODULO WHERE IDMODULO=9 OR CODIGO=N'capturas'
    ORDER BY IDMODULO;
  `)).recordset;
  const frontGroups = (await queryable.request().query(`
    SELECT IDGRUPMOD_FRONT,NOMBRE,ACTIVO
    FROM dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN(3,1003)
    ORDER BY IDGRUPMOD_FRONT;
  `)).recordset;
  const backendGroups = (await queryable.request().query(`
    SELECT IDGRUP_MODULO,NOMBRE,ACTIVO
    FROM dbo.GRUP_MODULO WHERE IDGRUP_MODULO IN(3,1003)
    ORDER BY IDGRUP_MODULO;
  `)).recordset;
  const frontGroupModules = (await queryable.request().query(`
    SELECT IDGRUPMOD_FRONT,IDMOD_FRONT
    FROM dbo.GRUPMOD_FRONT_MOD
    WHERE IDGRUPMOD_FRONT IN(3,1003) AND IDMOD_FRONT=4
    ORDER BY IDGRUPMOD_FRONT,IDMOD_FRONT;
  `)).recordset;
  const backendGroupModules = (await queryable.request().query(`
    SELECT IDGRUP_MODULO,IDMODULO
    FROM dbo.GRUPMOD_MODULO
    WHERE IDGRUP_MODULO IN(3,1003) AND IDMODULO=9
    ORDER BY IDGRUP_MODULO,IDMODULO;
  `)).recordset;
  const frontRoleMappings = (await queryable.request().query(`
    SELECT IDROL,IDGRUPMOD_FRONT,ACTIVO
    FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT IN(3,1003)
    ORDER BY IDGRUPMOD_FRONT,IDROL;
  `)).recordset;
  const roleTotalMappings = (await queryable.request().query(`
    SELECT IDROL,IDGRUPMOD_FRONT,ACTIVO
    FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT=0
    ORDER BY IDROL;
  `)).recordset;
  const cohortUsers = (await queryable.request().query(`
    SELECT DISTINCT rg.IDGRUPMOD_FRONT,u.IDUSUARIO,u.IDROL,u.ESTATUS,u.SUC
    FROM dbo.ROL_GRUPMOD_FRONT rg JOIN dbo.USUARIO u ON u.IDROL=rg.IDROL
    WHERE rg.IDGRUPMOD_FRONT IN(3,1003) AND rg.ACTIVO=1
    ORDER BY rg.IDGRUPMOD_FRONT,u.IDROL,u.IDUSUARIO;
  `)).recordset;
  const cohortUserMappings = (await queryable.request().query(`
    SELECT DISTINCT u.IDUSUARIO,u.IDROL,ug.IDGRUPMOD_FRONT,ug.ACTIVO
    FROM dbo.USUARIO u
    JOIN dbo.ROL_GRUPMOD_FRONT rg
      ON rg.IDROL=u.IDROL AND rg.IDGRUPMOD_FRONT IN(3,1003) AND rg.ACTIVO=1
    LEFT JOIN dbo.USR_GRUPMOD_FRONT ug ON ug.IDUSUARIO=u.IDUSUARIO
    ORDER BY u.IDROL,u.IDUSUARIO,ug.IDGRUPMOD_FRONT;
  `)).recordset;
  const frontCrudScope = (await queryable.request().query(`
    SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,
      CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(19),FCNR,126) AS FCNR
    FROM dbo.GRUPMOD_FRONT_PERM
    WHERE IDGRUPMOD_FRONT IN(3,1003) AND IDMOD_FRONT=4
    ORDER BY IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO;
  `)).recordset;
  const legacyPermissions = (await queryable.request().query(`
    SELECT rp.IDROL,rp.IDGRUP_MODULO,g.NOMBRE AS BACKEND_GROUP,
      rp.CAN_READ,rp.CAN_CREATE,rp.CAN_UPDATE,rp.CAN_DELETE,rp.ACTIVO
    FROM dbo.ROL_GRUP_MODULO_PERM rp
    JOIN dbo.GRUP_MODULO g ON g.IDGRUP_MODULO=rp.IDGRUP_MODULO
    JOIN dbo.GRUPMOD_MODULO gm ON gm.IDGRUP_MODULO=rp.IDGRUP_MODULO
    JOIN dbo.MODULO m ON m.IDMODULO=gm.IDMODULO
    WHERE rp.IDGRUP_MODULO IN(3,1003) AND gm.IDMODULO=9
    ORDER BY rp.IDGRUP_MODULO,rp.IDROL;
  `)).recordset;
  const candidateIds = CANDIDATES.map((row) => row.id).join(',');
  const candidateUsers = (await queryable.request().query(`
    SELECT u.IDUSUARIO,u.USERNAME,u.IDROL,u.ESTATUS,u.SUC,
      rg.IDGRUPMOD_FRONT AS FRONT_GROUP_ID,
      CONVERT(bit,CASE WHEN ds.SUC IS NULL THEN 0 ELSE 1 END) AS BRANCH_EXISTS
    FROM dbo.USUARIO u
    LEFT JOIN dbo.DAT_SUC ds ON ds.SUC=u.SUC
    LEFT JOIN dbo.ROL_GRUPMOD_FRONT rg ON rg.IDROL=u.IDROL AND rg.ACTIVO=1
      AND rg.IDGRUPMOD_FRONT IN(3,1003)
    WHERE u.IDUSUARIO IN(${candidateIds})
    ORDER BY u.IDUSUARIO;
  `)).recordset;
  const umsModuleRows = (await queryable.request().query(`
    SELECT MODULO,USUARIO,SUC,ACTIVO,CONVERT(varchar(19),FCNR,126) AS FCNR
    FROM dbo.USR_MOD_SUC
    WHERE UPPER(LTRIM(RTRIM(MODULO)))=N'DAT_CONT_CAPTURA'
    ORDER BY USUARIO,SUC;
  `)).recordset;
  const tableCounts = (await queryable.request().query(`
    SELECT N'GRUPMOD_FRONT_PERM' AS TABLE_NAME,COUNT_BIG(*) AS ROW_COUNT
      FROM dbo.GRUPMOD_FRONT_PERM
    UNION ALL
    SELECT N'USR_MOD_SUC',COUNT_BIG(*) FROM dbo.USR_MOD_SUC;
  `)).recordset;

  return {
    schema,
    frontModule,
    backendModule,
    frontGroups,
    backendGroups,
    frontGroupModules,
    backendGroupModules,
    frontRoleMappings,
    roleTotalMappings,
    cohortUserMappings,
    cohortUsers,
    frontCrudScope,
    legacyPermissions,
    candidateUsers,
    umsModuleRows,
    tableCounts,
  };
}

function writeJson(filePath, value, exclusive = false) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    flag: exclusive ? 'wx' : 'w',
    mode: 0o600,
  });
}

function newRunId() {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 17);
  return `${stamp}-${crypto.randomBytes(4).toString('hex')}`;
}

function maskMessage(error) {
  return String(error?.message ?? error)
    .replaceAll(env.DB_PASS || '__NO_DB_PASS__', '[REDACTED]')
    .replaceAll(env.API_ODOO_TEST || '__NO_ODOO_TEST_KEY__', '[REDACTED]');
}

async function withTransaction(transaction, work) {
  let began = false;
  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    began = true;
    const result = await work(transaction);
    await transaction.commit();
    return result;
  } catch (error) {
    if (began) {
      try { await transaction.rollback(); } catch { /* preserve original failure */ }
    }
    throw error;
  }
}

async function acquireAppLock(transaction) {
  const row = (await transaction.request().query(`
    DECLARE @result int;
    EXEC @result=sys.sp_getapplock
      @Resource=N'IOE:DEV:GRUPMOD_FRONT_PERM:CAPTURAS',
      @LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=0;
    SELECT @result AS result;
  `)).recordset[0];
  if (Number(row?.result) < 0) fail('No se obtuvo app lock de migración; no continuar.');
}

function safeSummary(snapshot) {
  return {
    target: TARGET,
    modules: { front: FRONT, backend: BACKEND },
    groups: GROUPS,
    permissionProposal: FLAGS,
    candidateUsers: snapshot.candidateUsers.map(({ IDUSUARIO, IDROL, ESTATUS, SUC }) => ({ IDUSUARIO, IDROL, ESTATUS, SUC })),
    frontGroupMembershipRows: snapshot.cohortUsers.length,
    frontRoleMappings: snapshot.frontRoleMappings,
    roleTotalMappings: snapshot.roleTotalMappings,
    directUserGroupMappingsInCohort: snapshot.cohortUserMappings.filter((row) => row.IDGRUPMOD_FRONT !== null),
    legacyPermissions: snapshot.legacyPermissions,
    targetCrudRowsBefore: snapshot.frontCrudScope.filter((row) => row.IDMODULO === BACKEND.id).length,
    targetUmsRowsBefore: snapshot.umsModuleRows.length,
    totalCrudRows: snapshot.tableCounts.find((row) => row.TABLE_NAME === 'GRUPMOD_FRONT_PERM')?.ROW_COUNT,
    totalUmsRows: snapshot.tableCounts.find((row) => row.TABLE_NAME === 'USR_MOD_SUC')?.ROW_COUNT,
    schema: {
      primaryKeys: snapshot.schema.primaryKeys.map((row) => `${row.table_name}.${row.column_name}`),
      foreignKeys: snapshot.schema.foreignKeys.map((row) => `${row.child_table}.${row.child_column}->${row.parent_table}.${row.parent_column}`),
      triggerCount: snapshot.schema.triggers.length,
    },
    writes: 0,
  };
}

async function connect() {
  assertTargetConfig();
  const pool = await new sql.ConnectionPool({
    server: TARGET.host,
    port: TARGET.port,
    database: TARGET.database,
    user: env.DB_USER,
    password: env.DB_PASS,
    options: { encrypt: false, trustServerCertificate: true, appName: 'IOE-CAPTURAS-CRUD-DEV-MIGRATION' },
    connectionTimeout: 10000,
    requestTimeout: 120000,
  }).connect();
  try {
    await readIdentity(pool);
    return pool;
  } catch (error) {
    await pool.close();
    throw error;
  }
}

async function runPreflight(pool) {
  const snapshot = await readSnapshot(pool);
  assertExpectedPreflight(snapshot);
  const runId = newRunId();
  const evidencePath = path.join(EVIDENCE_DIR, `preflight_${runId}.json`);
  writeJson(evidencePath, {
    mode: 'READ_ONLY_PREFLIGHT',
    capturedAtUtc: new Date().toISOString(),
    target: TARGET,
    modules: { front: FRONT, backend: BACKEND },
    groups: GROUPS,
    proposal: { permissionFlags: FLAGS, umsModule: UMS_MODULE, candidateIds: CANDIDATES.map((row) => row.id) },
    snapshot,
    snapshotFingerprint: fingerprint(getRollbackScope(snapshot)),
    writes: 0,
  }, true);
  return { summary: safeSummary(snapshot), evidencePath };
}

async function insertRows(transaction, snapshot, createdAt) {
  const crudRequest = transaction.request();
  crudRequest.input('createdAt', sql.NVarChar(19), createdAt);
  const crudResult = await crudRequest.query(`
    INSERT dbo.GRUPMOD_FRONT_PERM
      (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,FCNR)
    VALUES
      (3,4,9,1,1,0,0,1,CONVERT(datetime2(0),@createdAt,126)),
      (1003,4,9,1,1,0,0,1,CONVERT(datetime2(0),@createdAt,126));
    SELECT @@ROWCOUNT AS inserted;
  `);
  if (Number(crudResult.recordset?.[0]?.inserted) !== 2) fail('Inserción CRUD no afectó exactamente dos filas.');

  const umsRequest = transaction.request();
  umsRequest.input('createdAt', sql.NVarChar(19), createdAt);
  umsRequest.input('module', sql.NVarChar(50), UMS_MODULE);
  snapshot.candidateUsers.forEach((user, index) => {
    umsRequest.input(`username${index}`, sql.NVarChar(120), user.USERNAME);
    umsRequest.input(`suc${index}`, sql.NVarChar(20), user.SUC);
  });
  const values = snapshot.candidateUsers.map((_, index) =>
    `(@module,@username${index},@suc${index},1,CONVERT(datetime2(0),@createdAt,126))`).join(',\n      ');
  const umsResult = await umsRequest.query(`
    INSERT dbo.USR_MOD_SUC (MODULO,USUARIO,SUC,ACTIVO,FCNR)
    VALUES ${values};
    SELECT @@ROWCOUNT AS inserted;
  `);
  if (Number(umsResult.recordset?.[0]?.inserted) !== CANDIDATES.length) {
    fail('Inserción UMS no afectó exactamente siete filas.');
  }
}

async function runApply(pool) {
  const preflight = await readSnapshot(pool);
  assertExpectedPreflight(preflight);
  const runId = newRunId();
  const manifestPath = path.join(EVIDENCE_DIR, `apply_manifest_${runId}.json`);
  let manifest;
  const transaction = new sql.Transaction(pool);
  const postimage = await withTransaction(transaction, async (tx) => {
    await readIdentity(tx);
    await acquireAppLock(tx);
    const current = await readSnapshot(tx);
    assertExact(getRollbackScope(current), getRollbackScope(preflight), 'Preflight vs transacción');
    const createdAt = (await tx.request().query(
      `SELECT CONVERT(varchar(19),SYSDATETIME(),126) AS createdAt;`,
    )).recordset[0].createdAt;
    const expectedPostimage = buildExpectedPostimage(preflight, createdAt);
    manifest = {
      schemaVersion: 1,
      state: 'APPLYING',
      runId,
      createdAtUtc: new Date().toISOString(),
      target: TARGET,
      proposal: { front: FRONT, backend: BACKEND, groups: GROUPS, flags: FLAGS, umsModule: UMS_MODULE },
      createdAt,
      preimage: getRollbackScope(preflight),
      expectedPostimage: getRollbackScope(expectedPostimage),
      preimageFingerprint: fingerprint(getRollbackScope(preflight)),
      expectedPostimageFingerprint: fingerprint(getRollbackScope(expectedPostimage)),
    };
    // Persist rollback ownership before first DML. If process dies after commit, this remains usable.
    writeJson(manifestPath, manifest, true);
    await insertRows(tx, preflight, createdAt);
    const after = await readSnapshot(tx);
    assertExact(getRollbackScope(after), getRollbackScope(expectedPostimage), 'Postflight transaccional');
    return after;
  });

  manifest.state = 'APPLIED_DEV_ONLY';
  manifest.committedAtUtc = new Date().toISOString();
  manifest.postimageFingerprint = fingerprint(getRollbackScope(postimage));
  const resultPath = path.join(EVIDENCE_DIR, `apply_result_${runId}.json`);
  writeJson(resultPath, { ...manifest, postimage: getRollbackScope(postimage) }, true);
  return { state: 'APPLIED_DEV_ONLY', runId, permissionRows: 2, umsRows: CANDIDATES.length, manifestPath, resultPath, writes: 9 };
}

function validateManifest(manifest) {
  if (manifest?.schemaVersion !== 1 || !['APPLYING', 'APPLIED_DEV_ONLY'].includes(manifest.state)) {
    fail('Manifiesto no es un apply recuperable de esta migración.');
  }
  assertExact(manifest.target, TARGET, 'Destino del manifiesto');
  const expectedProposal = { front: FRONT, backend: BACKEND, groups: GROUPS, flags: FLAGS, umsModule: UMS_MODULE };
  assertExact(manifest.proposal, expectedProposal, 'Propuesta del manifiesto');
  if (
    fingerprint(manifest.preimage) !== manifest.preimageFingerprint ||
    fingerprint(manifest.expectedPostimage) !== manifest.expectedPostimageFingerprint
  ) fail('Fingerprint del manifiesto no coincide.');
  const candidateUsers = manifest.preimage.candidateUsers;
  const expectedUsers = CANDIDATES.map(({ id, roleId, suc }) => ({
    IDUSUARIO: id,
    IDROL: roleId,
    ESTATUS: 'ACTIVO',
    SUC: suc,
    FRONT_GROUP_ID: roleId === 2 ? 3 : 1003,
    BRANCH_EXISTS: true,
  }));
  assertExact(
    candidateUsers.map(({ IDUSUARIO, IDROL, ESTATUS, SUC, FRONT_GROUP_ID, BRANCH_EXISTS }) => ({ IDUSUARIO, IDROL, ESTATUS, SUC, FRONT_GROUP_ID, BRANCH_EXISTS })),
    expectedUsers,
    'Candidatos del manifiesto',
  );
  const rebuilt = buildExpectedPostimage(manifest.preimage, manifest.createdAt);
  assertExact(getRollbackScope(rebuilt), manifest.expectedPostimage, 'Postimage reconstruido');
}

async function deleteOwnedRows(transaction, manifest) {
  for (const group of GROUPS) {
    const request = transaction.request();
    request.input('createdAt', sql.NVarChar(19), manifest.createdAt);
    request.input('groupId', sql.Int, group.id);
    const result = await request.query(`
      DELETE dbo.GRUPMOD_FRONT_PERM
      WHERE IDGRUPMOD_FRONT=@groupId AND IDMOD_FRONT=4 AND IDMODULO=9
        AND CAN_READ=1 AND CAN_CREATE=1 AND CAN_UPDATE=0 AND CAN_DELETE=0
        AND ACTIVO=1 AND FCNR=CONVERT(datetime2(0),@createdAt,126);
      SELECT @@ROWCOUNT AS deleted;
    `);
    if (Number(result.recordset?.[0]?.deleted) !== 1) fail(`Rollback no demostró propiedad exacta del permiso grupo ${group.id}.`);
  }
  for (const user of manifest.preimage.candidateUsers) {
    const request = transaction.request();
    request.input('createdAt', sql.NVarChar(19), manifest.createdAt);
    request.input('username', sql.NVarChar(120), user.USERNAME);
    request.input('suc', sql.NVarChar(20), user.SUC);
    const result = await request.query(`
      DELETE dbo.USR_MOD_SUC
      WHERE MODULO=N'DAT_CONT_CAPTURA' AND USUARIO=@username AND SUC=@suc
        AND ACTIVO=1 AND FCNR=CONVERT(datetime2(0),@createdAt,126);
      SELECT @@ROWCOUNT AS deleted;
    `);
    if (Number(result.recordset?.[0]?.deleted) !== 1) fail(`Rollback no demostró propiedad exacta de UMS ${user.IDUSUARIO}.`);
  }
}

async function runRollback(pool, manifestPath, verifyOnly = false) {
  if (!manifestPath) fail('Falta ruta al manifiesto de apply.');
  const resolvedManifest = path.resolve(manifestPath);
  const manifest = JSON.parse(fs.readFileSync(resolvedManifest, 'utf8'));
  validateManifest(manifest);
  const transaction = new sql.Transaction(pool);
  const result = await withTransaction(transaction, async (tx) => {
    await readIdentity(tx);
    await acquireAppLock(tx);
    const current = await readSnapshot(tx);
    const currentScope = getRollbackScope(current);
    if (canonicalJson(currentScope) === canonicalJson(manifest.preimage)) {
      return { state: 'ALREADY_AT_PREIMAGE', writes: 0, currentFingerprint: fingerprint(currentScope) };
    }
    assertExact(currentScope, manifest.expectedPostimage, 'Rollback ownership/postimage');
    if (verifyOnly) {
      return { state: 'POSTIMAGE_VERIFIED', writes: 0, currentFingerprint: fingerprint(currentScope) };
    }
    await deleteOwnedRows(tx, manifest);
    const after = await readSnapshot(tx);
    assertExact(getRollbackScope(after), manifest.preimage, 'Rollback postflight');
    return { state: 'ROLLED_BACK', writes: 9, currentFingerprint: fingerprint(getRollbackScope(after)) };
  });
  const runId = newRunId();
  const prefix = verifyOnly ? 'verify_rollback' : 'rollback_result';
  const evidencePath = path.join(EVIDENCE_DIR, `${prefix}_${manifest.runId}_${runId}.json`);
  writeJson(evidencePath, {
    mode: verifyOnly ? 'VERIFY_ROLLBACK_DEV_ONLY' : 'ROLLBACK_DEV_ONLY',
    state: result.state,
    capturedAtUtc: new Date().toISOString(),
    target: TARGET,
    applyManifest: resolvedManifest,
    applyRunId: manifest.runId,
    ownershipProof: {
      preimageFingerprint: manifest.preimageFingerprint,
      expectedPostimageFingerprint: manifest.expectedPostimageFingerprint,
      currentFingerprint: result.currentFingerprint,
    },
    writes: result.writes,
  }, true);
  return { ...result, evidencePath };
}

function parseArgs(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--preflight')) return { mode: 'preflight' };
  if (args.length === 1 && args[0] === '--apply') return { mode: 'apply' };
  if (args.length === 2 && args[0] === '--rollback') return { mode: 'rollback', manifestPath: args[1] };
  if (args.length === 2 && args[0] === '--verify-rollback') return { mode: 'verify-rollback', manifestPath: args[1] };
  fail('Uso: node manage-capturas-permissions-dev.cjs [--preflight | --apply | --verify-rollback <manifest.json> | --rollback <manifest.json>]');
}

async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  let pool;
  try {
    pool = await connect();
    if (options.mode === 'preflight') {
      const result = await runPreflight(pool);
      process.stdout.write(`${JSON.stringify({ result: 'PREFLIGHT_ONLY', ...result.summary, evidencePath: path.relative(repoRoot, result.evidencePath) }, null, 2)}\n`);
      return;
    }
    if (options.mode === 'apply') {
      const result = await runApply(pool);
      process.stdout.write(`${JSON.stringify({ target: TARGET, ...result }, null, 2)}\n`);
      return;
    }
    const result = await runRollback(pool, options.manifestPath, options.mode === 'verify-rollback');
    process.stdout.write(`${JSON.stringify({ target: TARGET, ...result }, null, 2)}\n`);
  } finally {
    if (pool) await pool.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${maskMessage(error)}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  assertExact,
  buildExpectedPostimage,
  canonicalJson,
  fingerprint,
  getRollbackScope,
  parseArgs,
  withTransaction,
};
