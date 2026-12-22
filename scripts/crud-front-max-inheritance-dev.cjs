'use strict';

// Reversible DEV-only expansion of verified Front -> Backend relationships.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sql = require('mssql');
const dotenv = require('dotenv');
const { getFrontBackendCandidates } = require('../src/modules/access/front-backend-catalog.ts');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const identityExpected = { db: 'IOEDESARROLLO', servidor: 'dd7842d7ba7e' };
const added = Object.freeze({
  PV_CAJAS: ['dat-form', 'datcatreg', 'datcatuso', 'jrq'],
  FACTURA: ['datcatreg', 'datcatuso'],
  FACTURA_MTTOCLIENTE: ['datcatreg', 'datcatuso'],
  GES_CRED: ['datcatreg', 'datcatuso'],
  FACTURA_QUADRUM: ['datcatreg', 'datcatuso'],
  DAT_JAA_MB51: ['jrq'],
  DAT_JAA_MB52: ['jrq'],
  DAT_JAA_MERM: ['jrq'],
  DAT_JAO_ORD: ['jrq'],
  DAT_REC: ['jrq'],
  DAT_JAA_SUG: ['jrq'],
});
const flags = ['CAN_READ', 'CAN_CREATE', 'CAN_UPDATE', 'CAN_DELETE'];
const mode = process.argv[2];
const inputPath = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!['--plan', '--rehearse', '--apply', '--rollback'].includes(mode)) {
  throw Error('Uso: --plan | --rehearse | --apply <preflight.json> | --rollback <applied.json>');
}
if ((mode === '--apply' || mode === '--rollback') && !inputPath) {
  throw Error(`${mode} requiere ruta de evidencia`);
}
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 ||
    env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) {
  throw Error('Configuración no coincide con desarrollo autorizado');
}

const pool = new sql.ConnectionPool({
  server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO',
  user: env.DB_USER, password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  connectionTimeout: 10000, requestTimeout: 30000,
});
const evidenceDir = path.join(root, 'outputs', 'crud_front_max_inheritance_dev');
const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const permissionKey = (row) => `${row.IDGRUPMOD_FRONT}/${row.IDMOD_FRONT}/${row.IDMODULO}`;
const same = (a, b) => digest(a) === digest(b);
const appliedPayload = (value) => ({
  identity: value.identity,
  preflight: value.preflight,
  planHash: value.planHash,
  schema: value.schema,
  before: value.before,
  after: value.after,
  inserted: value.inserted,
  updates: value.updates,
});
function save(label, value) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const file = path.join(evidenceDir, `${label}_${crypto.randomUUID()}.json`);
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  return file;
}

async function getIdentity(request) {
  const row = (await request.query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (row?.db !== identityExpected.db || row?.servidor !== identityExpected.servidor) {
    throw Error('Identidad DEV no coincide');
  }
  return row;
}

async function getSchema(request) {
  const sets = (await request.query(`
    SELECT c.name, t.name AS type, c.is_nullable
    FROM sys.columns c JOIN sys.types t ON c.user_type_id=t.user_type_id
    WHERE c.object_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') ORDER BY c.column_id;
    SELECT i.name, i.is_primary_key, i.is_unique, ic.is_included_column,
           ic.key_ordinal, ic.index_column_id, c.name AS column_name
    FROM sys.indexes i JOIN sys.index_columns ic
      ON i.object_id=ic.object_id AND i.index_id=ic.index_id
    JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
    WHERE i.object_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') AND i.is_hypothetical=0
    ORDER BY i.name, ic.is_included_column, ic.key_ordinal, ic.index_column_id;
    SELECT fk.name, OBJECT_NAME(fk.referenced_object_id) AS target,
           fk.is_disabled, fkc.constraint_column_id, pc.name AS column_name,
           rc.name AS target_column
    FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc
      ON fk.object_id=fkc.constraint_object_id
    JOIN sys.columns pc ON pc.object_id=fkc.parent_object_id AND pc.column_id=fkc.parent_column_id
    JOIN sys.columns rc ON rc.object_id=fkc.referenced_object_id AND rc.column_id=fkc.referenced_column_id
    WHERE fk.parent_object_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM')
    ORDER BY fk.name, fkc.constraint_column_id;
    SELECT tr.name, tr.is_disabled FROM sys.triggers tr
    WHERE tr.parent_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') ORDER BY tr.name;
    SELECT dc.name, dc.definition, c.name AS column_name
    FROM sys.default_constraints dc JOIN sys.columns c
      ON c.object_id=dc.parent_object_id AND c.column_id=dc.parent_column_id
    WHERE dc.parent_object_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') ORDER BY c.column_id;
  `)).recordsets;
  return { columns: sets[0], indexes: sets[1], foreignKeys: sets[2], triggers: sets[3], defaults: sets[4] };
}

function assertSchema(schema) {
  const expectedColumns = [
    ['IDGRUPMOD_FRONT', 'int'], ['IDMOD_FRONT', 'int'], ['IDMODULO', 'int'],
    ['CAN_READ', 'bit'], ['CAN_CREATE', 'bit'], ['CAN_UPDATE', 'bit'],
    ['CAN_DELETE', 'bit'], ['ACTIVO', 'bit'], ['FCNR', 'datetime2'],
  ];
  if (JSON.stringify(schema.columns.map((c) => [c.name, c.type])) !== JSON.stringify(expectedColumns) ||
      schema.columns.some((c) => c.is_nullable)) throw Error('Columnas de GRUPMOD_FRONT_PERM inesperadas');
  const primary = schema.indexes.filter((i) => i.is_primary_key && !i.is_included_column)
    .sort((a, b) => a.key_ordinal - b.key_ordinal).map((i) => i.column_name);
  if (JSON.stringify(primary) !== JSON.stringify(['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO'])) {
    throw Error('PK de GRUPMOD_FRONT_PERM inesperada');
  }
  if (!schema.indexes.some((i) => i.name === 'IX_GMFP_GROUP_BACKEND')) {
    throw Error('Índice IX_GMFP_GROUP_BACKEND no encontrado');
  }
  const targets = new Set(schema.foreignKeys.map((f) => f.target));
  if (!targets.has('GRUPMOD_FRONT_MOD') || !targets.has('MODULO') || schema.foreignKeys.some((f) => f.is_disabled)) {
    throw Error('FK de GRUPMOD_FRONT_PERM inesperadas o deshabilitadas');
  }
  if (schema.triggers.some((t) => !t.is_disabled)) throw Error('Hay triggers activos; revisar antes de escribir');
  if (!schema.defaults.some((d) => d.column_name === 'FCNR')) throw Error('FCNR no tiene DEFAULT; insertar requiere revisión');
}

async function snapshot(request) {
  const sets = (await request.query(`
    SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,
      CONVERT(varchar(33),FCNR,126) AS FCNR
    FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK)
    ORDER BY IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO;
    SELECT IDGRUPMOD_FRONT,IDMOD_FRONT FROM dbo.GRUPMOD_FRONT_MOD WITH (HOLDLOCK)
      ORDER BY IDGRUPMOD_FRONT,IDMOD_FRONT;
    SELECT IDGRUPMOD_FRONT,ACTIVO FROM dbo.GRUPMOD_FRONT WITH (HOLDLOCK) ORDER BY IDGRUPMOD_FRONT;
    SELECT IDMOD_FRONT,CODIGO,ACTIVO FROM dbo.MOD_FRONT WITH (HOLDLOCK) ORDER BY IDMOD_FRONT;
    SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO WITH (HOLDLOCK) ORDER BY IDMODULO;
    SELECT DISTINCT u.IDUSUARIO,COALESCE(a.IDGRUPMOD_FRONT,r.IDGRUPMOD_FRONT) AS grupo
    FROM dbo.USUARIO u WITH (HOLDLOCK)
    LEFT JOIN dbo.USR_GRUPMOD_FRONT a WITH (HOLDLOCK)
      ON a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1
    LEFT JOIN dbo.ROL_GRUPMOD_FRONT r WITH (HOLDLOCK)
      ON a.IDUSUARIO IS NULL AND r.IDROL=u.IDROL AND r.ACTIVO=1
    WHERE u.ESTATUS='ACTIVO' AND u.IDUSUARIO>0 AND u.IDROL>=0
    ORDER BY u.IDUSUARIO,grupo;
    SELECT IDUSUARIO,IDROL,SUC,ESTATUS FROM dbo.USUARIO WITH (HOLDLOCK)
      WHERE ESTATUS='ACTIVO' AND IDUSUARIO>0 AND IDROL>=0 ORDER BY IDUSUARIO;
    SELECT * FROM dbo.USR_MOD_SUC WITH (HOLDLOCK);
  `)).recordsets;
  const branches = sets[7].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    permissions: sets[0], links: sets[1], groups: sets[2], fronts: sets[3],
    backends: sets[4], memberships: sets[5], users: sets[6], branches,
  };
}

function buildPlan(s) {
  const rows = [];
  const updates = [];
  const unconfigured = [];
  for (const [frontCode, newCodes] of Object.entries(added)) {
    const frontMatches = s.fronts.filter((f) => f.CODIGO.trim().toUpperCase() === frontCode && f.ACTIVO);
    if (frontMatches.length !== 1) throw Error(`Front ambiguo o inactivo: ${frontCode}`);
    const front = frontMatches[0];
    const candidates = getFrontBackendCandidates(frontCode).map((code) => code.trim().toLowerCase());
    if (newCodes.some((code) => !candidates.includes(code))) throw Error(`Mapa fuente no contiene relación aprobada: ${frontCode}`);
    const oldCodes = candidates.filter((code) => !newCodes.includes(code));
    const oldModules = oldCodes.map((code) => {
      const matches = s.backends.filter((b) => b.CODIGO.trim().toLowerCase() === code && b.ACTIVO);
      if (matches.length !== 1) throw Error(`Backend base ambiguo o inactivo: ${code}`);
      return matches[0];
    });
    const newModules = newCodes.map((code) => {
      const matches = s.backends.filter((b) => b.CODIGO.trim().toLowerCase() === code && b.ACTIVO);
      if (matches.length !== 1) throw Error(`Backend nuevo ambiguo o inactivo: ${code}`);
      return matches[0];
    });
    const allowedIds = new Set([...oldModules, ...newModules].map((b) => b.IDMODULO));
    for (const link of s.links.filter((x) => x.IDMOD_FRONT === front.IDMOD_FRONT &&
      s.groups.some((g) => g.IDGRUPMOD_FRONT === x.IDGRUPMOD_FRONT && g.ACTIVO))) {
      const base = s.permissions.filter((p) => p.IDGRUPMOD_FRONT === link.IDGRUPMOD_FRONT && p.IDMOD_FRONT === front.IDMOD_FRONT);
      if (base.some((p) => !allowedIds.has(p.IDMODULO))) throw Error(`Relación no canónica existente: ${frontCode}/${link.IDGRUPMOD_FRONT}`);
      if (base.some((p) => !p.ACTIVO && flags.some((f) => p[f]))) throw Error(`Banderas inactivas requieren conciliación: ${frontCode}/${link.IDGRUPMOD_FRONT}`);
      const existingNew = base.filter((p) => newModules.some((b) => b.IDMODULO === p.IDMODULO));
      if (existingNew.length) throw Error(`Destino ya existe; revisar manifest: ${frontCode}/${link.IDGRUPMOD_FRONT}`);
      const source = base.filter((p) => oldModules.some((b) => b.IDMODULO === p.IDMODULO));
      if (!source.length) {
        unconfigured.push({ group: link.IDGRUPMOD_FRONT, front: frontCode });
        continue;
      }
      if (source.length !== oldModules.length) throw Error(`Permisos base incompletos: ${frontCode}/${link.IDGRUPMOD_FRONT}`);
      const activeSource = source.filter((p) => p.ACTIVO);
      const active = activeSource.length > 0;
      const maximum = Object.fromEntries(flags.map((f) => [f, activeSource.some((p) => p[f])]));
      for (const previous of source) {
        const desired = { ...maximum, ACTIVO: active };
        if (flags.some((f) => previous[f] !== desired[f]) || previous.ACTIVO !== desired.ACTIVO) {
          updates.push({ key: permissionKey(previous), before: previous, after: { ...previous, ...desired } });
        }
      }
      for (const backend of newModules) {
        rows.push({
          IDGRUPMOD_FRONT: link.IDGRUPMOD_FRONT,
          IDMOD_FRONT: front.IDMOD_FRONT,
          IDMODULO: backend.IDMODULO,
          ...maximum,
          ACTIVO: active,
          front: frontCode,
          backend: backend.CODIGO.trim(),
        });
      }
    }
  }
  rows.sort((a, b) => a.IDGRUPMOD_FRONT - b.IDGRUPMOD_FRONT || a.IDMOD_FRONT - b.IDMOD_FRONT || a.IDMODULO - b.IDMODULO);
  updates.sort((a, b) => a.key.localeCompare(b.key));
  if (rows.length !== 46) throw Error(`Cantidad nueva inesperada: ${rows.length}; preflight esperaba 46`);
  return { rows, updates, unconfigured };
}

function backendMap(s) {
  return new Map(s.backends.filter((b) => b.ACTIVO).map((b) => [b.IDMODULO, b.CODIGO.trim().toLowerCase()]));
}

function userMatrix(s, useNewMap) {
  const groupActive = new Set(s.groups.filter((g) => g.ACTIVO).map((g) => g.IDGRUPMOD_FRONT));
  const frontByCode = new Map(s.fronts.filter((f) => f.ACTIVO).map((f) => [f.CODIGO.trim().toUpperCase(), f]));
  const activeLinks = new Set(s.links.map((l) => `${l.IDGRUPMOD_FRONT}/${l.IDMOD_FRONT}`));
  const backendCodes = backendMap(s);
  const grantsByGroupFront = new Map();
  for (const p of s.permissions) {
    if (!p.ACTIVO || !groupActive.has(p.IDGRUPMOD_FRONT)) continue;
    const front = s.fronts.find((f) => f.IDMOD_FRONT === p.IDMOD_FRONT && f.ACTIVO);
    const backend = backendCodes.get(p.IDMODULO);
    if (!front || !backend || !activeLinks.has(`${p.IDGRUPMOD_FRONT}/${p.IDMOD_FRONT}`)) continue;
    const code = front.CODIGO.trim().toUpperCase();
    const accepted = useNewMap
      ? getFrontBackendCandidates(code).map((x) => x.toLowerCase())
      : getFrontBackendCandidates(code).map((x) => x.toLowerCase()).filter((x) => !added[code]?.includes(x));
    if (!accepted.includes(backend)) continue;
    const key = `${p.IDGRUPMOD_FRONT}/${code}`;
    if (!grantsByGroupFront.has(key)) grantsByGroupFront.set(key, []);
    grantsByGroupFront.get(key).push(p);
  }
  const assignments = new Map();
  for (const row of s.memberships) {
    const id = row.IDUSUARIO;
    if (!assignments.has(id)) assignments.set(id, new Set());
    if (row.grupo !== null && row.grupo !== undefined) assignments.get(id).add(row.grupo);
  }
  const matrix = [];
  for (const userId of [...assignments.keys()].sort((a, b) => a - b)) {
    const groups = assignments.get(userId);
    for (const frontCode of Object.keys(added).sort()) {
      const front = frontByCode.get(frontCode);
      if (!front) throw Error(`Front falta al calcular matriz: ${frontCode}`);
      const total = groups.has(0);
      const effective = Object.fromEntries(flags.map((f) => [f, total]));
      if (!total) {
        for (const groupId of groups) {
          if (!groupActive.has(groupId)) continue;
          for (const row of grantsByGroupFront.get(`${groupId}/${frontCode}`) ?? []) {
            for (const f of flags) effective[f] ||= !!row[f];
          }
        }
      }
      matrix.push({ user: userId, front: frontCode, flags: Object.values(effective) });
    }
  }
  return matrix;
}

function makeManifest(identity, schema, before) {
  const plan = buildPlan(before);
  const manifest = { identity, utc: new Date().toISOString(), schema, before, allowed: added, ...plan };
  manifest.hash = digest({ identity, schema, before, allowed: added, rows: plan.rows, updates: plan.updates, unconfigured: plan.unconfigured });
  return manifest;
}

function assertManifest(manifest) {
  const plan = buildPlan(manifest.before);
  const expected = digest({ identity: manifest.identity, schema: manifest.schema, before: manifest.before,
    allowed: manifest.allowed, rows: plan.rows, updates: plan.updates, unconfigured: plan.unconfigured });
  if (!manifest.hash || manifest.hash !== expected) throw Error('Hash del manifest inválido');
  if (!same(manifest.allowed, added)) throw Error('Allowlist del manifest cambió');
  if (!same(manifest.identity, identityExpected)) throw Error('Identidad del manifest inválida');
  if (!same(manifest.rows, plan.rows) || !same(manifest.updates, plan.updates) ||
      !same(manifest.unconfigured, plan.unconfigured)) throw Error('Plan del manifest no coincide con el preflight reconstruido');
}

function assertAppliedPlan(applied) {
  const plan = buildPlan(applied.before);
  const expectedPlanHash = digest({ identity: applied.identity, schema: applied.schema, before: applied.before,
    allowed: added, rows: plan.rows, updates: plan.updates, unconfigured: plan.unconfigured });
  if (applied.planHash !== expectedPlanHash || !same(applied.inserted, plan.rows) || !same(applied.updates, plan.updates)) {
    throw Error('La evidencia aplicada no coincide con el plan Front/Backend reconstruido');
  }
}

function assertUnchangedState(before, after) {
  for (const field of ['links', 'groups', 'fronts', 'backends', 'memberships', 'users', 'branches']) {
    if (!same(before[field], after[field])) throw Error(`Estado ajeno cambió durante la transacción: ${field}`);
  }
}

function assertAppliedState(before, after, plan) {
  assertUnchangedState(before, after);
  if (after.permissions.length !== before.permissions.length + plan.rows.length) throw Error('Conteo postflight inesperado');
  const updateKeys = new Set(plan.updates.map((u) => u.key));
  const insertedKeys = new Set(plan.rows.map(permissionKey));
  const afterByKey = new Map(after.permissions.map((p) => [permissionKey(p), p]));
  if (afterByKey.size !== after.permissions.length) throw Error('Clave duplicada en GRUPMOD_FRONT_PERM');
  const beforeByKey = new Map(before.permissions.map((p) => [permissionKey(p), p]));
  for (const row of before.permissions) {
    const current = afterByKey.get(permissionKey(row));
    if (!current) throw Error(`Fila previa desapareció: ${permissionKey(row)}`);
    if (!updateKeys.has(permissionKey(row)) && !same(current, row)) throw Error(`Fila no autorizada modificada: ${permissionKey(row)}`);
  }
  for (const update of plan.updates) {
    const current = afterByKey.get(update.key);
    if (!current || flags.some((f) => current[f] !== update.after[f]) || current.ACTIVO !== update.after.ACTIVO || current.FCNR !== update.before.FCNR) {
      throw Error(`Normalización de máximo no coincide: ${update.key}`);
    }
  }
  for (const row of plan.rows) {
    const current = afterByKey.get(permissionKey(row));
    if (!current || flags.some((f) => current[f] !== row[f]) || current.ACTIVO !== row.ACTIVO) throw Error(`Fila insertada no coincide: ${permissionKey(row)}`);
  }
  if ([...insertedKeys].some((key) => beforeByKey.has(key))) throw Error('Preimagen ya contiene destino nuevo');
  const oldRights = userMatrix(before, false);
  const newRights = userMatrix(after, true);
  if (!same(oldRights, newRights)) throw Error('La matriz efectiva CRUD por usuario/Front cambió');
  return { affectedUsers: new Set(oldRights.map((r) => r.user)).size, comparedUserFronts: oldRights.length, rightsHash: digest(oldRights) };
}

async function applyChanges(tx, before, plan) {
  for (const update of plan.updates) {
    const q = tx.request();
    q.input('group', sql.Int, update.before.IDGRUPMOD_FRONT).input('front', sql.Int, update.before.IDMOD_FRONT).input('backend', sql.Int, update.before.IDMODULO);
    for (const f of flags) q.input(`before_${f}`, sql.Bit, update.before[f]).input(f, sql.Bit, update.after[f]);
    q.input('before_active', sql.Bit, update.before.ACTIVO).input('active', sql.Bit, update.after.ACTIVO);
    const result = await q.query(`UPDATE dbo.GRUPMOD_FRONT_PERM
      SET CAN_READ=@CAN_READ,CAN_CREATE=@CAN_CREATE,CAN_UPDATE=@CAN_UPDATE,CAN_DELETE=@CAN_DELETE,ACTIVO=@active
      WHERE IDGRUPMOD_FRONT=@group AND IDMOD_FRONT=@front AND IDMODULO=@backend
        AND CAN_READ=@before_CAN_READ AND CAN_CREATE=@before_CAN_CREATE AND CAN_UPDATE=@before_CAN_UPDATE
        AND CAN_DELETE=@before_CAN_DELETE AND ACTIVO=@before_active`);
    if (result.rowsAffected[0] !== 1) throw Error(`Preimagen cambió al actualizar ${update.key}`);
  }
  for (const row of plan.rows) {
    const q = tx.request();
    for (const key of ['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO', ...flags, 'ACTIVO']) q.input(key, key.startsWith('ID') ? sql.Int : sql.Bit, row[key]);
    const result = await q.query(`INSERT dbo.GRUPMOD_FRONT_PERM
      (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO)
      VALUES(@IDGRUPMOD_FRONT,@IDMOD_FRONT,@IDMODULO,@CAN_READ,@CAN_CREATE,@CAN_UPDATE,@CAN_DELETE,@ACTIVO)`);
    if (result.rowsAffected[0] !== 1) throw Error(`No se insertó ${permissionKey(row)}`);
  }
  return snapshot(tx.request());
}

async function main() {
  await pool.connect();
  const identity = await getIdentity(pool.request());
  if (mode === '--rollback') {
    const applied = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    const expectedHash = digest(appliedPayload(applied));
    if (expectedHash !== applied.hash || !same(applied.identity, identityExpected)) throw Error('Evidencia de aplicación inválida');
    assertAppliedPlan(applied);
    const tx = pool.transaction();
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const schema = await getSchema(tx.request()); assertSchema(schema);
      if (!same(schema, applied.schema)) throw Error('Esquema cambió; rollback detenido');
      const current = await snapshot(tx.request());
      if (!same(current, applied.after)) throw Error('Estado actual difiere del after aplicado; rollback detenido');
      for (const row of applied.inserted) {
        const q = tx.request();
        for (const key of ['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO', ...flags, 'ACTIVO']) q.input(key, key.startsWith('ID') ? sql.Int : sql.Bit, row[key]);
        const result = await q.query(`DELETE dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=@IDGRUPMOD_FRONT AND IDMOD_FRONT=@IDMOD_FRONT AND IDMODULO=@IDMODULO AND CAN_READ=@CAN_READ AND CAN_CREATE=@CAN_CREATE AND CAN_UPDATE=@CAN_UPDATE AND CAN_DELETE=@CAN_DELETE AND ACTIVO=@ACTIVO`);
        if (result.rowsAffected[0] !== 1) throw Error(`Rollback insert cambió: ${permissionKey(row)}`);
      }
      for (const update of applied.updates) {
        const q = tx.request();
        q.input('group', sql.Int, update.before.IDGRUPMOD_FRONT).input('front', sql.Int, update.before.IDMOD_FRONT).input('backend', sql.Int, update.before.IDMODULO);
        for (const f of flags) q.input(`current_${f}`, sql.Bit, update.after[f]).input(f, sql.Bit, update.before[f]);
        q.input('current_active', sql.Bit, update.after.ACTIVO).input('active', sql.Bit, update.before.ACTIVO);
        const result = await q.query(`UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_READ=@CAN_READ,CAN_CREATE=@CAN_CREATE,CAN_UPDATE=@CAN_UPDATE,CAN_DELETE=@CAN_DELETE,ACTIVO=@active
          WHERE IDGRUPMOD_FRONT=@group AND IDMOD_FRONT=@front AND IDMODULO=@backend AND CAN_READ=@current_CAN_READ AND CAN_CREATE=@current_CAN_CREATE AND CAN_UPDATE=@current_CAN_UPDATE AND CAN_DELETE=@current_CAN_DELETE AND ACTIVO=@current_active`);
        if (result.rowsAffected[0] !== 1) throw Error(`Rollback update cambió: ${update.key}`);
      }
      const restored = await snapshot(tx.request());
      if (!same(restored, applied.before)) throw Error('Rollback no restaura preimagen exacta');
      await tx.commit();
      const post = await snapshot(pool.request());
      if (!same(post, applied.before)) throw Error('Postflight rollback difiere de preimagen');
      const evidence = save('rollback', { identity, source: inputPath, utc: new Date().toISOString(), hash: digest(post), rows: applied.inserted.length, restored: true });
      console.log(JSON.stringify({ mode, rows: applied.inserted.length, evidence }));
    } catch (error) { await tx.rollback().catch(() => {}); throw error; }
    return;
  }

  let sourceManifest;
  if (mode === '--apply') {
    sourceManifest = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    assertManifest(sourceManifest);
  }
  const tx = pool.transaction();
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const schema = await getSchema(tx.request());
    assertSchema(schema);
    let before, manifest;
    if (mode === '--apply') {
      if (!same(schema, sourceManifest.schema)) throw Error('Esquema cambió desde el preflight');
      before = await snapshot(tx.request());
      if (!same(before, sourceManifest.before)) throw Error('Estado cambió desde preflight; vuelve a ejecutar --plan');
      manifest = sourceManifest;
    } else {
      before = await snapshot(tx.request());
      manifest = makeManifest(identity, schema, before);
    }
    if (mode === '--plan') {
      const file = save('preflight', manifest);
      await tx.rollback();
      console.log(JSON.stringify({ mode, file, hash: manifest.hash, rows: manifest.rows.length, updates: manifest.updates.length, unconfigured: manifest.unconfigured.length }));
      return;
    }
    const after = await applyChanges(tx, before, manifest);
    const comparison = assertAppliedState(before, after, manifest);
    if (mode === '--rehearse') {
      await tx.rollback();
      const final = await snapshot(pool.request());
      if (!same(final, before)) throw Error('Ensayo dejó diferencias después del rollback');
      const preflight = save('preflight_rehearse', manifest);
      const evidence = save('rehearsal', { identity, utc: new Date().toISOString(), preflight, planHash: manifest.hash, comparison, afterDuring: after, finalHash: digest(final) });
      console.log(JSON.stringify({ mode, rows: manifest.rows.length, updates: manifest.updates.length, comparison, evidence }));
      return;
    }
    if (mode !== '--apply') throw Error('Modo de ejecución inesperado');
    const applied = { identity, utc: new Date().toISOString(), preflight: inputPath, planHash: manifest.hash,
      schema, before, after, inserted: manifest.rows, updates: manifest.updates };
    applied.hash = digest(appliedPayload(applied));
    const intent = save('apply_intent', applied);
    await tx.commit();
    const post = await snapshot(pool.request());
    if (!same(post, after)) throw Error('Postflight persistido cambió; conserva evidencia y revisa antes de rollback');
    const receipt = { ...applied, after: post, postflightVerified: true, postflightUtc: new Date().toISOString() };
    receipt.hash = digest(appliedPayload(receipt));
    const evidence = save('applied', receipt);
    console.log(JSON.stringify({ mode, rows: manifest.rows.length, updates: manifest.updates.length, comparison, intent, evidence }));
  } catch (error) { await tx.rollback().catch(() => {}); throw error; }
}

main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
