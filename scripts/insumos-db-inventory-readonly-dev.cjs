const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) {
  throw new Error('Configuración no coincide con desarrollo autorizado');
}

const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  connectionTimeout: 10000,
  requestTimeout: 30000,
});

async function query(text) {
  try {
    return (await pool.request().query(text)).recordset;
  } catch (error) {
    throw new Error(`Preflight SQL failed: ${String(error.message).split('\n')[0]} | ${text.slice(0, 100).replace(/\s+/g, ' ')}`);
  }
}

async function main() {
  await pool.connect();
  const identity = (await query(`
    SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName,
      CONVERT(varchar(30), SERVERPROPERTY('ProductVersion')) AS sqlVersion,
      CONVERT(varchar(30), DATABASEPROPERTYEX(DB_NAME(), 'Status')) AS databaseStatus;
  `))[0];
  if (identity.databaseName !== 'IOEDESARROLLO' || identity.serverName !== 'dd7842d7ba7e' || identity.databaseStatus !== 'ONLINE') {
    throw new Error('Identidad o estado DEV no coincide');
  }

  const modules = await query(`
    SELECT f.CODIGO, f.NOMBRE, f.ACTIVO, f.DEPTO, f.IDMOD_FRONT,
      g.IDGRUPMOD_FRONT AS groupId, g.NOMBRE AS groupName, g.ACTIVO AS groupActive,
      SUM(CASE WHEN p.ACTIVO = 1 THEN 1 ELSE 0 END) AS activePermissionRows,
      SUM(CASE WHEN p.ACTIVO = 1 AND p.CAN_READ = 1 THEN 1 ELSE 0 END) AS readRows,
      SUM(CASE WHEN p.ACTIVO = 1 AND p.CAN_CREATE = 1 THEN 1 ELSE 0 END) AS createRows,
      SUM(CASE WHEN p.ACTIVO = 1 AND p.CAN_UPDATE = 1 THEN 1 ELSE 0 END) AS updateRows,
      SUM(CASE WHEN p.ACTIVO = 1 AND p.CAN_DELETE = 1 THEN 1 ELSE 0 END) AS deleteRows
    FROM dbo.MOD_FRONT f
    LEFT JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDMOD_FRONT = f.IDMOD_FRONT
    LEFT JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = gm.IDGRUPMOD_FRONT
    LEFT JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT = gm.IDGRUPMOD_FRONT AND p.IDMOD_FRONT = f.IDMOD_FRONT
    WHERE UPPER(LTRIM(RTRIM(f.CODIGO))) IN (
      'DAT_JAO_INSUMO', 'DAT_JAO_INSUMO_MAQUILADO', 'DAT_JAO_INSUMO_BISELADO'
    )
    GROUP BY f.CODIGO, f.NOMBRE, f.ACTIVO, f.DEPTO, f.IDMOD_FRONT,
      g.IDGRUPMOD_FRONT, g.NOMBRE, g.ACTIVO
    ORDER BY f.CODIGO, g.IDGRUPMOD_FRONT;
  `);

  const backends = await query(`
    SELECT IDMODULO, CODIGO, NOMBRE, ACTIVO
    FROM dbo.MODULO
    WHERE UPPER(LTRIM(RTRIM(CODIGO))) IN (
      'TRASPASOS-ALMACENES', 'DATART', 'DATMB52', 'JRQ', 'ORDENES-TRABAJO'
    )
    ORDER BY CODIGO;
  `);

  const umAssignments = await query(`
    SELECT UPPER(LTRIM(RTRIM(MODULO))) AS frontCode,
      COUNT_BIG(*) AS totalRows,
      SUM(CASE WHEN ACTIVO = 1 THEN CONVERT(bigint, 1) ELSE CONVERT(bigint, 0) END) AS activeRows,
      COUNT(DISTINCT CASE WHEN ACTIVO = 1 THEN UPPER(LTRIM(RTRIM(SUC))) END) AS activeBranchCount
    FROM dbo.USR_MOD_SUC
    WHERE UPPER(LTRIM(RTRIM(MODULO))) IN (
      'DAT_JAO_INSUMO', 'DAT_JAO_INSUMO_MAQUILADO', 'DAT_JAO_INSUMO_BISELADO'
    )
    GROUP BY UPPER(LTRIM(RTRIM(MODULO)))
    ORDER BY frontCode;
  `);

  const groupAudience = await query(`
    SELECT g.IDGRUPMOD_FRONT AS groupId, g.NOMBRE AS groupName, g.ACTIVO AS groupActive,
      COUNT(DISTINCT CASE WHEN rg.ACTIVO = 1 THEN rg.IDROL END) AS activeRoleEnrollments,
      COUNT(DISTINCT CASE WHEN ug.ACTIVO = 1 THEN ug.IDUSUARIO END) AS activeUserEnrollments
    FROM dbo.GRUPMOD_FRONT g
    LEFT JOIN dbo.ROL_GRUPMOD_FRONT rg ON rg.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT
    LEFT JOIN dbo.USR_GRUPMOD_FRONT ug ON ug.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT
    WHERE g.IDGRUPMOD_FRONT IN (7003, 9004, 9005)
    GROUP BY g.IDGRUPMOD_FRONT, g.NOMBRE, g.ACTIVO
    ORDER BY g.IDGRUPMOD_FRONT;
  `);

  const permissionRows = await query(`
    SELECT f.CODIGO AS frontCode, g.IDGRUPMOD_FRONT AS groupId,
      p.CAN_READ AS canRead, p.CAN_CREATE AS canCreate,
      p.CAN_UPDATE AS canUpdate, p.CAN_DELETE AS canDelete,
      p.ACTIVO AS permissionActive
    FROM dbo.GRUPMOD_FRONT_PERM p
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT = p.IDMOD_FRONT
    JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT
    WHERE UPPER(LTRIM(RTRIM(f.CODIGO))) IN (
      'DAT_JAO_INSUMO', 'DAT_JAO_INSUMO_MAQUILADO', 'DAT_JAO_INSUMO_BISELADO'
    )
    ORDER BY f.CODIGO, g.IDGRUPMOD_FRONT;
  `);

  const accessSchema = await query(`
    SELECT c.column_id, c.name AS columnName, TYPE_NAME(c.user_type_id) AS dataType,
      c.max_length AS maxLength, c.is_nullable AS isNullable,
      dc.definition AS defaultDefinition
    FROM sys.columns c
    LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
    WHERE c.object_id = OBJECT_ID('dbo.GRUPMOD_FRONT_PERM')
    ORDER BY c.column_id;
  `);

  const accessIndexes = await query(`
    SELECT i.name AS indexName, i.is_unique AS isUnique,
      i.is_primary_key AS isPrimaryKey, ic.key_ordinal AS keyOrdinal,
      c.name AS columnName, ic.is_included_column AS isIncluded
    FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.object_id = OBJECT_ID('dbo.GRUPMOD_FRONT_PERM')
      AND i.name IS NOT NULL
    ORDER BY i.name, ic.is_included_column, ic.key_ordinal, c.name;
  `);

  const activeRoleLinks = await query(`
    SELECT IDGRUPMOD_FRONT AS groupId, IDROL AS roleId, ACTIVO AS active
    FROM dbo.ROL_GRUPMOD_FRONT
    WHERE IDGRUPMOD_FRONT IN (7003, 9004, 9005)
    ORDER BY IDGRUPMOD_FRONT, IDROL;
  `);

  const requiredObjects = await query(`
    SELECT names.objectName, OBJECT_ID(N'dbo.' + names.objectName) AS objectId,
      CASE WHEN OBJECT_ID(N'dbo.' + names.objectName, 'U') IS NOT NULL THEN 'TABLE'
           WHEN OBJECT_ID(N'dbo.' + names.objectName, 'V') IS NOT NULL THEN 'VIEW'
           ELSE 'MISSING' END AS objectType
    FROM (VALUES
      ('MOD_FRONT'), ('MODULO'), ('GRUPMOD_FRONT'), ('GRUPMOD_FRONT_MOD'),
      ('GRUPMOD_FRONT_PERM'), ('USR_MOD_SUC'), ('DAT_SUC'), ('DAT_ART'),
      ('DAT_MB51'), ('PV_OPV'), ('TRASPASO_CTRL_DOCPRE'),
      ('TRASPASO_DET_ART'), ('TRASPASO_STOCK_ALMACEN'), ('INSUMO_HIST')
    ) names(objectName)
    ORDER BY names.objectName;
  `);

  const schema = await query(`
    SELECT OBJECT_NAME(c.object_id) AS tableName, c.column_id, c.name AS columnName,
      TYPE_NAME(c.user_type_id) AS dataType, c.max_length AS maxLength,
      c.precision, c.scale, c.is_nullable AS isNullable,
      dc.definition AS defaultDefinition
    FROM sys.columns c
    LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
    WHERE c.object_id IN (
      OBJECT_ID('dbo.INSUMO_HIST'), OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN'),
      OBJECT_ID('dbo.TRASPASO_CTRL_DOCPRE'), OBJECT_ID('dbo.TRASPASO_DET_ART')
    )
    ORDER BY tableName, c.column_id;
  `);

  const indexes = await query(`
    SELECT OBJECT_NAME(i.object_id) AS tableName, i.name AS indexName,
      i.is_unique AS isUnique, i.is_primary_key AS isPrimaryKey,
      ic.key_ordinal AS keyOrdinal, c.name AS columnName,
      ic.is_included_column AS isIncluded
    FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.object_id IN (
      OBJECT_ID('dbo.INSUMO_HIST'), OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN'),
      OBJECT_ID('dbo.TRASPASO_CTRL_DOCPRE'), OBJECT_ID('dbo.TRASPASO_DET_ART')
    )
      AND i.name IS NOT NULL
    ORDER BY tableName, indexName, ic.is_included_column, ic.key_ordinal, c.name;
  `);

  const foreignKeys = await query(`
    SELECT fk.name AS foreignKeyName, OBJECT_NAME(fk.parent_object_id) AS parentTable,
      COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS parentColumn,
      OBJECT_NAME(fk.referenced_object_id) AS referencedTable,
      COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS referencedColumn,
      fk.is_disabled AS isDisabled
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    WHERE fk.parent_object_id IN (
        OBJECT_ID('dbo.INSUMO_HIST'), OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN'),
        OBJECT_ID('dbo.TRASPASO_CTRL_DOCPRE'), OBJECT_ID('dbo.TRASPASO_DET_ART')
      )
       OR fk.referenced_object_id IN (
        OBJECT_ID('dbo.INSUMO_HIST'), OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN'),
        OBJECT_ID('dbo.TRASPASO_CTRL_DOCPRE'), OBJECT_ID('dbo.TRASPASO_DET_ART')
      )
    ORDER BY parentTable, foreignKeyName;
  `);

  const triggers = await query(`
    SELECT OBJECT_NAME(parent_id) AS tableName, name AS triggerName, is_disabled AS isDisabled
    FROM sys.triggers
    WHERE parent_id IN (
      OBJECT_ID('dbo.INSUMO_HIST'), OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN'),
      OBJECT_ID('dbo.TRASPASO_CTRL_DOCPRE'), OBJECT_ID('dbo.TRASPASO_DET_ART')
    )
    ORDER BY tableName, triggerName;
  `);

  const dependencies = await query(`
    SELECT DISTINCT COALESCE(OBJECT_NAME(d.referencing_id), OBJECT_NAME(d.referenced_id)) AS objectName,
      OBJECT_NAME(d.referencing_id) AS referencingObject,
      OBJECT_NAME(d.referenced_id) AS referencedObject,
      d.is_schema_bound_reference AS schemaBound
    FROM sys.sql_expression_dependencies d
    WHERE d.referencing_id IN (
        OBJECT_ID('dbo.INSUMO_HIST'), OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN'),
        OBJECT_ID('dbo.TRASPASO_CTRL_DOCPRE'), OBJECT_ID('dbo.TRASPASO_DET_ART')
      )
       OR d.referenced_id IN (
        OBJECT_ID('dbo.INSUMO_HIST'), OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN'),
        OBJECT_ID('dbo.TRASPASO_CTRL_DOCPRE'), OBJECT_ID('dbo.TRASPASO_DET_ART')
      )
    ORDER BY referencingObject, referencedObject;
  `);

  let counts = [{ tableName: 'INSUMO_HIST', totalRows: null, duplicateDocumentDetailKeys: null }];
  if (requiredObjects.some((row) => row.objectName === 'INSUMO_HIST' && row.objectType === 'TABLE')) {
    const [historyCount, duplicateKeys] = await Promise.all([
      query('SELECT COUNT_BIG(*) AS totalRows FROM dbo.INSUMO_HIST;'),
      query(`SELECT COUNT_BIG(*) AS duplicateDocumentDetailKeys FROM (
        SELECT DOC, IDPD FROM dbo.INSUMO_HIST
        WHERE DOC IS NOT NULL AND IDPD IS NOT NULL
        GROUP BY DOC, IDPD HAVING COUNT_BIG(*) > 1
      ) duplicates;`),
    ]);
    counts = [{
      tableName: 'INSUMO_HIST',
      totalRows: Number(historyCount[0]?.totalRows ?? 0),
      duplicateDocumentDetailKeys: Number(duplicateKeys[0]?.duplicateDocumentDetailKeys ?? 0),
    }];
  }

  const evidence = {
    capturedUtc: new Date().toISOString(),
    target: { host: '172.16.100.40', port: 1434, ...identity },
    scope: 'SELECT-only metadata, Front/Backend registrations, group permission counts, and UMS counts; no user names or credential values.',
    modules,
    backends,
    umAssignments,
    groupAudience,
    permissionRows,
    accessSchema,
    accessIndexes,
    activeRoleLinks,
    requiredObjects,
    schema,
    indexes,
    foreignKeys,
    triggers,
    dependencies,
    counts,
  };
  const output = path.join(root, 'outputs', `insumos_db_inventory_readonly_dev_${Date.now()}.json`);
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(JSON.stringify({
    output,
    capturedUtc: evidence.capturedUtc,
    target: evidence.target,
    moduleRows: modules.length,
    backendRows: backends.length,
    umAssignments,
    groupAudience,
    permissionRowCount: permissionRows.length,
    accessIndexes,
    activeRoleLinks,
    requiredObjects,
    historyRows: counts[0]?.totalRows ?? null,
  }) + '\n');
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}).finally(() => pool.close());
