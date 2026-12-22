/*
 * Install only PS mutex writers in IOEDESARROLLO.
 *
 * Default mode performs SELECT-only database preflight and writes local evidence.
 * --apply requires --confirm-target IOEDESARROLLO/dd7842d7ba7e, --maintenance,
 * and a fresh private backup manifest for a COPY_ONLY/CHECKSUM backup that passed
 * RESTORE VERIFYONLY within the last four hours. Create and verify that backup
 * separately before apply: BACKUP DATABASE [IOEDESARROLLO] TO a new server-side
 * file WITH COPY_ONLY, CHECKSUM, COMPRESSION; then run RESTORE VERIFYONLY WITH
 * CHECKSUM and write a private manifest with target, server, fileOnSqlServer,
 * and verified=true. If absent or stale, this script fails closed.
 *
 * If captured writer preimage is lockless, do not restore its SP definitions:
 * recover from the verified full database backup under an approved maintenance
 * window, then rerun preflight. SP-only rollback is allowed only when every
 * preimage definition already acquires the PS mutex.
 * Apply installs helper support only from a fully absent state; helper support
 * and all twelve writers share one SERIALIZABLE transaction.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const names = require(path.join(root, 'scripts', 'ps-mutex-writer-names.cjs'));
const nameSet = new Set(names);
const helperFile = path.join(root, 'sql', '2026-12-21_ps_folio_mutex_helpers.sql');
const helperSource = fs.readFileSync(helperFile, 'utf8');
const plan = JSON.parse(
  fs.readFileSync(path.join(root, 'sql', '2026-11-04_horario_cdmx', 'patches.json'), 'utf8'),
);
const expectedServer = 'dd7842d7ba7e';
const expectedDatabase = 'IOEDESARROLLO';
const expectedHost = '172.16.100.40';
const expectedPort = 1434;
const expectedGuard = `${expectedDatabase}/${expectedServer}`;
const expectedBackupTarget = `${expectedHost},${expectedPort}/${expectedDatabase}`;
const args = process.argv.slice(2);
const applyRequested = args.includes('--apply');
const rollbackRequested = args.includes('--rollback');
const rehearse = args.includes('--rehearse');
const mode = rehearse ? 'rehearse' : applyRequested ? 'apply' : rollbackRequested ? 'rollback' : 'preflight';
const outputArg = readOption('--output');
const backupManifestArg = readOption('--backup-manifest');
const preimageArg = readOption('--preimage');
const confirmTarget = readOption('--confirm-target');
const maintenance = args.includes('--maintenance');
const allowedFlags = new Set([
  '--rehearse',
  '--apply',
  '--rollback',
  '--output',
  '--backup-manifest',
  '--preimage',
  '--confirm-target',
  '--maintenance',
]);

function readOption(name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requiere un valor.`);
  return value;
}

function assertArguments() {
  if (rehearse && (applyRequested || rollbackRequested)) throw Error('Ensayo requiere modo exclusivo.');
  for (const item of args) {
    if (item.startsWith('--') && !allowedFlags.has(item))
      throw new Error(`Opción no reconocida: ${item}`);
  }
  if (applyRequested && rollbackRequested)
    throw new Error('Use --apply o --rollback, nunca ambos.');
  if (!outputArg)
    throw new Error('Use --output <ruta privada fuera del repositorio> para guardar evidencia.');
  if (mode !== 'preflight') {
    if (confirmTarget !== expectedGuard)
      throw new Error(`Mutación requiere --confirm-target ${expectedGuard}.`);
    if (!maintenance)
      throw new Error('Mutación requiere --maintenance durante ventana coordinada.');
  }
  if (mode === 'apply' && !backupManifestArg)
    throw new Error('Apply detenido: falta --backup-manifest de backup DEV fresco y verificado.');
  if (mode === 'rollback' && !preimageArg)
    throw new Error('Rollback requiere --preimage <archivo capturado por este instalador>.');
}

function ensureOutsideRepo(candidate, label) {
  const absolute = path.resolve(candidate);
  const relative = path.relative(root, absolute);
  if (
    relative === '' ||
    relative === '..' ||
    (!path.isAbsolute(relative) && !relative.startsWith(`..${path.sep}`))
  )
    throw new Error(`${label} debe quedar fuera del repositorio.`);
  return absolute;
}

function normalizeModuleDefinition(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(
      /^\s*(?:CREATE\s+(?:OR\s+ALTER\s+)?|ALTER\s+)(PROC(?:EDURE)?|TRIGGER|FUNCTION)\b/i,
      'CREATE OR ALTER $1',
    )
    .trim();
}

function normalizeSqlExpression(text) {
  return String(text ?? '').replace(/[\s\[\]]/g, '').toUpperCase();
}

function normalizeSqlFilter(text) {
  return normalizeSqlExpression(text).replace(/[()]/g, '');
}

function definitionHash(text) {
  return crypto.createHash('sha256').update(text, 'utf16le').digest('hex').toUpperCase();
}

function extractBatchDefinition(source, marker) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().toUpperCase() === marker.toUpperCase());
  if (start < 0) throw new Error(`Falta definición fuente: ${marker}`);
  const end = lines.findIndex((line, index) => index > start && line.trim().toUpperCase() === 'GO');
  if (end < 0) throw new Error(`Falta GO después de ${marker}`);
  return lines.slice(start, end).join('\n').trim();
}

function extractComputedExpression(column) {
  const upper = helperSource.toUpperCase();
  const marker = `ADD ${column.toUpperCase()} AS`;
  const startMarker = upper.indexOf(marker);
  const start = startMarker < 0 ? -1 : upper.indexOf('AS', startMarker) + 2;
  const end = start < 0 ? -1 : upper.indexOf('PERSISTED', start);
  if (start < 0 || end < 0) throw new Error(`Falta expresión fuente de ${column}.`);
  return helperSource.slice(start, end).trim();
}

function getSelectedModules() {
  const found = plan.modules.filter((module) => nameSet.has(module.name));
  if (found.length !== names.length || new Set(found.map((module) => module.name)).size !== names.length)
    throw new Error('Manifest no contiene una definición única para cada mutexWriterName.');
  const selected = found.map((module) => {
    if (module.development) {
      return {
        ...module,
        ...module.development,
        name: module.name,
        beforeHash: module.development.beforeHashes?.[0] ?? null,
        beforeHashes: module.development.beforeHashes ?? [],
        legacyAfterHashes: [],
      };
    }
    return module;
  });
  for (const module of selected) {
    if (!module.definition?.includes('sp_ps_folio_mutex_acquire'))
      throw new Error(`Manifest sin mutex en ${module.name}.`);
    if (definitionHash(module.definition) !== module.artifactHash || module.afterHash !== module.artifactHash)
      throw new Error(`Hash de artefacto inválido en ${module.name}.`);
  }
  return selected;
}

function currentBeforeHashes(module) {
  return [module.beforeHash, ...(module.beforeHashes ?? []), ...(module.legacyAfterHashes ?? [])].filter(Boolean);
}

function matchesBefore(module, current) {
  return Boolean(current) && (
    currentBeforeHashes(module).includes(current.hash) ||
    (module.beforeDefinitions ?? []).some(
      (definition) => normalizeModuleDefinition(definition) === normalizeModuleDefinition(current.definition),
    )
  );
}

function matchesAfter(module, current) {
  return Boolean(current) &&
    normalizeModuleDefinition(module.definition) === normalizeModuleDefinition(current.definition);
}

function getState(module, current) {
  if (!current) return 'MISSING';
  if (matchesAfter(module, current)) return 'AFTER';
  if (matchesBefore(module, current)) return 'BEFORE';
  return 'DRIFT';
}

function summarizeStates(modules, rows) {
  const current = new Map(rows.map((row) => [row.name, row]));
  return modules.map((module) => {
    const row = current.get(module.name);
    return {
      name: module.name,
      state: getState(module, row),
      hash: row?.hash ?? null,
      definition: row?.definition ?? null,
    };
  });
}

function assertAllowedWriterStates(states) {
  const invalid = states.filter((state) => !['BEFORE', 'AFTER'].includes(state.state));
  if (invalid.length)
    throw new Error(`Deriva/objeto ausente en escritores PS: ${invalid.map((x) => `${x.name}=${x.state}`).join(', ')}.`);
}

function sanitizeError(error, env) {
  let message = String(error?.message ?? error ?? 'Error desconocido');
  for (const secret of [env?.DB_PASS, env?.DB_USER].filter(Boolean))
    message = message.split(String(secret)).join('[REDACTED]');
  return message;
}

async function getTarget(executor) {
  const result = await requestFor(executor).query(`
    SELECT CONVERT(nvarchar(128), @@SERVERNAME) AS server,
      DB_NAME() AS databaseName,
      CONVERT(int, SERVERPROPERTY('ProductMajorVersion')) AS major,
      TRY_CONVERT(int, PARSENAME(CONVERT(nvarchar(128), SERVERPROPERTY('ProductVersion')), 2)) AS build;
  `);
  const target = result.recordset[0];
  if (!target || target.server !== expectedServer || target.databaseName !== expectedDatabase)
    throw new Error('Destino SQL no autorizado; se requiere IOEDESARROLLO/dd7842d7ba7e.');
  if (target.major < 13 || (target.major === 13 && target.build < 4001))
    throw new Error('El mutex PS requiere SQL Server 2016 SP1 o posterior.');
  return target;
}

let activePool;
function requestFor(executor) {
  return executor ? new sql.Request(executor) : activePool.request();
}

async function readWriterDefinitions(executor) {
  const quoted = names.map((name) => `N'${name.replaceAll("'", "''")}'`).join(',');
  const result = await requestFor(executor).query(`
    SELECT o.name, sm.definition,
      CONVERT(varchar(64), HASHBYTES('SHA2_256', sm.definition), 2) AS hash
    FROM sys.sql_modules AS sm
    INNER JOIN sys.objects AS o ON o.object_id = sm.object_id
    WHERE SCHEMA_NAME(o.schema_id) = N'dbo'
      AND o.name IN (${quoted});
  `);
  return result.recordset;
}

async function validateMutexSupport(executor) {
  const objectResult = await requestFor(executor).query(`
    SELECT OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR', N'U') AS targetTable,
      OBJECT_ID(N'dbo.sp_ps_folio_mutex_acquire_set', N'P') AS acquireSet,
      OBJECT_ID(N'dbo.sp_ps_folio_mutex_acquire', N'P') AS acquireOne,
      OBJECT_ID(N'dbo.TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD', N'TR') AS guardTrigger,
      TYPE_ID(N'dbo.PS_FOLIO_MUTEX_INPUT') AS inputType,
      MAX(CASE WHEN t.name = N'TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD' THEN CONVERT(int, t.is_disabled) END) AS triggerDisabled
    FROM sys.triggers AS t
    WHERE t.object_id = OBJECT_ID(N'dbo.TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD');
  `);
  const namedObjectResult = await requestFor(executor).query(`
    SELECT name, type
    FROM sys.objects
    WHERE schema_id = SCHEMA_ID(N'dbo')
      AND name IN (N'sp_ps_folio_mutex_acquire_set', N'sp_ps_folio_mutex_acquire', N'TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD');
  `);
  const namedColumnResult = await requestFor(executor).query(`
    SELECT name
    FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
      AND name IN (N'IDFOL_MUTEX_KEY', N'IDFOLINICIAL_MUTEX_KEY');
  `);
  const computedResult = await requestFor(executor).query(`
    SELECT c.name, cc.definition, cc.is_persisted, COLUMNPROPERTY(c.object_id, c.name, 'IsDeterministic') AS is_deterministic, COLUMNPROPERTY(c.object_id, c.name, 'IsPrecise') AS is_precise
    FROM sys.computed_columns AS cc
    INNER JOIN sys.columns AS c ON c.object_id = cc.object_id AND c.column_id = cc.column_id
    WHERE cc.object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
      AND c.name IN (N'IDFOL_MUTEX_KEY', N'IDFOLINICIAL_MUTEX_KEY');
  `);
  const indexResult = await requestFor(executor).query(`
    SELECT i.name, i.is_unique, i.is_disabled, i.is_hypothetical, i.type,
      i.has_filter, i.filter_definition,
      SUM(CASE WHEN ic.key_ordinal > 0 THEN 1 ELSE 0 END) AS key_count,
      COUNT(ic.index_column_id) AS column_count,
      MAX(CASE WHEN ic.key_ordinal = 1 THEN c.name END) AS key_column
    FROM sys.indexes AS i
    LEFT JOIN sys.index_columns AS ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    LEFT JOIN sys.columns AS c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE i.object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
      AND i.name IN (N'UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY', N'UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY')
    GROUP BY i.name, i.is_unique, i.is_disabled, i.is_hypothetical, i.type, i.has_filter, i.filter_definition;
  `);
  const typeColumnResult = await requestFor(executor).query(`
    SELECT c.column_id, c.name, c.system_type_id, c.max_length, c.is_nullable
    FROM sys.table_types AS tt
    INNER JOIN sys.columns AS c ON c.object_id = tt.type_table_object_id
    WHERE tt.user_type_id = TYPE_ID(N'dbo.PS_FOLIO_MUTEX_INPUT')
    ORDER BY c.column_id;

    SELECT c.name, ic.key_ordinal
    FROM sys.table_types AS tt
    INNER JOIN sys.indexes AS i ON i.object_id = tt.type_table_object_id AND i.is_primary_key = 1
    INNER JOIN sys.index_columns AS ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    INNER JOIN sys.columns AS c ON c.object_id = tt.type_table_object_id AND c.column_id = ic.column_id
    WHERE tt.user_type_id = TYPE_ID(N'dbo.PS_FOLIO_MUTEX_INPUT')
    ORDER BY ic.key_ordinal;
  `);
  const helperDefinitionResult = await requestFor(executor).query(`
    SELECT o.name, sm.definition, sm.uses_ansi_nulls, sm.uses_quoted_identifier
    FROM sys.sql_modules AS sm
    INNER JOIN sys.objects AS o ON o.object_id = sm.object_id
    WHERE SCHEMA_NAME(o.schema_id) = N'dbo'
      AND o.name IN (N'sp_ps_folio_mutex_acquire_set', N'sp_ps_folio_mutex_acquire', N'TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD');
  `);

  const metadata = objectResult.recordset[0] ?? {};
  const namedObjects = new Set(namedObjectResult.recordset.map((row) => String(row.name).toUpperCase()));
  const namedColumns = new Set(namedColumnResult.recordset.map((row) => String(row.name).toUpperCase()));
  const computed = new Map(computedResult.recordset.map((row) => [row.name, row]));
  const indexes = new Map(indexResult.recordset.map((row) => [row.name, row]));
  const indexNames = new Set(indexResult.recordset.map((row) => String(row.name).toUpperCase()));
  const typeColumns = typeColumnResult.recordsets[0] ?? [];
  const typePrimaryKey = typeColumnResult.recordsets[1] ?? [];
  const helperDefinitions = new Map(helperDefinitionResult.recordset.map((row) => [row.name, row]));
  const issues = [];
  if (!metadata.targetTable) issues.push('no existe dbo.PV_CTR_FOL_ASVR');
  if (!metadata.acquireSet || !metadata.acquireOne || !metadata.guardTrigger || !metadata.inputType)
    issues.push('faltan helper, trigger o TVP');
  if (metadata.triggerDisabled !== false && metadata.triggerDisabled !== 0)
    issues.push('trigger PS mutex deshabilitado');

  for (const name of ['IDFOL_MUTEX_KEY', 'IDFOLINICIAL_MUTEX_KEY']) {
    const row = computed.get(name);
    const expected = extractComputedExpression(name);
    if (!row || !row.is_persisted || !row.is_deterministic || !row.is_precise ||
      normalizeSqlExpression(row.definition) !== '(' + normalizeSqlExpression(expected)
        .replace('NULLIF(UPPER', 'NULLIF((UPPER').replace('COLLATE', ')COLLATE') + ')')
      issues.push(`columna calculada inválida: ${name}`);
  }
  for (const [name, keyColumn] of [
    ['UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY', 'IDFOL_MUTEX_KEY'],
    ['UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY', 'IDFOLINICIAL_MUTEX_KEY'],
  ]) {
    const row = indexes.get(name);
    const expectedFilter = normalizeSqlFilter(`${keyColumn.replace(/_MUTEX_KEY$/, '')} IS NOT NULL`);
    if (
      !row || !row.is_unique || row.is_disabled || !row.has_filter ||
      row.is_hypothetical || row.type !== 2 ||
      normalizeSqlFilter(row.filter_definition) !== expectedFilter ||
      Number(row.key_count) !== 1 || Number(row.column_count) !== 1 || row.key_column !== keyColumn
    ) issues.push(`índice único inválido: ${name}`);
  }
  const expectedTypeColumns = [
    [1, 'REQUEST_ID', 56, 4, false],
    [2, 'IDFOL_INPUT', 231, 510, false],
    [3, 'ALLOW_CREATE', 104, 1, false],
    [4, 'IDFOLINICIAL_NUEVO', 231, 510, true],
  ];
  if (typeColumns.length !== expectedTypeColumns.length || expectedTypeColumns.some((expected, index) => {
    const actual = typeColumns[index];
    return !actual || actual.column_id !== expected[0] || actual.name !== expected[1] ||
      actual.system_type_id !== expected[2] || actual.max_length !== expected[3] || actual.is_nullable !== expected[4];
  })) issues.push('TVP PS_FOLIO_MUTEX_INPUT con columnas inesperadas');
  if (typePrimaryKey.length !== 1 || typePrimaryKey[0]?.name !== 'REQUEST_ID' || typePrimaryKey[0]?.key_ordinal !== 1)
    issues.push('clave primaria inesperada en PS_FOLIO_MUTEX_INPUT');

  const expectedHelperModules = [
    ['sp_ps_folio_mutex_acquire_set', 'PROCEDURE'],
    ['sp_ps_folio_mutex_acquire', 'PROCEDURE'],
    ['TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD', 'TRIGGER'],
  ];
  for (const [name, kind] of expectedHelperModules) {
    const actual = helperDefinitions.get(name);
    const expected = extractBatchDefinition(helperSource, `CREATE OR ALTER ${kind} dbo.${name}`);
    if (
      !actual ||
      !actual.uses_ansi_nulls ||
      !actual.uses_quoted_identifier ||
      normalizeModuleDefinition(actual.definition) !== normalizeModuleDefinition(expected)
    ) issues.push(`definición helper inesperada: ${name}`);
  }

  const supportParts = [
    ['sp_ps_folio_mutex_acquire_set', namedObjects.has('SP_PS_FOLIO_MUTEX_ACQUIRE_SET')],
    ['sp_ps_folio_mutex_acquire', namedObjects.has('SP_PS_FOLIO_MUTEX_ACQUIRE')],
    ['TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD', namedObjects.has('TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD')],
    ['PS_FOLIO_MUTEX_INPUT', Boolean(metadata.inputType)],
    ['IDFOL_MUTEX_KEY', namedColumns.has('IDFOL_MUTEX_KEY')],
    ['IDFOLINICIAL_MUTEX_KEY', namedColumns.has('IDFOLINICIAL_MUTEX_KEY')],
    ['UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY', indexNames.has('UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY')],
    ['UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY', indexNames.has('UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY')],
  ];
  const presentCount = supportParts.filter(([, present]) => present).length;
  const state = !metadata.targetTable
    ? 'DRIFT'
    : presentCount === 0
      ? 'ABSENT'
      : issues.length === 0
        ? 'EXACT'
        : presentCount < supportParts.length
          ? 'PARTIAL'
          : 'DRIFT';
  return { ok: issues.length === 0, state, issues, supportParts: supportParts.map(([name, present]) => ({ name, present })) };
}

function helperBatches() {
  return helperSource.split(/^GO\s*$/gmi).filter((batch) => batch.trim());
}

async function installMutexSupport(executor) {
  for (const batch of helperBatches())
    await new sql.Request(executor).batch(batch);
}

function applyStateReady(support, states) {
  if (!states.every((state) => ['BEFORE', 'AFTER'].includes(state.state))) return false;
  if (support.state === 'EXACT') return support.ok;
  return support.state === 'ABSENT' && states.every((state) => state.state === 'BEFORE');
}

function assertApplySupportState(support, states) {
  if (support.state === 'EXACT' && support.ok) return;
  if (support.state === 'ABSENT' && states.every((state) => state.state === 'BEFORE')) return;
  if (support.state === 'ABSENT')
    throw new Error('Apply detenido: soporte helper ausente requiere los doce writers en preimagen exacta.');
  throw new Error(`Apply bloqueado por soporte PS ${support.state}: ${support.issues.join('; ')}.`);
}

function buildPreimage(target, states, backup = null) {
  const modules = states.map(({ name, state, hash, definition }) => ({ name, state, hash, definition }));
  return {
    schemaVersion: 1,
    capturedAtUtc: new Date().toISOString(),
    manifestVersion: plan.version,
    target: { server: target.server, database: target.databaseName },
    mutexWriterNames: names,
    rollbackBySpDefinitionSafe: modules.length === names.length &&
      modules.every((module) => String(module.definition ?? '').includes('sp_ps_folio_mutex_acquire')),
    backup,
    modules,
  };
}

function writeJson(outputDirectory, prefix, runId, value) {
  const file = path.join(outputDirectory, `${prefix}-${runId}.json`);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  return file;
}

function makeRunId() {
  return new Date().toISOString().replace(/[-:.]/g, '').replace('T', '_').replace('Z', '');
}

function validateBackupManifestFile(file) {
  const fullPath = ensureOutsideRepo(file, 'Backup manifest');
  const manifest = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  if (
    manifest.verified !== true ||
    manifest.server !== expectedServer ||
    manifest.target !== expectedBackupTarget ||
    !(manifest.fileOnSqlServer || manifest.file)
  ) throw new Error(`Backup manifest inválido. Para completar, cree un backup nuevo IOEDESARROLLO con COPY_ONLY/CHECKSUM, verifique con RESTORE VERIFYONLY y registre target ${expectedBackupTarget}, server ${expectedServer}, fileOnSqlServer y verified=true.`);
  return { file: String(manifest.fileOnSqlServer ?? manifest.file), manifestPath: fullPath };
}

async function verifyBackup(pool, file) {
  const exists = await pool.request().input('file', sql.NVarChar(4000), file).query(
    'SELECT file_exists FROM sys.dm_os_file_exists(@file);',
  );
  const backupRows = await pool.request().input('file', sql.NVarChar(4000), file).query(`
    SELECT TOP (1) b.database_name, b.has_backup_checksums, b.is_copy_only,
      b.type, b.backup_finish_date, f.physical_device_name,
      DATEDIFF(MINUTE, b.backup_finish_date, GETDATE()) AS age_minutes
    FROM msdb.dbo.backupset AS b
    INNER JOIN msdb.dbo.backupmediafamily AS f ON f.media_set_id = b.media_set_id
    WHERE f.physical_device_name = @file
    ORDER BY b.backup_finish_date DESC;
  `);
  const backup = backupRows.recordset[0];
  const existsOnServer = Boolean(exists.recordset[0]?.file_exists);
  const ageMinutes = Number(backup?.age_minutes);
  if (
    !existsOnServer || !backup || backup.database_name !== expectedDatabase ||
    !backup.has_backup_checksums || !backup.is_copy_only || backup.type !== 'D' ||
    !Number.isFinite(ageMinutes) || ageMinutes < 0 || ageMinutes > 4 * 60
  ) throw new Error('Backup requerido falta, no coincide, no tiene COPY_ONLY/CHECKSUM o supera cuatro horas.');
  await pool.request().input('file', sql.NVarChar(4000), file).query(
    'RESTORE VERIFYONLY FROM DISK = @file WITH CHECKSUM;',
  );
  return {
    verified: true,
    database: backup.database_name,
    server: expectedServer,
    fileOnSqlServer: file,
    hasBackupChecksums: true,
    copyOnly: true,
    backupFinishDate: backup.backup_finish_date,
    ageMinutes,
  };
}

function validatePreimage(preimage, modules) {
  if (
    preimage.schemaVersion !== 1 ||
    preimage.manifestVersion !== plan.version ||
    preimage.target?.server !== expectedServer ||
    preimage.target?.database !== expectedDatabase ||
    !Array.isArray(preimage.modules) ||
    preimage.modules.length !== names.length
  ) throw new Error('Preimagen no coincide con destino, versión o conjunto de escritores.');
  const captured = new Map(preimage.modules.map((module) => [module.name, module]));
  if (captured.size !== names.length || names.some((name) => !captured.has(name)))
    throw new Error('Preimagen no contiene exactamente mutexWriterNames.');
  for (const module of modules) {
    const item = captured.get(module.name);
    if (!item.definition || definitionHash(item.definition) !== item.hash)
      throw new Error(`Hash de preimagen inválido en ${module.name}.`);
    const allowed = matchesAfter(module, item) || matchesBefore(module, item);
    if (!allowed) throw new Error(`Preimagen contiene versión no reconocida en ${module.name}.`);
  }
  return names.map((name) => captured.get(name));
}

function toCreateOrAlter(definition) {
  return String(definition).replace(
    /^([ \t]*)(?:CREATE\s+(?:OR\s+ALTER\s+)?|ALTER\s+)(PROC(?:EDURE)?)\b/im,
    '$1CREATE OR ALTER $2',
  );
}

async function revalidateInsideTransaction(tx, modules) {
  const target = await getTarget(tx);
  const support = await validateMutexSupport(tx);
  if (!support.ok) throw new Error(`Helper PS inválido dentro de transacción: ${support.issues.join('; ')}.`);
  const rows = await readWriterDefinitions(tx);
  const states = summarizeStates(modules, rows);
  assertAllowedWriterStates(states);
  return { target, states };
}

async function applyDefinitions(pool, modules, target, outputDirectory, runId, backup, expectedSupportState) {
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    await new sql.Request(tx).batch('SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;');
    await getTarget(tx);
    const supportBefore = await validateMutexSupport(tx);
    if (supportBefore.state !== expectedSupportState)
      throw new Error(`Estado del soporte PS cambió entre preflight y transacción: ${expectedSupportState} -> ${supportBefore.state}.`);
    const initialStates = summarizeStates(modules, await readWriterDefinitions(tx));
    assertAllowedWriterStates(initialStates);
    assertApplySupportState(supportBefore, initialStates);
    if (rehearse) {
      if (!['ABSENT', 'EXACT'].includes(supportBefore.state))
        throw new Error(`Ensayo bloqueado por soporte PS ${supportBefore.state}: ${supportBefore.issues.join('; ')}.`);
      await installMutexSupport(tx);
    } else if (mode === 'apply') {
      if (supportBefore.state === 'ABSENT') await installMutexSupport(tx);
    }
    const current = await revalidateInsideTransaction(tx, modules);
    const preimage = buildPreimage(target, current.states, backup);
    const preimagePath = writeJson(outputDirectory, 'preimage', runId, preimage);
    for (const module of modules) {
      const state = current.states.find((item) => item.name === module.name)?.state;
      if (state === 'AFTER') continue;
      await new sql.Request(tx).batch(module.definition);
    }
    const postflight = await revalidateInsideTransaction(tx, modules);
    if (postflight.states.some((state) => state.state !== 'AFTER'))
      throw new Error('Postflight exacto de escritores PS falló; transacción revertida.');
    if (rehearse) await tx.rollback();
    else await tx.commit();
    return {
      preimagePath,
      helperInstalled: mode === 'apply' && supportBefore.state === 'ABSENT',
      postflight: postflight.states.map(({ name, state, hash }) => ({ name, state, hash })),
    };
  } catch (error) {
    try { await tx.rollback(); } catch {}
    throw error;
  }
}

async function rollbackDefinitions(pool, modules, target, preimagePath) {
  const preimage = JSON.parse(fs.readFileSync(ensureOutsideRepo(preimagePath, 'Preimagen'), 'utf8'));
  const captured = validatePreimage(preimage, modules);
  if (!preimage.rollbackBySpDefinitionSafe || captured.some((item) => !item.definition.includes('sp_ps_folio_mutex_acquire')))
    throw new Error('Rollback SP bloqueado: preimagen contiene escritor lockless. Restaure backup completo verificado bajo mantenimiento; no reaplique definiciones lockless.');
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    await new sql.Request(tx).batch('SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;');
    const current = await revalidateInsideTransaction(tx, modules);
    if (current.states.some((state) => state.state !== 'AFTER'))
      throw new Error('Rollback requiere los doce escritores en postimagen exacta.');
    for (const item of captured)
      await new sql.Request(tx).batch(toCreateOrAlter(item.definition));
    const postRows = await readWriterDefinitions(tx);
    const postMap = new Map(postRows.map((row) => [row.name, row]));
    for (const item of captured) {
      const actual = postMap.get(item.name);
      if (!actual || normalizeModuleDefinition(actual.definition) !== normalizeModuleDefinition(item.definition))
        throw new Error(`Postflight rollback falló en ${item.name}.`);
    }
    await tx.commit();
    return { restored: captured.map((item) => item.name) };
  } catch (error) {
    try { await tx.rollback(); } catch {}
    throw error;
  }
}

async function main() {
  assertArguments();
  const outputDirectory = ensureOutsideRepo(outputArg, 'Output');
  fs.mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });
  const realOutput = fs.realpathSync(outputDirectory);
  ensureOutsideRepo(realOutput, 'Output real');
  const selectedModules = getSelectedModules();
  const runId = makeRunId();
  const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
  if (
    env.DB_HOST?.trim() !== expectedHost ||
    Number(env.DB_PORT) !== expectedPort ||
    !env.DB_USER || !env.DB_PASS
  ) throw new Error('`.env` no coincide con host/puerto DEV o carece de credenciales SQL.');

  let pool;
  try {
    pool = await new sql.ConnectionPool({
      server: expectedHost,
      port: expectedPort,
      database: expectedDatabase,
      user: env.DB_USER,
      password: env.DB_PASS,
      requestTimeout: 60000,
      options: { encrypt: false, trustServerCertificate: true, appName: 'PS_MUTEX_WRITERS_DEV' },
    }).connect();
    activePool = pool;
    const target = await getTarget(pool);
    const support = await validateMutexSupport(pool);
    const rows = await readWriterDefinitions(pool);
    // DEV includes C05 and Odoo accounting hooks absent from the base credit overlay.
    const finalize = selectedModules.find(m => m.name === 'sp_ps_pago_finalize');
    const installed = rows.find(row => row.name === finalize.name);
    const before = '72209D68C06B72F923C5DCFA3190A4C988ECDCE96955EDEA4A884C1C9EB9A2EF';
    const definition = fs.readFileSync(path.join(__dirname, '2026-12-21_ps_finalize_c05_dev.sql'), 'utf8').replace(/\r\n/g, '\n');
    const after = definitionHash(definition);
    if (after !== '7C864C7BF7721F405D159C057620F5BFB8A8AC4DD7A60E7F9B8BD6523C86D773')
      throw new Error('Cambió la variante DEV C05 de finalización.');
    if (installed?.hash === before || matchesAfter({ definition }, installed)) {
      Object.assign(finalize, { definition, beforeHash: before, beforeHashes: [before],
        beforeDefinitions: [], artifactHash: after, afterHash: after });
    }
    const states = summarizeStates(selectedModules, rows);
    const writerDefinitionsReady = states.every((state) => ['BEFORE', 'AFTER'].includes(state.state));
    const report = {
      capturedAtUtc: new Date().toISOString(),
      mode,
      target: { server: target.server, database: target.databaseName, major: target.major, build: target.build },
      manifestVersion: plan.version,
      helperSupport: support,
      writerStates: states.map(({ name, state, hash }) => ({ name, state, hash })),
      readOnly: mode === 'preflight',
      writerStateReady: support.ok && writerDefinitionsReady,
      writerDefinitionsReady,
      applyStateReady: applyStateReady(support, states),
      applyReady: false,
      backupRequired: mode === 'apply',
    };
    writeJson(outputDirectory, 'preflight', runId, report);
    if (rehearse) {
      if (!['ABSENT', 'EXACT'].includes(support.state))
        throw new Error(`Ensayo bloqueado por soporte PS ${support.state}: ${support.issues.join('; ')}.`);
      assertAllowedWriterStates(states);
      const result = await applyDefinitions(pool, selectedModules, target, outputDirectory, runId, { rehearsal: true }, support.state);
      const restored = summarizeStates(selectedModules, await readWriterDefinitions(pool));
      if (states.some(s => restored.find(r => r.name === s.name)?.hash !== s.hash) ||
          JSON.stringify(support) !== JSON.stringify(await validateMutexSupport(pool)))
        throw Error('El estado después del ensayo difiere del inicial.');
      writeJson(outputDirectory, 'rehearsal', runId, result);
      console.log(JSON.stringify({ mode, rollbackVerified: true, writers: result.postflight.length }));
      return;
    }
    if (mode === 'preflight') {
      console.log(JSON.stringify(report));
      return;
    }
    if (!support.ok && !(mode === 'apply' && support.state === 'ABSENT'))
      throw new Error(`Helper PS no pasó preflight: estado ${support.state}; ${support.issues.join('; ')}.`);
    assertAllowedWriterStates(states);
    if (mode === 'rollback') {
      const result = await rollbackDefinitions(pool, selectedModules, target, preimageArg);
      writeJson(outputDirectory, 'result-rollback', runId, { target, result, capturedAtUtc: new Date().toISOString() });
      console.log(JSON.stringify({ mode, target: report.target, result }));
      return;
    }
    assertApplySupportState(support, states);
    const backupSource = validateBackupManifestFile(backupManifestArg);
    const backup = await verifyBackup(pool, backupSource.file);
    writeJson(outputDirectory, 'apply-gate', runId, {
      capturedAtUtc: new Date().toISOString(),
      target: report.target,
      supportState: support.state,
      helperInstallRequired: support.state === 'ABSENT',
      writersReady: report.writerDefinitionsReady,
      backupVerified: true,
      backupFinishDate: backup.backupFinishDate,
      applyReady: report.applyStateReady,
    });
    if (!report.applyStateReady) throw new Error('Apply bloqueado: preflight no autoriza este estado de writers/helper.');
    const applied = await applyDefinitions(pool, selectedModules, target, outputDirectory, runId, {
      ...backup,
      manifestPath: backupSource.manifestPath,
    }, support.state);
    writeJson(outputDirectory, 'result-apply', runId, {
      capturedAtUtc: new Date().toISOString(),
      target: report.target,
      manifestVersion: plan.version,
      appliedNames: selectedModules.map((module) => module.name),
      backupVerified: true,
      helperInstalled: applied.helperInstalled,
      preimage: applied.preimagePath,
      postflight: applied.postflight,
      persisted: true,
    });
    console.log(JSON.stringify({ mode, target: report.target, applied: selectedModules.length, helperInstalled: applied.helperInstalled, backupVerified: true, preimage: applied.preimagePath }));
  } finally {
    if (pool) await pool.close();
  }
}

main().catch((error) => {
  let env = {};
  try { env = dotenv.parse(fs.readFileSync(path.join(root, '.env'))); } catch {}
  console.error(sanitizeError(error, env));
  process.exitCode = 1;
});
