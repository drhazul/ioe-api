const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sql = require('mssql');

// Guarded DEV migration for group 3 -> Front DEPARTAMENTOS -> Backend deptos.
// Default mode is read-only preflight. apply/recovery require explicit flags.
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'outputs');
const TARGET = Object.freeze({ server: '172.16.100.40', port: 1434, db: 'IOEDESARROLLO', sqlServerName: 'dd7842d7ba7e' });
const SPEC = Object.freeze({ groupId: 3, frontCode: 'DEPARTAMENTOS', frontName: 'Departamentos', backendCode: 'deptos', flags: { CAN_READ: true, CAN_CREATE: true, CAN_UPDATE: true, CAN_DELETE: true, ACTIVO: true } });
const TABLES = ['MOD_FRONT', 'GRUPMOD_FRONT', 'MODULO', 'GRUPMOD_FRONT_MOD', 'GRUPMOD_FRONT_PERM', 'USR_GRUPMOD_FRONT', 'ROL_GRUPMOD_FRONT', 'USUARIO', 'ROL_GRUP_MODULO_PERM', 'GRUPMOD_MODULO'];
const env = require('dotenv').parse(fs.readFileSync(path.join(ROOT, '.env')));
if (env.DB_HOST?.trim() !== TARGET.server || Number(env.DB_PORT) !== TARGET.port || env.DB_NAME?.trim() !== TARGET.db) throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: TARGET.server, port: TARGET.port, database: TARGET.db, user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const canonical = (value) => JSON.stringify(value, Object.keys(value).sort());
const asBool = (value) => value === true || Number(value) === 1;
const fail = (message) => { throw new Error(message); };
const reqFor = (target) => target instanceof sql.Transaction ? new sql.Request(target) : target.request();
async function select(target, text, inputs = []) {
  if (!/^\s*SELECT\b/i.test(text)) fail('Preflight acepta solo SELECT');
  const request = reqFor(target);
  inputs.forEach(({ name, type, value }) => request.input(name, type, value));
  return (await request.query(text)).recordset;
}
async function execute(target, text, inputs = []) {
  if (!/^\s*(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+dbo\./i.test(text)) fail('Escritura fuera de las tablas permitidas');
  const request = reqFor(target);
  inputs.forEach(({ name, type, value }) => request.input(name, type, value));
  return request.query(text);
}
function input(name, type, value) { return { name, type, value }; }
function boolRow(row) {
  return row ? { canRead: asBool(row.CAN_READ ?? row.canRead), canCreate: asBool(row.CAN_CREATE ?? row.canCreate), canUpdate: asBool(row.CAN_UPDATE ?? row.canUpdate), canDelete: asBool(row.CAN_DELETE ?? row.canDelete), activo: asBool(row.ACTIVO ?? row.activo) } : null;
}
function stateHash(state) { return sha256(JSON.stringify(state)); }
function evidencePath(prefix) {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${prefix}_${Date.now()}.json`);
  return file;
}
function writeNew(file, object) { fs.writeFileSync(file, JSON.stringify(object, null, 2) + '\n', { flag: 'wx' }); }
function readManifest(file) { return JSON.parse(fs.readFileSync(path.resolve(ROOT, file), 'utf8')); }

async function getState(target, locked = false) {
  const identity = (await select(target, 'SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== TARGET.db || identity.servidor !== TARGET.sqlServerName) fail('Identidad SQL DEV incorrecta');
  const schema = await select(target, `
    SELECT t.name AS tableName, c.column_id AS ordinal, c.name AS columnName,
           ty.name AS typeName, c.max_length AS maxLength, c.is_nullable AS isNullable,
           c.is_identity AS isIdentity, dc.definition AS defaultDefinition
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
    JOIN sys.columns c ON c.object_id=t.object_id
    JOIN sys.types ty ON ty.user_type_id=c.user_type_id
    LEFT JOIN sys.default_constraints dc ON dc.parent_object_id=t.object_id AND dc.parent_column_id=c.column_id
    WHERE s.name='dbo' AND t.name IN (${TABLES.map((_, i) => `@t${i}`).join(',')})
    ORDER BY t.name,c.column_id`, TABLES.map((name, i) => input(`t${i}`, sql.NVarChar(128), name)));
  const keyAndForeignKeys = await select(target, `
    SELECT t.name AS tableName, kc.name AS constraintName, kc.type_desc AS constraintType,
           OBJECT_NAME(fk.referenced_object_id) AS referencedTable, fk.is_disabled AS isDisabled, fk.is_not_trusted AS isNotTrusted
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
    LEFT JOIN sys.key_constraints kc ON kc.parent_object_id=t.object_id
    LEFT JOIN sys.foreign_keys fk ON fk.parent_object_id=t.object_id
    WHERE s.name='dbo' AND t.name IN (${TABLES.map((_, i) => `@t${i}`).join(',')})
    ORDER BY t.name,kc.name,fk.name`, TABLES.map((name, i) => input(`t${i}`, sql.NVarChar(128), name)));
  const indexes = await select(target, `
    SELECT t.name AS tableName, i.name AS indexName, i.is_primary_key AS isPrimaryKey,
           i.is_unique AS isUnique, i.type_desc AS typeDesc,
           STRING_AGG(c.name, ',') WITHIN GROUP (ORDER BY ic.key_ordinal) AS keyColumns
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
    JOIN sys.indexes i ON i.object_id=t.object_id AND i.index_id>0
    JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.key_ordinal>0
    JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
    WHERE s.name='dbo' AND t.name IN (${TABLES.map((_, i) => `@t${i}`).join(',')})
    GROUP BY t.name,i.name,i.is_primary_key,i.is_unique,i.type_desc ORDER BY t.name,i.name`, TABLES.map((name, i) => input(`t${i}`, sql.NVarChar(128), name)));
  const triggers = await select(target, `
    SELECT t.name AS tableName, tr.name AS triggerName, tr.is_disabled AS isDisabled
    FROM sys.triggers tr JOIN sys.tables t ON t.object_id=tr.parent_id JOIN sys.schemas s ON s.schema_id=t.schema_id
    WHERE s.name='dbo' AND t.name IN (${TABLES.map((_, i) => `@t${i}`).join(',')}) ORDER BY t.name,tr.name`, TABLES.map((name, i) => input(`t${i}`, sql.NVarChar(128), name)));
  const foreignKeyColumns = await select(target, `
    SELECT OBJECT_SCHEMA_NAME(fkc.parent_object_id) AS parentSchema,
           OBJECT_NAME(fkc.parent_object_id) AS parentTable, pc.name AS parentColumn,
           OBJECT_SCHEMA_NAME(fkc.referenced_object_id) AS referencedSchema,
           OBJECT_NAME(fkc.referenced_object_id) AS referencedTable, rc.name AS referencedColumn,
           fk.name AS constraintName, fkc.constraint_column_id AS ordinal
    FROM sys.foreign_key_columns fkc
    JOIN sys.foreign_keys fk ON fk.object_id=fkc.constraint_object_id
    JOIN sys.columns pc ON pc.object_id=fkc.parent_object_id AND pc.column_id=fkc.parent_column_id
    JOIN sys.columns rc ON rc.object_id=fkc.referenced_object_id AND rc.column_id=fkc.referenced_column_id
    WHERE fkc.referenced_object_id=OBJECT_ID(N'dbo.MOD_FRONT')
    ORDER BY parentSchema,parentTable,constraintName,ordinal`);

  const group = await select(target, `SELECT IDGRUPMOD_FRONT,NOMBRE,ACTIVO FROM dbo.GRUPMOD_FRONT${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''} WHERE IDGRUPMOD_FRONT=@id`, [input('id', sql.Int, SPEC.groupId)]);
  const fronts = await select(target, `SELECT IDMOD_FRONT,CODIGO,NOMBRE,ACTIVO,FCNR,DEPTO FROM dbo.MOD_FRONT${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''} WHERE UPPER(LTRIM(RTRIM(CODIGO)))=@code ORDER BY IDMOD_FRONT`, [input('code', sql.NVarChar(50), SPEC.frontCode)]);
  const backends = await select(target, `SELECT IDMODULO,CODIGO,NOMBRE,ACTIVO FROM dbo.MODULO${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''} WHERE LOWER(LTRIM(RTRIM(CODIGO)))=@code ORDER BY IDMODULO`, [input('code', sql.NVarChar(50), SPEC.backendCode)]);
  const audience = await select(target, `
    SELECT u.IDUSUARIO,u.IDROL,
      CAST(CASE WHEN EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ux WHERE ux.IDUSUARIO=u.IDUSUARIO AND ux.ACTIVO=1) THEN 1 ELSE 0 END AS bit) AS hasUserOverride,
      CAST(CASE WHEN EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ux WHERE ux.IDUSUARIO=u.IDUSUARIO AND ux.ACTIVO=1 AND ux.IDGRUPMOD_FRONT=@groupId) THEN 1
                WHEN NOT EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ux WHERE ux.IDUSUARIO=u.IDUSUARIO AND ux.ACTIVO=1)
                 AND EXISTS(SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rx WHERE rx.IDROL=u.IDROL AND rx.ACTIVO=1 AND rx.IDGRUPMOD_FRONT=@groupId) THEN 1 ELSE 0 END AS bit) AS group3Effective,
      CAST(CASE WHEN EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ux WHERE ux.IDUSUARIO=u.IDUSUARIO AND ux.ACTIVO=1 AND ux.IDGRUPMOD_FRONT=0) THEN 1
                WHEN NOT EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT ux WHERE ux.IDUSUARIO=u.IDUSUARIO AND ux.ACTIVO=1)
                 AND EXISTS(SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT rx WHERE rx.IDROL=u.IDROL AND rx.ACTIVO=1 AND rx.IDGRUPMOD_FRONT=0) THEN 1 ELSE 0 END AS bit) AS explicitFrontTotal
    FROM dbo.USUARIO u${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''}
    WHERE UPPER(LTRIM(RTRIM(u.ESTATUS)))='ACTIVO'
    ORDER BY u.IDUSUARIO`, [input('groupId', sql.Int, SPEC.groupId)]);
  const effectiveGroup3Audience = audience.filter((row) => asBool(row.group3Effective)).map((row) => ({ idUsuario: Number(row.IDUSUARIO), idRol: Number(row.IDROL), hasUserOverride: asBool(row.hasUserOverride), explicitFrontTotal: asBool(row.explicitFrontTotal) }));
  const frontId = fronts.length === 1 ? Number(fronts[0].IDMOD_FRONT) : null;
  const backendId = backends.length === 1 ? Number(backends[0].IDMODULO) : null;
  const frontLinks = frontId === null ? [] : await select(target, `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT FROM dbo.GRUPMOD_FRONT_MOD${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''} WHERE IDGRUPMOD_FRONT=@groupId AND IDMOD_FRONT=@frontId`, [input('groupId', sql.Int, SPEC.groupId), input('frontId', sql.Int, frontId)]);
  const groupFrontLinks = await select(target, `SELECT IDMOD_FRONT FROM dbo.GRUPMOD_FRONT_MOD${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''} WHERE IDGRUPMOD_FRONT=@groupId ORDER BY IDMOD_FRONT`, [input('groupId', sql.Int, SPEC.groupId)]);
  const permissionRows = frontId === null || backendId === null ? [] : await select(target, `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO FROM dbo.GRUPMOD_FRONT_PERM${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''} WHERE IDGRUPMOD_FRONT=@groupId AND IDMOD_FRONT=@frontId AND IDMODULO=@backendId`, [input('groupId', sql.Int, SPEC.groupId), input('frontId', sql.Int, frontId), input('backendId', sql.Int, backendId)]);
  const otherGroupPermissions = await select(target, `SELECT IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO FROM dbo.GRUPMOD_FRONT_PERM${locked ? ' WITH (UPDLOCK,HOLDLOCK)' : ''} WHERE IDGRUPMOD_FRONT=@groupId ORDER BY IDMOD_FRONT,IDMODULO`, [input('groupId', sql.Int, SPEC.groupId)]);
  const legacyRole2 = await select(target, `
    SELECT p.IDROL,p.IDGRUP_MODULO,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO
    FROM dbo.ROL_GRUP_MODULO_PERM p
    JOIN dbo.GRUPMOD_MODULO gm ON gm.IDGRUP_MODULO=p.IDGRUP_MODULO
    JOIN dbo.MODULO m ON m.IDMODULO=gm.IDMODULO
    WHERE p.IDROL=2 AND LOWER(LTRIM(RTRIM(m.CODIGO)))=@code ORDER BY p.IDGRUP_MODULO`, [input('code', sql.NVarChar(50), SPEC.backendCode)]);
  const normalizedGrant = permissionRows.map((row) => ({ idGroup: Number(row.IDGRUPMOD_FRONT), idFront: Number(row.IDMOD_FRONT), idBackend: Number(row.IDMODULO), ...boolRow(row) }));
  const state = {
    identity,
    schema: { columns: schema, keyAndForeignKeys, indexes, triggers, foreignKeyColumns },
    group,
    fronts,
    backends,
    group3Audience: effectiveGroup3Audience,
    group3FrontLinks: groupFrontLinks,
    targetFrontLink: frontLinks,
    targetGrant: normalizedGrant,
    otherGroup3Permissions: otherGroupPermissions,
    legacyRole2Deptos: legacyRole2,
  };
  return state;
}

function evaluate(state) {
  const groupOk = state.group.length === 1 && asBool(state.group[0].ACTIVO);
  const frontOk = state.fronts.length <= 1 && (state.fronts.length === 0 || asBool(state.fronts[0].ACTIVO));
  const backendOk = state.backends.length === 1 && asBool(state.backends[0].ACTIVO);
  const role2Audience = state.group3Audience.filter((user) => user.idRol === 2);
  const otherAudience = state.group3Audience.filter((user) => user.idRol !== 2);
  const audienceOk = role2Audience.length === 3 && role2Audience.some((user) => user.idUsuario === 3) && role2Audience.every((user) => !user.hasUserOverride) && otherAudience.every((user) => user.explicitFrontTotal);
  const linkOk = state.targetFrontLink.length <= 1;
  const grantOk = state.targetGrant.length <= 1;
  const result = { databaseIdentity: state.identity.db === TARGET.db && state.identity.servidor === TARGET.sqlServerName, activeGroup3: groupOk, frontCodeUniqueOrAbsent: frontOk, backendDeptosUniqueActive: backendOk, group3AudienceNoOverrideAndOtherUsersTotal: audienceOk, frontLinkUniqueOrAbsent: linkOk, targetGrantUniqueOrAbsent: grantOk };
  return { checks: result, ready: Object.values(result).every(Boolean), role2Audience, otherAudience };
}

async function capturePreflight() {
  await pool.connect();
  const state = await getState(pool);
  const evaluation = evaluate(state);
  const baselineHash = stateHash(state);
  const file = evidencePath('crud_departamentos_preflight_dev');
  const evidence = { kind: 'crud-departamentos-preflight', utc: new Date().toISOString(), target: TARGET, spec: SPEC, baselineHash, ready: evaluation.ready, checks: evaluation.checks, role2Audience: evaluation.role2Audience, otherAudience: evaluation.otherAudience, state };
  writeNew(file, evidence);
  process.stdout.write(JSON.stringify({ evidence: file, baselineHash, ready: evaluation.ready, checks: evaluation.checks, role2Audience: evaluation.role2Audience, otherAudience: evaluation.otherAudience, targetFront: state.fronts, targetBackend: state.backends, targetGrant: state.targetGrant, identity: state.identity }) + '\n');
  return { file, evidence, state, evaluation };
}

function requireReady(evidence) {
  const currentStateHash = stateHash(evidence.state);
  if (currentStateHash !== evidence.baselineHash || !evidence.ready) fail('Preflight no listo o evidencia alterada; no se permite mutación');
}
async function assertManifestCurrent(target, manifest) {
  const current = await getState(target, true);
  if (stateHash(current) !== manifest.baselineHash) fail('Estado DEV cambió desde preflight; vuelve a medir');
  const evaluation = evaluate(current);
  if (!evaluation.ready) fail('Gates de audiencia/esquema no se cumplen');
  return current;
}

async function applyDesired(target, before) {
  let frontId = before.fronts.length ? Number(before.fronts[0].IDMOD_FRONT) : null;
  let frontCreated = false;
  if (frontId === null) {
    const insert = await execute(target, `INSERT INTO dbo.MOD_FRONT (CODIGO,NOMBRE,ACTIVO,FCNR,DEPTO) VALUES (@code,@name,1,SYSUTCDATETIME(),NULL); SELECT CAST(SCOPE_IDENTITY() AS int) AS id;`, [input('code', sql.NVarChar(50), SPEC.frontCode), input('name', sql.NVarChar(100), SPEC.frontName)]);
    frontId = Number(insert.recordset[0].id);
    frontCreated = true;
  }
  const backendId = Number(before.backends[0].IDMODULO);
  const linkCreated = before.targetFrontLink.length === 0;
  if (linkCreated) await execute(target, 'INSERT INTO dbo.GRUPMOD_FRONT_MOD (IDGRUPMOD_FRONT,IDMOD_FRONT) VALUES (@groupId,@frontId)', [input('groupId', sql.Int, SPEC.groupId), input('frontId', sql.Int, frontId)]);
  const grantCreated = before.targetGrant.length === 0;
  const previousGrant = before.targetGrant[0] ?? null;
  if (grantCreated) {
    await execute(target, `INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO) VALUES (@groupId,@frontId,@backendId,1,1,1,1,1)`, [input('groupId', sql.Int, SPEC.groupId), input('frontId', sql.Int, frontId), input('backendId', sql.Int, backendId)]);
  } else {
    await execute(target, `UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_READ=1,CAN_CREATE=1,CAN_UPDATE=1,CAN_DELETE=1,ACTIVO=1 WHERE IDGRUPMOD_FRONT=@groupId AND IDMOD_FRONT=@frontId AND IDMODULO=@backendId`, [input('groupId', sql.Int, SPEC.groupId), input('frontId', sql.Int, frontId), input('backendId', sql.Int, backendId)]);
  }
  const verify = await select(target, `SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=@groupId AND IDMOD_FRONT=@frontId AND IDMODULO=@backendId`, [input('groupId', sql.Int, SPEC.groupId), input('frontId', sql.Int, frontId), input('backendId', sql.Int, backendId)]);
  if (verify.length !== 1 || JSON.stringify(boolRow(verify[0])) !== JSON.stringify({ canRead: true, canCreate: true, canUpdate: true, canDelete: true, activo: true })) fail('Post-write RCUD verification failed');
  return { frontId, backendId, frontCreated, linkCreated, grantCreated, previousGrant, expectedGrant: { canRead: true, canCreate: true, canUpdate: true, canDelete: true, activo: true } };
}

async function rehearse(baselinePath) {
  const baseline = readManifest(baselinePath);
  requireReady(baseline);
  await pool.connect();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let mutation;
  let error;
  try {
    const before = await assertManifestCurrent(tx, baseline);
    mutation = await applyDesired(tx, before);
    const after = await getState(tx, true);
    if (!evaluate(after).ready || after.targetGrant.length !== 1 || JSON.stringify(boolRow(after.targetGrant[0])) !== JSON.stringify(mutation.expectedGrant)) fail('Postflight de ensayo no cumple RCUD/audiencia');
  } catch (e) { error = e; }
  finally { await tx.rollback(); }
  if (error) throw error;
  const afterRollback = await getState(pool);
  const rollbackExact = stateHash(afterRollback) === baseline.baselineHash;
  if (!rollbackExact) fail('Postflight tras rollback difiere de baseline');
  const file = evidencePath('crud_departamentos_rehearsal_rollback_dev');
  const result = { kind: 'crud-departamentos-rollback-rehearsal', utc: new Date().toISOString(), target: TARGET, baseline: path.basename(path.resolve(ROOT, baselinePath)), baselineHash: baseline.baselineHash, transactionRolledBack: true, rollbackExact, persistentRowsChanged: 0, identityGapPossible: mutation.frontCreated, mutation, postRollbackHash: stateHash(afterRollback), limitations: mutation.frontCreated ? 'Rollback restauró filas; SQL Server puede consumir IDENTITY al insertar MOD_FRONT dentro de la transacción. Sin datos persistentes, salvo posible hueco de identidad.' : 'Rollback restauró filas; no prueba HTTP/JWT ni consumidores externos.' };
  writeNew(file, result);
  process.stdout.write(JSON.stringify({ evidence: file, transactionRolledBack: true, rollbackExact, persistentRowsChanged: 0, identityGapPossible: mutation.frontCreated, mutation, identity: afterRollback.identity }) + '\n');
}

async function apply(baselinePath, expectedHash) {
  const baseline = readManifest(baselinePath);
  requireReady(baseline);
  if (!expectedHash || expectedHash !== baseline.baselineHash) fail('apply exige --confirm-hash igual al baseline DEV');
  await pool.connect();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let after;
  let mutation;
  try {
    const before = await assertManifestCurrent(tx, baseline);
    mutation = await applyDesired(tx, before);
    after = await getState(tx, true);
    const evalAfter = evaluate(after);
    if (!evalAfter.ready || after.targetGrant.length !== 1 || JSON.stringify(boolRow(after.targetGrant[0])) !== JSON.stringify(mutation.expectedGrant)) fail('Postflight de transacción no cumple RCUD/audiencia');
    tx.__beforeState = before;
    tx.__afterState = after;
    await tx.commit();
  } catch (e) { try { await tx.rollback(); } catch (_) {} throw e; }
  const manifestPath = evidencePath(`crud_departamentos_applied_${Date.now()}`);
  const applied = { kind: 'crud-departamentos-applied-recovery-manifest', utc: new Date().toISOString(), target: TARGET, baselineHash: baseline.baselineHash, mutation, beforeState: tx.__beforeState, afterHash: stateHash(tx.__afterState), status: 'committed' };
  writeNew(manifestPath, applied);
  process.stdout.write(JSON.stringify({ applied: true, evidence: manifestPath, target: TARGET, mutation, afterHash: applied.afterHash }) + '\n');
}

async function verify(manifestPath) {
  await pool.connect();
  const state = await getState(pool);
  const evaluation = evaluate(state);
  const expectedGrant = { canRead: true, canCreate: true, canUpdate: true, canDelete: true, activo: true };
  const grant = state.targetGrant.length === 1 && JSON.stringify(boolRow(state.targetGrant[0])) === JSON.stringify(expectedGrant);
  const result = { kind: 'crud-departamentos-verify', utc: new Date().toISOString(), target: TARGET, ready: evaluation.ready && grant, checks: evaluation.checks, grantRCUD: grant, group3Audience: state.group3Audience, identity: state.identity };
  const file = evidencePath('crud_departamentos_verify_dev');
  writeNew(file, result);
  process.stdout.write(JSON.stringify({ evidence: file, ...result }) + '\n');
  if (!result.ready) fail('Verify no encontró estado RCUD esperado');
  if (manifestPath) {
    const applied = readManifest(manifestPath);
    if (applied.kind !== 'crud-departamentos-applied-recovery-manifest' || applied.afterHash !== stateHash(state)) fail('Verify no coincide con manifest de aplicación');
  }
}

async function recover(manifestPath) {
  if (!manifestPath) fail('recovery exige ruta a manifest committed');
  const manifest = readManifest(manifestPath);
  if (manifest.kind !== 'crud-departamentos-applied-recovery-manifest' || manifest.status !== 'committed') fail('Manifest de recovery no válido');
  await pool.connect();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let baselineHash;
  try {
    const current = await getState(tx, true);
    if (stateHash(current) !== manifest.afterHash) fail('Estado cambió desde apply; recovery abortado para preservar cambios ajenos');
    const m = manifest.mutation;
    if (m.grantCreated) {
      await execute(tx, 'DELETE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=@groupId AND IDMOD_FRONT=@frontId AND IDMODULO=@backendId', [input('groupId', sql.Int, SPEC.groupId), input('frontId', sql.Int, m.frontId), input('backendId', sql.Int, m.backendId)]);
    } else if (m.previousGrant) {
      const p = m.previousGrant;
      await execute(tx, 'UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_READ=@r,CAN_CREATE=@c,CAN_UPDATE=@u,CAN_DELETE=@d,ACTIVO=@a WHERE IDGRUPMOD_FRONT=@g AND IDMOD_FRONT=@f AND IDMODULO=@b', [input('r', sql.Bit, p.canRead), input('c', sql.Bit, p.canCreate), input('u', sql.Bit, p.canUpdate), input('d', sql.Bit, p.canDelete), input('a', sql.Bit, p.activo), input('g', sql.Int, SPEC.groupId), input('f', sql.Int, m.frontId), input('b', sql.Int, m.backendId)]);
    }
    if (m.linkCreated) await execute(tx, 'DELETE FROM dbo.GRUPMOD_FRONT_MOD WHERE IDGRUPMOD_FRONT=@g AND IDMOD_FRONT=@f', [input('g', sql.Int, SPEC.groupId), input('f', sql.Int, m.frontId)]);
    if (m.frontCreated) {
      const references = manifest.beforeState.schema.foreignKeyColumns.filter((fk) => fk.referencedTable === 'MOD_FRONT' && fk.referencedColumn === 'IDMOD_FRONT');
      for (const fk of references) {
        const schemaName = `[${String(fk.parentSchema).replaceAll(']', ']]')}]`;
        const tableName = `[${String(fk.parentTable).replaceAll(']', ']]')}]`;
        const columnName = `[${String(fk.parentColumn).replaceAll(']', ']]')}]`;
        const children = await select(tx, `SELECT COUNT_BIG(*) AS childCount FROM ${schemaName}.${tableName} WHERE ${columnName}=@f`, [input('f', sql.Int, m.frontId)]);
        if (Number(children[0].childCount) !== 0) fail(`MOD_FRONT nuevo ya tiene referencias en ${fk.parentSchema}.${fk.parentTable}; recovery conserva fila`);
      }
      await execute(tx, 'DELETE FROM dbo.MOD_FRONT WHERE IDMOD_FRONT=@f AND CODIGO=@code', [input('f', sql.Int, m.frontId), input('code', sql.NVarChar(50), SPEC.frontCode)]);
    }
    const baseline = await getState(tx, true);
    baselineHash = stateHash(baseline);
    if (baselineHash !== manifest.baselineHash) fail('Recovery no restaura baseline exacto');
    await tx.commit();
  } catch (e) { try { await tx.rollback(); } catch (_) {} throw e; }
  const file = evidencePath('crud_departamentos_recovery_dev');
  writeNew(file, { kind: 'crud-departamentos-recovery', utc: new Date().toISOString(), target: TARGET, manifest: path.basename(path.resolve(ROOT, manifestPath)), restoredBaselineHash: baselineHash, exact: baselineHash === manifest.baselineHash });
  process.stdout.write(JSON.stringify({ evidence: file, exact: baselineHash === manifest.baselineHash, restoredBaselineHash: baselineHash }) + '\n');
}

async function main() {
  const [mode = 'preflight', arg1, arg2] = process.argv.slice(2);
  if (mode === 'preflight') return capturePreflight();
  if (mode === 'rehearse') return rehearse(arg1);
  if (mode === 'apply') return apply(arg1, arg2);
  if (mode === 'verify') return verify(arg1);
  if (mode === 'recovery') return recover(arg1);
  fail('Uso: node crud-departamentos-migration-dev.cjs [preflight|rehearse <baseline.json>|apply <baseline.json> <confirm-hash>|verify [apply-manifest.json]|recovery <apply-manifest.json>]');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
