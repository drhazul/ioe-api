const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const moduleCode = 'traspasos-almacenes';
const moduleName = 'Traspasos de almacenes';
const mode = String(process.argv[2] ?? '').trim().toLowerCase();
const stamp = 'ola112_20261220';
const evidencePath = (step) => path.join(root, 'outputs', `traspasos_backend_catalog_${stamp}_${step}.json`);

if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) {
  throw new Error('Configuración no coincide con desarrollo autorizado');
}
if (!['preflight', 'apply', 'verify', 'rollback'].includes(mode)) {
  throw new Error('Uso: node 2026-12-20_traspasos_backend_catalog_dev.cjs preflight|apply|verify|rollback');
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

async function assertIdentity(request) {
  const identity = (await request.query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))
    .recordset[0];
  if (identity?.db !== 'IOEDESARROLLO' || identity?.servidor !== 'dd7842d7ba7e') {
    throw new Error('Identidad DEV no coincide');
  }
  return identity;
}

async function readModule(request) {
  request.input('codigo', sql.NVarChar(100), moduleCode);
  return (await request.query(`
    SELECT IDMODULO, CODIGO, NOMBRE, ACTIVO
    FROM dbo.MODULO
    WHERE UPPER(LTRIM(RTRIM(CODIGO))) = UPPER(LTRIM(RTRIM(@codigo)))
  `)).recordset;
}

async function saveEvidence(step, payload) {
  const file = evidencePath(step);
  fs.writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify({ file, step, created: payload.created ?? false }) + '\n');
}

async function main() {
  await pool.connect();
  if (mode === 'preflight') {
    const request = pool.request();
    const identity = await assertIdentity(request);
    const rows = await readModule(request);
    const schemaRequest = pool.request().input('codigo', sql.NVarChar(100), moduleCode);
    const schema = await schemaRequest.query(`
      SELECT c.name, c.is_identity, c.is_nullable, TYPE_NAME(c.user_type_id) AS tipo
      FROM sys.columns c
      WHERE c.object_id = OBJECT_ID('dbo.MODULO')
      ORDER BY c.column_id;
      SELECT i.name, i.is_unique, i.is_primary_key, c.name AS columna
      FROM sys.indexes i
      JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      WHERE i.object_id = OBJECT_ID('dbo.MODULO') AND i.index_id > 0
      ORDER BY i.name, ic.key_ordinal;
      SELECT COUNT_BIG(*) AS permisos
      FROM dbo.GRUPMOD_FRONT_PERM p
      JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO
      WHERE UPPER(LTRIM(RTRIM(m.CODIGO))) = UPPER(LTRIM(RTRIM(@codigo)));
    `).then((result) => result.recordsets);
    const columns = schema[0] ?? [];
    const indexes = schema[1] ?? [];
    const permissions = Number(schema[2]?.[0]?.permisos ?? 0);
    const idIdentity = columns.some((item) => item.name === 'IDMODULO' && item.is_identity);
    const uniqueCode = indexes.some((item) => item.name === 'UQ_MODULO_CODIGO' && item.is_unique && item.columna === 'CODIGO');
    if (!idIdentity || !uniqueCode || rows.length > 1 || permissions !== 0) {
      throw new Error('Preflight inesperado: revisar schema, duplicados o grants existentes');
    }
    await saveEvidence('preflight', {
      identity,
      utc: new Date().toISOString(),
      target: { codigo: moduleCode, nombre: moduleName },
      existing: rows,
      permissions,
      schema: { idIdentity, uniqueCode },
      dml: false,
    });
    return;
  }

  if (mode === 'apply') {
    const preflight = JSON.parse(fs.readFileSync(evidencePath('preflight'), 'utf8'));
    if (preflight?.identity?.db !== 'IOEDESARROLLO' || preflight?.identity?.servidor !== 'dd7842d7ba7e' || preflight?.existing?.length !== 0 || preflight?.permissions !== 0 || Date.now() - Date.parse(preflight.utc) > 60 * 60 * 1000) {
      throw new Error('Preflight ausente, vencido o distinto; ejecutar preflight nuevamente');
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const request = new sql.Request(transaction);
      const identity = await assertIdentity(request);
      const existing = await readModule(request);
      if (existing.length !== 0) throw new Error('MODULO ya contiene código; apply cancelado');
      const grants = await request.query(`
        SELECT COUNT_BIG(*) AS permisos
        FROM dbo.GRUPMOD_FRONT_PERM p
        JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO
        WHERE UPPER(LTRIM(RTRIM(m.CODIGO))) = UPPER(LTRIM(RTRIM('${moduleCode}')))
      `);
      if (Number(grants.recordset[0]?.permisos ?? 0) !== 0) throw new Error('Grant previo detectado; apply cancelado');
      request.input('nombre', sql.NVarChar(200), moduleName);
      const inserted = await request.query(`
        INSERT INTO dbo.MODULO (CODIGO, NOMBRE, ACTIVO, FCNR)
        OUTPUT inserted.IDMODULO, inserted.CODIGO, inserted.NOMBRE, inserted.ACTIVO
        VALUES ('${moduleCode}', @nombre, 1, SYSUTCDATETIME())
      `);
      await transaction.commit();
      await saveEvidence('apply', {
        identity,
        utc: new Date().toISOString(),
        created: true,
        module: inserted.recordset[0],
        grantsAdded: 0,
        membershipsChanged: 0,
        branchAssignmentsChanged: 0,
      });
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
    return;
  }

  if (mode === 'verify') {
    const request = pool.request();
    const identity = await assertIdentity(request);
    const rows = await readModule(request);
    const grants = await pool.request()
      .input('codigo', sql.NVarChar(100), moduleCode)
      .query(`SELECT COUNT_BIG(*) AS permisos FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO WHERE UPPER(LTRIM(RTRIM(m.CODIGO)))=UPPER(LTRIM(RTRIM(@codigo)))`);
    if (rows.length !== 1 || rows[0].NOMBRE !== moduleName || rows[0].ACTIVO !== true || Number(grants.recordset[0]?.permisos ?? 0) !== 0) {
      throw new Error('Verify no coincide con la fila de catálogo esperada');
    }
    await saveEvidence('verify', { identity, utc: new Date().toISOString(), module: rows[0], grants: Number(grants.recordset[0].permisos), dml: false });
    return;
  }

  const apply = JSON.parse(fs.readFileSync(evidencePath('apply'), 'utf8'));
  if (apply?.created !== true || apply?.identity?.db !== 'IOEDESARROLLO' || apply?.identity?.servidor !== 'dd7842d7ba7e') {
    throw new Error('Evidencia apply no autoriza rollback');
  }
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const request = new sql.Request(transaction);
    const identity = await assertIdentity(request);
    request.input('id', sql.Int, apply.module.IDMODULO);
    request.input('codigo', sql.NVarChar(100), moduleCode);
    request.input('nombre', sql.NVarChar(200), moduleName);
    const deleted = await request.query(`
      DELETE FROM dbo.MODULO
      OUTPUT deleted.IDMODULO, deleted.CODIGO
      WHERE IDMODULO = @id AND CODIGO = @codigo AND NOMBRE = @nombre AND ACTIVO = 1
        AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO = @id)
    `);
    if (deleted.recordset.length !== 1) throw new Error('Rollback bloqueado: fila cambió o ya tiene grants');
    await transaction.commit();
    await saveEvidence('rollback', { identity, utc: new Date().toISOString(), deleted: deleted.recordset[0], grantsRemoved: 0 });
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}).finally(() => pool.close());
