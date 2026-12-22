const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const target = Object.freeze({
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  serverName: 'dd7842d7ba7e',
});
const frontCode = 'DAT_JAA_MB51';
const backendCode = 'dat-cmov';
const backendName = 'Clases de movimiento';
const sourceBackendCodes = ['datmb51', 'datart'];
const expectedGroups = [3, 7003, 9006, 12006, 13006, 13007];
const outputDir = path.join(root, 'outputs', 'dat_cmov_front_crud_dev_20261221');
const action = String(process.argv[2] ?? '').trim().toLowerCase();
const argument = String(process.argv[3] ?? '').trim();

if (!['--preflight', '--apply', '--verify', '--rollback'].includes(action)) {
  throw new Error(
    'Uso: node sql/2026-12-21_dat_cmov_front_crud_dev.cjs --preflight | --apply <preflight.json> | --verify <stamp> | --rollback <stamp>',
  );
}
if (['--apply', '--verify', '--rollback'].includes(action) && !argument) {
  throw new Error(`${action} requiere argumento exacto.`);
}
if (
  env.DB_HOST?.trim() !== target.host ||
  Number(env.DB_PORT) !== target.port ||
  env.DB_NAME?.trim() !== target.database ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  throw new Error('DB target mismatch; no se abrió conexión.');
}

const pool = new sql.ConnectionPool({
  server: target.host,
  port: target.port,
  database: target.database,
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  connectionTimeout: 10000,
  requestTimeout: 30000,
});

const tables = ['MODULO', 'MOD_FRONT', 'GRUPMOD_FRONT', 'GRUPMOD_FRONT_MOD', 'GRUPMOD_FRONT_PERM'];
const requiredColumns = {
  MODULO: ['IDMODULO', 'CODIGO', 'NOMBRE', 'ACTIVO', 'FCNR'],
  MOD_FRONT: ['IDMOD_FRONT', 'CODIGO', 'ACTIVO'],
  GRUPMOD_FRONT: ['IDGRUPMOD_FRONT', 'NOMBRE', 'ACTIVO'],
  GRUPMOD_FRONT_MOD: ['IDGRUPMOD_FRONT', 'IDMOD_FRONT'],
  GRUPMOD_FRONT_PERM: [
    'IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO', 'CAN_READ', 'CAN_CREATE',
    'CAN_UPDATE', 'CAN_DELETE', 'ACTIVO', 'FCNR',
  ],
};
const requiredColumnShapes = [
  ['MODULO', 'IDMODULO', 'int', undefined, true],
  ['MODULO', 'CODIGO', 'nvarchar', 100, false],
  ['MODULO', 'NOMBRE', 'nvarchar', 200, false],
  ['MODULO', 'ACTIVO', 'bit', 1, false],
  ['MODULO', 'FCNR', 'datetime2', 6, false],
  ['MOD_FRONT', 'IDMOD_FRONT', 'int', undefined, true],
  ['MOD_FRONT', 'CODIGO', 'nvarchar', 100, false],
  ['MOD_FRONT', 'ACTIVO', 'bit', 1, false],
  ['GRUPMOD_FRONT', 'IDGRUPMOD_FRONT', 'int', undefined, true],
  ['GRUPMOD_FRONT', 'NOMBRE', 'nvarchar', 200, false],
  ['GRUPMOD_FRONT', 'ACTIVO', 'bit', 1, false],
  ['GRUPMOD_FRONT_MOD', 'IDGRUPMOD_FRONT', 'int', 4, false],
  ['GRUPMOD_FRONT_MOD', 'IDMOD_FRONT', 'int', 4, false],
  ['GRUPMOD_FRONT_PERM', 'IDGRUPMOD_FRONT', 'int', 4, false],
  ['GRUPMOD_FRONT_PERM', 'IDMOD_FRONT', 'int', 4, false],
  ['GRUPMOD_FRONT_PERM', 'IDMODULO', 'int', 4, false],
  ['GRUPMOD_FRONT_PERM', 'CAN_READ', 'bit', 1, false],
  ['GRUPMOD_FRONT_PERM', 'CAN_CREATE', 'bit', 1, false],
  ['GRUPMOD_FRONT_PERM', 'CAN_UPDATE', 'bit', 1, false],
  ['GRUPMOD_FRONT_PERM', 'CAN_DELETE', 'bit', 1, false],
  ['GRUPMOD_FRONT_PERM', 'ACTIVO', 'bit', 1, false],
  ['GRUPMOD_FRONT_PERM', 'FCNR', 'datetime2', 6, false],
];

function bool(value) {
  return value === true || Number(value) === 1;
}

function token(value) {
  return String(value).replace(/[^0-9A-Za-z_-]/g, '_');
}

function writeEvidence(name, value) {
  fs.mkdirSync(outputDir, { recursive: true });
  const file = path.join(outputDir, name);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  return file;
}

function readEvidence(name) {
  const resolved = path.resolve(outputDir, name);
  if (!resolved.startsWith(`${path.resolve(outputDir)}${path.sep}`)) {
    throw new Error('Ruta de evidencia fuera del directorio DEV esperado.');
  }
  return JSON.parse(fs.readFileSync(resolved, 'utf8'));
}

function sourceMapState() {
  const file = path.join(root, 'src', 'modules', 'access', 'front-backend-catalog.ts');
  const source = fs.readFileSync(file, 'utf8');
  const match = source.match(/^\s*DAT_JAA_MB51:\s*\[([^\]]*)\]/m);
  const backends = match
    ? [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1].toLowerCase())
    : [];
  const expected = [...sourceBackendCodes, backendCode].map((item) => item.toLowerCase());
  return {
    file: 'src/modules/access/front-backend-catalog.ts',
    backends,
    expectedBackends: expected,
    ready: expected.every((item) => backends.includes(item)) && backends.length === expected.length,
  };
}

async function assertIdentity(request) {
  const result = await request.query(`
    SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName,
           d.state_desc AS state, d.is_read_only AS isReadOnly
    FROM sys.databases d WHERE d.name = DB_NAME();
  `);
  const identity = result.recordset[0];
  if (
    identity?.databaseName !== target.database || identity?.serverName !== target.serverName ||
    identity?.state !== 'ONLINE' || bool(identity?.isReadOnly)
  ) {
    throw new Error('Conexión no coincide con la identidad exacta IOEDESARROLLO ONLINE escribible.');
  }
  return identity;
}

async function readSchema(request, lock) {
  const hint = lock ? ' WITH (HOLDLOCK)' : '';
  const ids = tables.map((table) => `OBJECT_ID(N'dbo.${table}', N'U')`).join(', ');
  const result = await request.query(`
    SELECT s.name AS schemaName, t.name AS tableName, c.column_id AS ordinal,
           c.name AS columnName, ty.name AS typeName, c.max_length AS maxLength,
           c.is_nullable AS isNullable, c.is_identity AS isIdentity,
           dc.definition AS defaultDefinition
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
    JOIN sys.columns c ON c.object_id = t.object_id
    JOIN sys.types ty ON ty.user_type_id = c.user_type_id
    LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
    WHERE t.object_id IN (${ids})
    ORDER BY t.name, c.column_id;

    SELECT s.name AS schemaName, t.name AS tableName, i.name AS indexName,
           i.type_desc AS typeDesc, i.is_unique AS isUnique,
           i.is_primary_key AS isPrimaryKey, i.is_unique_constraint AS isUniqueConstraint,
           ic.key_ordinal AS keyOrdinal, ic.is_included_column AS isIncluded,
           c.name AS columnName
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
    JOIN sys.indexes i ON i.object_id = t.object_id
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE t.object_id IN (${ids}) AND i.index_id > 0
    ORDER BY t.name, i.name, ic.key_ordinal, ic.index_column_id;

    SELECT fk.name AS constraintName, fk.is_disabled AS isDisabled,
           fk.is_not_trusted AS isNotTrusted,
           ps.name AS parentSchema, pt.name AS parentTable, pc.name AS parentColumn,
           rs.name AS referencedSchema, rt.name AS referencedTable, rc.name AS referencedColumn,
           fkc.constraint_column_id AS ordinal
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    JOIN sys.tables pt ON pt.object_id = fkc.parent_object_id
    JOIN sys.schemas ps ON ps.schema_id = pt.schema_id
    JOIN sys.columns pc ON pc.object_id = pt.object_id AND pc.column_id = fkc.parent_column_id
    JOIN sys.tables rt ON rt.object_id = fkc.referenced_object_id
    JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
    JOIN sys.columns rc ON rc.object_id = rt.object_id AND rc.column_id = fkc.referenced_column_id
    WHERE fk.parent_object_id IN (${ids}) OR fk.referenced_object_id IN (${ids})
    ORDER BY pt.name, fk.name, fkc.constraint_column_id;

    SELECT s.name AS schemaName, t.name AS tableName, tr.name AS triggerName,
           tr.is_disabled AS isDisabled, tr.is_instead_of_trigger AS isInsteadOf
    FROM sys.triggers tr JOIN sys.tables t ON t.object_id = tr.parent_id
    JOIN sys.schemas s ON s.schema_id = t.schema_id
    WHERE tr.parent_id IN (${ids}) ORDER BY t.name, tr.name;
  `);
  const [columns = [], indexes = [], foreignKeys = [], triggers = []] = result.recordsets;
  return { columns, indexes, foreignKeys, triggers };
}

async function readSnapshot(request, lock = false) {
  const identity = await assertIdentity(request);
  const hint = lock ? ' WITH (UPDLOCK, HOLDLOCK)' : '';
  const schema = await readSchema(request, lock);
  const codes = [backendCode, ...sourceBackendCodes];
  const modules = await request
    .input('targetCode', sql.NVarChar(100), codes[0])
    .input('sourceCode1', sql.NVarChar(100), codes[1])
    .input('sourceCode2', sql.NVarChar(100), codes[2])
    .query(`
      SELECT IDMODULO AS id, CODIGO AS code, NOMBRE AS name, ACTIVO AS active,
             CONVERT(varchar(33), FCNR, 126) AS createdAt
      FROM dbo.MODULO${hint}
      WHERE UPPER(LTRIM(RTRIM(CODIGO))) IN (@targetCode,@sourceCode1,@sourceCode2)
      ORDER BY CODIGO;
    `);
  const fronts = await request
    .input('frontCode', sql.NVarChar(100), frontCode)
    .query(`
      SELECT IDMOD_FRONT AS id, CODIGO AS code, ACTIVO AS active
      FROM dbo.MOD_FRONT${hint}
      WHERE UPPER(LTRIM(RTRIM(CODIGO))) = UPPER(LTRIM(RTRIM(@frontCode)));
    `);
  const frontId = Number(fronts.recordset[0]?.id ?? 0);
  const linkedGroups = frontId
    ? await request.query(`
        SELECT gm.IDGRUPMOD_FRONT AS groupId, g.NOMBRE AS name, g.ACTIVO AS active
        FROM dbo.GRUPMOD_FRONT_MOD gm${hint}
        JOIN dbo.GRUPMOD_FRONT g${hint} ON g.IDGRUPMOD_FRONT = gm.IDGRUPMOD_FRONT
        WHERE gm.IDMOD_FRONT = ${frontId}
        ORDER BY gm.IDGRUPMOD_FRONT;
      `)
    : { recordset: [] };
  const permissions = frontId
    ? await request.query(`
        SELECT p.IDGRUPMOD_FRONT AS groupId, p.IDMOD_FRONT AS frontId,
               p.IDMODULO AS moduleId, m.CODIGO AS backend,
               p.CAN_READ AS canRead, p.CAN_CREATE AS canCreate,
               p.CAN_UPDATE AS canUpdate, p.CAN_DELETE AS canDelete,
               p.ACTIVO AS active, CONVERT(varchar(33), p.FCNR, 126) AS createdAt
        FROM dbo.GRUPMOD_FRONT_PERM p${hint}
        JOIN dbo.MODULO m${hint} ON m.IDMODULO = p.IDMODULO
        WHERE p.IDMOD_FRONT = ${frontId}
          AND UPPER(LTRIM(RTRIM(m.CODIGO))) IN (@targetCode,@sourceCode1,@sourceCode2)
        ORDER BY p.IDGRUPMOD_FRONT, m.CODIGO;
      `)
    : { recordset: [] };
  const groupIds = [...new Set([...expectedGroups, 0])];
  const groupList = groupIds.join(',');
  const membership = await request.query(`
    SELECT g.IDGRUPMOD_FRONT AS groupId,
      (SELECT COUNT_BIG(*) FROM dbo.ROL_GRUPMOD_FRONT r
       WHERE r.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND r.ACTIVO = 1) AS activeRoleLinks,
      (SELECT COUNT_BIG(*) FROM dbo.USR_GRUPMOD_FRONT u
       WHERE u.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND u.ACTIVO = 1) AS activeDirectLinks
    FROM dbo.GRUPMOD_FRONT g${hint}
    WHERE g.IDGRUPMOD_FRONT IN (${groupList}) ORDER BY g.IDGRUPMOD_FRONT;

    WITH directAssignments AS (
      SELECT DISTINCT u.IDUSUARIO, d.IDGRUPMOD_FRONT
      FROM dbo.USUARIO u JOIN dbo.USR_GRUPMOD_FRONT d${hint}
        ON d.IDUSUARIO = u.IDUSUARIO AND d.ACTIVO = 1
      WHERE u.ESTATUS = N'ACTIVO'
    ), effectiveAssignments AS (
      SELECT IDUSUARIO, IDGRUPMOD_FRONT FROM directAssignments
      UNION ALL
      SELECT u.IDUSUARIO, r.IDGRUPMOD_FRONT
      FROM dbo.USUARIO u JOIN dbo.ROL_GRUPMOD_FRONT r${hint} ON r.IDROL = u.IDROL AND r.ACTIVO = 1
      WHERE u.ESTATUS = N'ACTIVO'
        AND NOT EXISTS (
          SELECT 1 FROM dbo.USR_GRUPMOD_FRONT d${hint}
          WHERE d.IDUSUARIO = u.IDUSUARIO AND d.ACTIVO = 1
        )
    )
    SELECT IDGRUPMOD_FRONT AS groupId, COUNT_BIG(DISTINCT IDUSUARIO) AS effectiveUsers
    FROM effectiveAssignments WHERE IDGRUPMOD_FRONT IN (${groupList})
    GROUP BY IDGRUPMOD_FRONT ORDER BY IDGRUPMOD_FRONT;
  `);
  const ums = await request
    .input('umsCode', sql.NVarChar(100), frontCode)
    .query(`
      SELECT COUNT_BIG(*) AS totalRows,
             SUM(CASE WHEN ACTIVO = 1 THEN CONVERT(bigint,1) ELSE CONVERT(bigint,0) END) AS activeRows
      FROM dbo.USR_MOD_SUC${hint}
      WHERE UPPER(LTRIM(RTRIM(MODULO))) = UPPER(LTRIM(RTRIM(@umsCode)));
    `);
  return {
    identity,
    schema,
    modules: modules.recordset,
    front: fronts.recordset,
    linkedGroups: linkedGroups.recordset,
    permissions: permissions.recordset,
    membership: membership.recordsets[0] ?? [],
    effectiveAudience: membership.recordsets[1] ?? [],
    ums: ums.recordset[0] ?? { totalRows: '0', activeRows: '0' },
    sourceMap: sourceMapState(),
  };
}

function indexKeys(indexes, tableName, predicate) {
  const byName = new Map();
  for (const row of indexes.filter((item) => item.tableName === tableName && predicate(item))) {
    if (!byName.has(row.indexName)) byName.set(row.indexName, []);
    if (!bool(row.isIncluded) && Number(row.keyOrdinal) > 0) {
      byName.get(row.indexName)[Number(row.keyOrdinal) - 1] = row.columnName;
    }
  }
  return [...byName.values()].map((keys) => keys.filter(Boolean));
}

function sameColumns(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function schemaState(schema) {
  const columnsByTable = new Map();
  for (const row of schema.columns) {
    if (!columnsByTable.has(row.tableName)) columnsByTable.set(row.tableName, new Set());
    columnsByTable.get(row.tableName).add(row.columnName);
  }
  const columnsPresent = Object.entries(requiredColumns).every(([table, required]) =>
    required.every((name) => columnsByTable.get(table)?.has(name)),
  );
  const columnShapeMismatches = requiredColumnShapes.flatMap(([tableName, columnName, typeName, minimumLength, identity]) => {
    const column = schema.columns.find((row) => row.tableName === tableName && row.columnName === columnName);
    if (!column || column.typeName !== typeName || bool(column.isNullable) ||
        (minimumLength !== undefined && Number(column.maxLength) < minimumLength) ||
        (identity !== undefined && bool(column.isIdentity) !== identity)) {
      return [{ tableName, columnName, expectedType: typeName, minimumLength, identity, actual: column ?? null }];
    }
    return [];
  });
  const columnShapesReady = columnShapeMismatches.length === 0;
  const primary = (table, columns) => indexKeys(schema.indexes, table, (row) => bool(row.isPrimaryKey))
    .some((actual) => sameColumns(actual, columns));
  const unique = (table, columns) => indexKeys(schema.indexes, table, (row) => bool(row.isUnique))
    .some((actual) => sameColumns(actual, columns));
  const keys = {
    moduloPk: primary('MODULO', ['IDMODULO']),
    moduloUniqueCode: unique('MODULO', ['CODIGO']),
    frontPk: primary('MOD_FRONT', ['IDMOD_FRONT']),
    frontUniqueCode: unique('MOD_FRONT', ['CODIGO']),
    groupPk: primary('GRUPMOD_FRONT', ['IDGRUPMOD_FRONT']),
    groupFrontUnique: unique('GRUPMOD_FRONT_MOD', ['IDGRUPMOD_FRONT', 'IDMOD_FRONT']),
    permissionUnique: unique('GRUPMOD_FRONT_PERM', ['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO']),
  };
  const requiredFks = [
    { parentTable: 'GRUPMOD_FRONT_MOD', parentColumns: ['IDGRUPMOD_FRONT'], referencedTable: 'GRUPMOD_FRONT', referencedColumns: ['IDGRUPMOD_FRONT'] },
    { parentTable: 'GRUPMOD_FRONT_MOD', parentColumns: ['IDMOD_FRONT'], referencedTable: 'MOD_FRONT', referencedColumns: ['IDMOD_FRONT'] },
    { parentTable: 'GRUPMOD_FRONT_PERM', parentColumns: ['IDGRUPMOD_FRONT', 'IDMOD_FRONT'], referencedTable: 'GRUPMOD_FRONT_MOD', referencedColumns: ['IDGRUPMOD_FRONT', 'IDMOD_FRONT'] },
    { parentTable: 'GRUPMOD_FRONT_PERM', parentColumns: ['IDMODULO'], referencedTable: 'MODULO', referencedColumns: ['IDMODULO'] },
  ];
  const fks = requiredFks.map((required) => {
    const candidates = new Map();
    for (const row of schema.foreignKeys.filter((item) =>
      item.parentTable === required.parentTable && item.referencedTable === required.referencedTable,
    )) {
      if (!candidates.has(row.constraintName)) candidates.set(row.constraintName, []);
      candidates.get(row.constraintName).push(row);
    }
    const present = [...candidates.values()].some((rows) => {
      const ordered = [...rows].sort((a, b) => Number(a.ordinal) - Number(b.ordinal));
      return ordered.length === required.parentColumns.length &&
        ordered.every((row, index) =>
          row.parentColumn === required.parentColumns[index] &&
          row.referencedColumn === required.referencedColumns[index] &&
          !bool(row.isDisabled) && !bool(row.isNotTrusted),
        );
    });
    return { ...required, present };
  });
  const activeTriggers = schema.triggers.filter((row) => !bool(row.isDisabled));
  const triggersSafe = !activeTriggers.some((row) => ['MODULO', 'GRUPMOD_FRONT_PERM'].includes(row.tableName));
  const ready = columnsPresent && columnShapesReady && Object.values(keys).every(Boolean) && fks.every((item) => item.present) && triggersSafe;
  return { columnsPresent, columnShapesReady, columnShapeMismatches, keys, fks, activeTriggers, triggersSafe, ready };
}

function auditState(snapshot) {
  const schema = schemaState(snapshot.schema);
  const front = snapshot.front.length === 1 && bool(snapshot.front[0].active);
  const linked = snapshot.linkedGroups.map((row) => Number(row.groupId)).sort((a, b) => a - b);
  const expected = [...expectedGroups].sort((a, b) => a - b);
  const groupsReady = sameColumns(linked, expected) && snapshot.linkedGroups.every((row) => bool(row.active));
  const moduleRows = snapshot.modules.filter((row) => row.code.toLowerCase() === backendCode);
  const sourceModules = snapshot.modules.filter((row) => sourceBackendCodes.includes(row.code.toLowerCase()));
  const sourceModuleCounts = sourceBackendCodes.map((code) => ({
    code,
    rows: sourceModules.filter((row) => row.code.toLowerCase() === code).length,
  }));
  const modulesReady = sourceBackendCodes.every((code) => sourceModules.filter((row) => row.code.toLowerCase() === code).length === 1)
    && sourceModules.every((row) => bool(row.active))
    && moduleRows.length <= 1 && moduleRows.every((row) => bool(row.active));
  const sourceRows = snapshot.permissions.filter((row) => sourceBackendCodes.includes(row.backend.toLowerCase()));
  const sourceReady = sourceRows.length === expectedGroups.length * sourceBackendCodes.length && sourceRows.every((row) => bool(row.active));
  const targetRows = snapshot.permissions.filter((row) => row.backend.toLowerCase() === backendCode);
  const targetEmpty = targetRows.length === 0;
  const ready = front && groupsReady && modulesReady && sourceReady && targetEmpty && schema.ready && snapshot.sourceMap.ready;
  return {
    schema,
    front,
    groupsReady,
    modulesReady,
    sourceModuleCounts,
    sourceReady,
    targetEmpty,
    sourceRows: sourceRows.length,
    targetRows: targetRows.length,
    ready,
    reasons: [
      !front && 'Front activo DAT_JAA_MB51 único requerido',
      !groupsReady && 'Vínculos activos no coinciden con seis grupos esperados',
      !modulesReady && 'Backends fuente ausentes/inactivos o dat-cmov duplicado/inactivo',
      !sourceReady && 'Se requieren 12 grants activos fuente (dos por grupo)',
      !targetEmpty && 'Ya existen grants dat-cmov; apply no sobrescribe',
      !schema.ready && 'Esquema real no cumple columnas/PK/únicos/FK/triggers verificados',
      !snapshot.sourceMap.ready && 'Mapa fuente no incluye los tres Backends MB51 esperados',
    ].filter(Boolean),
  };
}

function canonicalHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function snapshotHash(snapshot) {
  return canonicalHash(snapshot);
}

function sanitizeStamp(stamp) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(stamp)) {
    throw new Error('Sello debe ser YYYY-MM-DDTHH:mm:ss exacto.');
  }
  return stamp;
}

function deriveFlags(snapshot) {
  const source = snapshot.permissions.filter((row) => sourceBackendCodes.includes(row.backend.toLowerCase()) && bool(row.active));
  return expectedGroups.map((groupId) => {
    const rows = source.filter((row) => Number(row.groupId) === groupId);
    const backends = new Set(rows.map((row) => row.backend.toLowerCase()));
    if (rows.length !== sourceBackendCodes.length || sourceBackendCodes.some((code) => !backends.has(code))) {
      throw new Error(`Fuentes incompletas para grupo ${groupId}.`);
    }
    return {
      groupId,
      canRead: rows.some((row) => bool(row.canRead)),
      canCreate: rows.some((row) => bool(row.canCreate)),
      canUpdate: rows.some((row) => bool(row.canUpdate)),
      canDelete: rows.some((row) => bool(row.canDelete)),
    };
  });
}

function assertPreflight(preflight) {
  const capturedAtMs = Date.parse(preflight?.capturedAtUtc);
  const ageMs = Date.now() - capturedAtMs;
  const metadataReady =
    JSON.stringify(preflight?.target) === JSON.stringify(target) &&
    preflight?.frontCode === frontCode &&
    preflight?.backendCode === backendCode &&
    preflight?.backendName === backendName &&
    JSON.stringify(preflight?.sourceBackendCodes) === JSON.stringify(sourceBackendCodes) &&
    JSON.stringify(preflight?.expectedGroups) === JSON.stringify(expectedGroups);
  const auditReady = preflight?.snapshot && auditState(preflight.snapshot).ready;
  if (
    preflight?.identity?.databaseName !== target.database ||
    preflight?.identity?.serverName !== target.serverName ||
    !Number.isFinite(capturedAtMs) || ageMs < 0 || ageMs > 60 * 60 * 1000 ||
    !metadataReady ||
    preflight?.audit?.ready !== true ||
    !auditReady ||
    snapshotHash(preflight.snapshot) !== preflight.snapshotHash
  ) {
    throw new Error('Preflight ausente, vencido, bloqueado o alterado; no se aplica.');
  }
}

function rowsEqual(actual, expected) {
  const normalize = (rows) => rows
    .map((row) => ({
      groupId: Number(row.groupId),
      frontId: Number(row.frontId),
      moduleId: Number(row.moduleId),
      backend: row.backend.toLowerCase(),
      canRead: bool(row.canRead),
      canCreate: bool(row.canCreate),
      canUpdate: bool(row.canUpdate),
      canDelete: bool(row.canDelete),
      active: bool(row.active),
      createdAt: String(row.createdAt ?? '').slice(0, 19),
    }))
    .sort((a, b) => a.groupId - b.groupId || a.frontId - b.frontId || a.moduleId - b.moduleId);
  return JSON.stringify(normalize(actual)) === JSON.stringify(normalize(expected));
}

async function readTargetRows(request, frontId, lock = false) {
  const hint = lock ? ' WITH (UPDLOCK, HOLDLOCK)' : '';
  return (await request
    .input('targetCode', sql.NVarChar(100), backendCode)
    .input('frontId', sql.Int, Number(frontId))
    .query(`
      SELECT p.IDGRUPMOD_FRONT AS groupId, p.IDMOD_FRONT AS frontId,
             p.IDMODULO AS moduleId, m.CODIGO AS backend,
             p.CAN_READ AS canRead, p.CAN_CREATE AS canCreate,
             p.CAN_UPDATE AS canUpdate, p.CAN_DELETE AS canDelete,
             p.ACTIVO AS active, CONVERT(varchar(33), p.FCNR, 126) AS createdAt
      FROM dbo.GRUPMOD_FRONT_PERM p${hint}
      JOIN dbo.MODULO m${hint} ON m.IDMODULO = p.IDMODULO
      WHERE p.IDMOD_FRONT=@frontId
        AND UPPER(LTRIM(RTRIM(m.CODIGO))) = UPPER(LTRIM(RTRIM(@targetCode)))
      ORDER BY p.IDGRUPMOD_FRONT,p.IDMOD_FRONT,p.IDMODULO;
    `)).recordset;
}

function expectedGrantRows(frontId, moduleId, stamp, flags) {
  return flags.map((row) => ({
    groupId: row.groupId,
    frontId,
    moduleId,
    backend: backendCode,
    canRead: row.canRead,
    canCreate: row.canCreate,
    canUpdate: row.canUpdate,
    canDelete: row.canDelete,
    active: true,
    createdAt: stamp,
  }));
}

async function checkOtherModuleReferences(transaction, moduleId, schema) {
  const incoming = [...new Map(schema.foreignKeys
    .filter((row) => row.referencedTable === 'MODULO' && row.referencedColumn === 'IDMODULO')
    .map((row) => [`${row.parentSchema}.${row.parentTable}.${row.parentColumn}`, row])).values()];
  const counts = [];
  for (const row of incoming) {
    const quote = (name) => `[${String(name).replaceAll(']', ']]')}]`;
    const result = await new sql.Request(transaction)
      .input('moduleId', sql.Int, moduleId)
      .query(`SELECT COUNT_BIG(*) AS rows FROM ${quote(row.parentSchema)}.${quote(row.parentTable)} WHERE ${quote(row.parentColumn)} = @moduleId;`);
    counts.push({ table: row.parentTable, column: row.parentColumn, rows: String(result.recordset[0]?.rows ?? '0') });
  }
  return counts;
}

async function runPreflight() {
  const snapshot = await readSnapshot(pool.request());
  const audit = auditState(snapshot);
  const capturedAtUtc = new Date().toISOString();
  const preflight = {
    target,
    identity: snapshot.identity,
    capturedAtUtc,
    operation: 'SELECT-only preflight; no DDL/DML',
    frontCode,
    backendCode,
    backendName,
    sourceBackendCodes,
    expectedGroups,
    snapshot,
    snapshotHash: snapshotHash(snapshot),
    audit,
  };
  const file = writeEvidence(`preflight_${token(capturedAtUtc)}.json`, preflight);
  process.stdout.write(JSON.stringify({ file, capturedAtUtc, identity: snapshot.identity, audit, snapshotHash: preflight.snapshotHash }) + '\n');
}

async function runApply() {
  const preflightName = path.basename(argument);
  if (!/^preflight_[0-9A-Za-z_-]+\.json$/.test(preflightName)) throw new Error('Use el nombre exacto del preflight generado.');
  const preflight = readEvidence(preflightName);
  assertPreflight(preflight);
  const stamp = new Date().toISOString().slice(0, 19);
  const stampToken = token(stamp);
  const flags = deriveFlags(preflight.snapshot);
  const intentFile = `intent_${stampToken}.json`;
  const intent = {
    target,
    stamp,
    preflightFile: preflightName,
    preflightHash: preflight.snapshotHash,
    frontCode,
    backendCode,
    backendName,
    sourceBackendCodes,
    flags,
    createdModule: preflight.snapshot.modules.every((row) => row.code.toLowerCase() !== backendCode),
    status: 'PREPARED; if commit outcome is uncertain, use exact-stamp verify/rollback only',
  };
  writeEvidence(intentFile, intent);

  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = new sql.Request(tx);
    const current = await readSnapshot(request, true);
    if (snapshotHash(current) !== preflight.snapshotHash) {
      throw new Error('DEV cambió desde preflight; transacción cancelada sin insertar.');
    }
    const audit = auditState(current);
    if (!audit.ready) throw new Error(`Apply bloqueado: ${audit.reasons.join('; ')}`);

    let module = current.modules.find((row) => row.code.toLowerCase() === backendCode);
    if (!module) {
      const inserted = await new sql.Request(tx)
        .input('backendCode', sql.NVarChar(100), backendCode)
        .input('backendName', sql.NVarChar(200), backendName)
        .input('stamp', sql.VarChar(19), stamp)
        .query(`
          INSERT INTO dbo.MODULO (CODIGO,NOMBRE,ACTIVO,FCNR)
          OUTPUT inserted.IDMODULO AS id, inserted.CODIGO AS code,
                 inserted.NOMBRE AS name, inserted.ACTIVO AS active,
                 CONVERT(varchar(33),inserted.FCNR,126) AS createdAt
          VALUES (@backendCode,@backendName,1,CONVERT(datetime2(0),@stamp,126));
        `);
      module = inserted.recordset[0];
      if (!module || !bool(module.active)) throw new Error('No se creó dat-cmov activo.');
    }
    const frontId = Number(current.front[0].id);
    const computed = deriveFlags(current);
    const sourceIds = new Map(current.modules
      .filter((row) => sourceBackendCodes.includes(row.code.toLowerCase()))
      .map((row) => [row.code.toLowerCase(), Number(row.id)]));
    const sourceIdsCsv = sourceBackendCodes.map((code) => sourceIds.get(code)).join(',');
    const sourceGroupIdsCsv = expectedGroups.join(',');
    const result = await new sql.Request(tx)
      .input('frontId', sql.Int, frontId)
      .input('moduleId', sql.Int, Number(module.id))
      .input('stamp', sql.VarChar(19), stamp)
      .query(`
        IF EXISTS (
          SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK)
          WHERE IDMOD_FRONT=@frontId AND IDMODULO=@moduleId
        ) THROW 51100,'dat-cmov grants appeared after preflight; abort without overwrite.',1;

        WITH sourceFlags AS (
          SELECT p.IDGRUPMOD_FRONT,
                 MAX(CONVERT(int,p.CAN_READ)) AS CAN_READ,
                 MAX(CONVERT(int,p.CAN_CREATE)) AS CAN_CREATE,
                 MAX(CONVERT(int,p.CAN_UPDATE)) AS CAN_UPDATE,
                 MAX(CONVERT(int,p.CAN_DELETE)) AS CAN_DELETE
          FROM dbo.GRUPMOD_FRONT_PERM p WITH (UPDLOCK,HOLDLOCK)
          WHERE p.IDMOD_FRONT=@frontId AND p.IDGRUPMOD_FRONT IN (${sourceGroupIdsCsv})
            AND p.IDMODULO IN (${sourceIdsCsv}) AND p.ACTIVO=1
          GROUP BY p.IDGRUPMOD_FRONT
          HAVING COUNT(DISTINCT p.IDMODULO)=2
        )
        INSERT INTO dbo.GRUPMOD_FRONT_PERM
          (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,FCNR)
        SELECT IDGRUPMOD_FRONT,@frontId,@moduleId,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,1,
               CONVERT(datetime2(0),@stamp,126)
        FROM sourceFlags;

        SELECT @@ROWCOUNT AS insertedRows;
      `);
    if (Number(result.recordset[0]?.insertedRows) !== expectedGroups.length || computed.length !== expectedGroups.length) {
      throw new Error('No se insertaron exactamente seis grants derivados; transacción se revierte.');
    }
    const grants = await readTargetRows(new sql.Request(tx), frontId, true);
    const expected = expectedGrantRows(frontId, Number(module.id), stamp, computed);
    if (!rowsEqual(grants, expected)) throw new Error('Grant post-insert difiere de max flags calculadas; reversa transaccional.');
    await tx.commit();
    const applyFile = writeEvidence(`apply_${stampToken}.json`, {
      target,
      stamp,
      frontCode,
      backendCode,
      module,
      createdModule: intent.createdModule,
      flags: computed,
      insertedRows: expectedGroups.length,
      grants: expected,
      preflightFile: preflightName,
      preflightHash: preflight.snapshotHash,
      committedAtUtc: new Date().toISOString(),
      membershipsChanged: 0,
      umsChanged: 0,
    });
    process.stdout.write(JSON.stringify({ applyFile, stamp, module, insertedRows: expectedGroups.length }) + '\n');
  } catch (error) {
    try { await tx.rollback(); } catch (_) {}
    throw error;
  }
}

async function runVerify() {
  const stamp = sanitizeStamp(argument);
  const stampToken = token(stamp);
  const intent = readEvidence(`intent_${stampToken}.json`);
  if (intent?.target?.database !== target.database || intent?.target?.serverName !== target.serverName || intent.stamp !== stamp) {
    throw new Error('Intent exacta no coincide con DEV/sello.');
  }
  const request = pool.request();
  const identity = await assertIdentity(request);
  const snapshot = await readSnapshot(request);
  const module = snapshot.modules.find((row) => row.code.toLowerCase() === backendCode);
  if (!module) throw new Error('Verify: módulo dat-cmov ausente.');
  const grants = await readTargetRows(pool.request(), Number(snapshot.front[0]?.id));
  const expected = expectedGrantRows(Number(snapshot.front[0]?.id), Number(module.id), stamp, intent.flags);
  if (!rowsEqual(grants, expected)) throw new Error('Verify: grants no coinciden exactamente con intent, flags y sello.');
  const file = writeEvidence(`verify_${stampToken}.json`, {
    target,
    identity,
    verifiedAtUtc: new Date().toISOString(),
    stamp,
    module,
    grants,
    membershipsChangedByThisMigration: 0,
    umsChangedByThisMigration: 0,
    dml: false,
  });
  process.stdout.write(JSON.stringify({ file, identity, stamp, module, grants: grants.length }) + '\n');
}

async function runRollback() {
  const stamp = sanitizeStamp(argument);
  const stampToken = token(stamp);
  const intent = readEvidence(`intent_${stampToken}.json`);
  if (intent?.target?.database !== target.database || intent?.target?.serverName !== target.serverName || intent.stamp !== stamp) {
    throw new Error('Intent exacta no coincide con DEV/sello.');
  }
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = new sql.Request(tx);
    const identity = await assertIdentity(request);
    const snapshot = await readSnapshot(request, true);
    const module = snapshot.modules.find((row) => row.code.toLowerCase() === backendCode);
    if (!module || !bool(module.active)) throw new Error('Rollback bloqueado: fila dat-cmov ausente/inactiva.');
    const grants = await readTargetRows(new sql.Request(tx), Number(snapshot.front[0]?.id), true);
    const expected = expectedGrantRows(Number(snapshot.front[0]?.id), Number(module.id), stamp, intent.flags);
    if (!rowsEqual(grants, expected)) throw new Error('Rollback bloqueado: grants ya cambiaron o hay filas ajenas.');

    if (intent.createdModule === true) {
      const referenceCounts = await checkOtherModuleReferences(tx, Number(module.id), snapshot.schema);
      const unexpectedRefs = referenceCounts.filter((row) =>
        row.table !== 'GRUPMOD_FRONT_PERM' && Number(row.rows) > 0,
      );
      if (unexpectedRefs.length) throw new Error(`Rollback bloqueado por referencias: ${JSON.stringify(unexpectedRefs)}`);
      const grantRef = referenceCounts.find((row) => row.table === 'GRUPMOD_FRONT_PERM');
      if (grantRef && Number(grantRef.rows) !== expectedGroups.length) {
        throw new Error('Rollback bloqueado: módulo nuevo tiene referencias CRUD adicionales.');
      }
    }

    const deleted = await request
      .input('frontId', sql.Int, Number(snapshot.front[0].id))
      .input('moduleId', sql.Int, Number(module.id))
      .input('stamp', sql.VarChar(19), stamp)
      .query(`
        DELETE FROM dbo.GRUPMOD_FRONT_PERM
        WHERE IDMOD_FRONT=@frontId AND IDMODULO=@moduleId
          AND IDGRUPMOD_FRONT IN (${expectedGroups.join(',')})
          AND ACTIVO=1 AND FCNR=CONVERT(datetime2(0),@stamp,126);
        SELECT @@ROWCOUNT AS deletedRows;
      `);
    if (Number(deleted.recordset[0]?.deletedRows) !== expectedGroups.length) {
      throw new Error('Rollback no eliminó exactamente seis filas; transacción se revierte.');
    }
    const remainingGrants = await readTargetRows(
      new sql.Request(tx), Number(snapshot.front[0].id), true,
    );
    if (remainingGrants.length !== 0) {
      throw new Error('Rollback bloqueado: siguen grants dat-cmov para DAT_JAA_MB51.');
    }
    let deletedModule = false;
    if (intent.createdModule === true) {
      const moduleDelete = await new sql.Request(tx)
        .input('moduleId', sql.Int, Number(module.id))
        .input('backendCode', sql.NVarChar(100), backendCode)
        .input('backendName', sql.NVarChar(200), backendName)
        .input('stamp', sql.VarChar(19), stamp)
        .query(`
          DELETE FROM dbo.MODULO
          WHERE IDMODULO=@moduleId AND CODIGO=@backendCode AND NOMBRE=@backendName
            AND ACTIVO=1 AND FCNR=CONVERT(datetime2(0),@stamp,126)
            AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@moduleId)
            AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_MODULO WHERE IDMODULO=@moduleId);
          SELECT @@ROWCOUNT AS deletedRows;
        `);
      if (Number(moduleDelete.recordset[0]?.deletedRows) !== 1) {
        throw new Error('Rollback de permisos listo, módulo conserva referencias; transacción completa se revierte.');
      }
      deletedModule = true;
    }
    await tx.commit();
    const file = writeEvidence(`rollback_${stampToken}.json`, {
      target,
      identity,
      stamp,
      rolledBackAtUtc: new Date().toISOString(),
      grantsDeleted: expectedGroups.length,
      moduleDeleted: deletedModule,
      membershipsChanged: 0,
      umsChanged: 0,
    });
    process.stdout.write(JSON.stringify({ file, stamp, grantsDeleted: expectedGroups.length, moduleDeleted: deletedModule }) + '\n');
  } catch (error) {
    try { await tx.rollback(); } catch (_) {}
    throw error;
  }
}

async function main() {
  await pool.connect();
  if (action === '--preflight') await runPreflight();
  else if (action === '--apply') await runApply();
  else if (action === '--verify') await runVerify();
  else await runRollback();
}

main()
  .catch((error) => {
    const message = String(error?.message ?? error).replaceAll(env.DB_PASS, '[REDACTED]');
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (pool.connected) await pool.close();
  });
