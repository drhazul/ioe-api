const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED = Object.freeze({
  host: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  server: 'dd7842d7ba7e',
});

function assertLocalContract() {
  const file = fs.readFileSync(__filename, 'utf8');
  const forbidden = /\b(?:INSERT\s+INTO|UPDATE\s+dbo\.|DELETE\s+FROM\s+dbo\.|MERGE\s+INTO|TRUNCATE\s+TABLE)\b/i;
  if (forbidden.test(file)) throw new Error('Harness contiene una sentencia DML de negocio');
  for (const token of ['--run', 'IOEDESARROLLO', 'dd7842d7ba7e', 'sp_ps_folio_mutex_acquire']) {
    if (!file.includes(token)) throw new Error(`Falta guardia local requerida: ${token}`);
  }
}

function configFromEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) throw new Error('No existe .env local');
  const env = dotenv.parse(fs.readFileSync(envPath));
  if (
    env.DB_HOST?.trim() !== EXPECTED.host ||
    Number(env.DB_PORT) !== EXPECTED.port ||
    env.DB_NAME?.trim() !== EXPECTED.database ||
    !env.DB_USER ||
    !env.DB_PASS
  ) {
    throw new Error('Configuración no coincide con IOEDESARROLLO autorizado; no se abrió conexión');
  }
  return {
    server: EXPECTED.host,
    port: EXPECTED.port,
    database: EXPECTED.database,
    user: env.DB_USER,
    password: env.DB_PASS,
    options: { encrypt: false, trustServerCertificate: true },
    connectionTimeout: 10000,
    requestTimeout: 15000,
    pool: { min: 0, max: 2, idleTimeoutMillis: 10000 },
  };
}

function normalize(value) {
  return String(value ?? '').trim().toUpperCase();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function supportsCreateOrAlter(productVersion) {
  const [major = 0, , build = 0] = String(productVersion ?? '')
    .split('.')
    .map((part) => Number.parseInt(part, 10));
  return major > 13 || (major === 13 && build >= 4001);
}

async function acquireMutex(transaction, idfol) {
  const request = new sql.Request(transaction);
  request.input('IDFOL_INPUT', sql.NVarChar(255), idfol);
  request.input('ALLOW_CREATE', sql.Bit, false);
  request.output('IDFOL_CURRENT', sql.NVarChar(255));
  request.output('IDFOL_INITIAL', sql.NVarChar(255));
  request.output('EXISTE', sql.Bit);
  request.input('IDFOLINICIAL_NUEVO', sql.NVarChar(255), null);
  const result = await request.execute('dbo.sp_ps_folio_mutex_acquire');
  return result.output;
}

async function rollbackQuietly(transaction, isOpen) {
  if (!isOpen) return;
  try {
    await transaction.rollback();
  } catch {
    // Best-effort cleanup only; never mask the test failure with rollback noise.
  }
}

async function run() {
  if (!process.argv.includes('--run')) {
    process.stdout.write('Sin conexión. Para ejecutar el ensayo de locks en DEV: node scripts/test-ps-folio-mutex-dev.cjs --run\n');
    return;
  }

  assertLocalContract();
  const pool = new sql.ConnectionPool(configFromEnv());
  let txA;
  let txB;
  let txAOpen = false;
  let txBOpen = false;
  try {
    await pool.connect();
    const identityResult = await pool.request().query(`
      SELECT DB_NAME() AS DB_NAME,
             @@SERVERNAME AS SERVER_NAME,
             CONVERT(VARCHAR(32), SERVERPROPERTY('ProductVersion')) AS PRODUCT_VERSION,
             compatibility_level
      FROM sys.databases
      WHERE name = DB_NAME();
    `);
    const identity = identityResult.recordset?.[0];
    if (
      identity?.DB_NAME !== EXPECTED.database ||
      identity?.SERVER_NAME !== EXPECTED.server
    ) {
      throw new Error('La identidad efectiva no coincide con DEV autorizado; se cancela');
    }
    if (!supportsCreateOrAlter(identity.PRODUCT_VERSION)) {
      throw new Error('SQL Server requiere 2016 SP1 o posterior para CREATE OR ALTER');
    }

    const installed = await pool.request().query(`
      SELECT
        CONVERT(BIT, CASE WHEN OBJECT_ID(N'dbo.sp_ps_folio_mutex_acquire', N'P') IS NOT NULL THEN 1 ELSE 0 END) AS HAS_SCALAR,
        CONVERT(BIT, CASE WHEN OBJECT_ID(N'dbo.sp_ps_folio_mutex_acquire_set', N'P') IS NOT NULL THEN 1 ELSE 0 END) AS HAS_SET,
        CONVERT(BIT, CASE WHEN TYPE_ID(N'dbo.PS_FOLIO_MUTEX_INPUT') IS NOT NULL THEN 1 ELSE 0 END) AS HAS_TVP;
    `);
    const helper = installed.recordset?.[0];
    if (!helper?.HAS_SCALAR || !helper?.HAS_SET || !helper?.HAS_TVP) {
      throw new Error('Helper SQL no está desplegado completo en DEV; no se inicia ensayo');
    }

    // Prefer a distinct current/initial alias so both input paths are exercised.
    const selected = await pool.request().query(`
      SELECT TOP (1)
        CONVERT(NVARCHAR(255), IDFOL) AS IDFOL,
        CONVERT(NVARCHAR(255), IDFOLINICIAL) AS IDFOLINICIAL,
        CONVERT(BIT, CASE
          WHEN UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))) COLLATE Latin1_General_100_BIN2
             <> UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOLINICIAL)))) COLLATE Latin1_General_100_BIN2
          THEN 1 ELSE 0 END) AS HAS_DISTINCT_ALIAS
      FROM dbo.PV_CTR_FOL_ASVR
      WHERE NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL))), N'') IS NOT NULL
        AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOLINICIAL))), N'') IS NOT NULL
      ORDER BY CASE
        WHEN UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))) COLLATE Latin1_General_100_BIN2
           <> UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOLINICIAL)))) COLLATE Latin1_General_100_BIN2
        THEN 0 ELSE 1 END,
        FCNM DESC;
    `);
    const row = selected.recordset?.[0];
    if (!row?.IDFOL || !row?.IDFOLINICIAL) throw new Error('No hay folio apto para ensayo de mutex');

    txA = new sql.Transaction(pool);
    txB = new sql.Transaction(pool);
    await txA.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    txAOpen = true;
    const first = await acquireMutex(txA, row.IDFOL);
    if (!first?.EXISTE || normalize(first.IDFOL_CURRENT) !== normalize(row.IDFOL)) {
      throw new Error('Primer lock no resolvió el folio PS seleccionado');
    }

    await txB.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    txBOpen = true;
    const aliasInput = row.HAS_DISTINCT_ALIAS ? row.IDFOLINICIAL : row.IDFOL;
    let secondSettled = false;
    let secondResult;
    let secondError;
    const secondPromise = acquireMutex(txB, aliasInput).then(
      (value) => { secondSettled = true; secondResult = value; },
      (error) => { secondSettled = true; secondError = error; },
    );

    await delay(750);
    if (secondSettled) {
      await Promise.all([rollbackQuietly(txB, txBOpen), rollbackQuietly(txA, txAOpen)]);
      txAOpen = false;
      txBOpen = false;
      throw secondError || new Error('Segundo lock no esperó a la transacción que retenía el folio');
    }

    await txA.rollback();
    txAOpen = false;
    await secondPromise;
    if (secondError) throw secondError;
    if (!secondResult?.EXISTE || normalize(secondResult.IDFOL_CURRENT) !== normalize(first.IDFOL_CURRENT)) {
      throw new Error('Alias inicial no resolvió al mismo folio tras liberar el primer lock');
    }
    await txB.rollback();
    txBOpen = false;

    process.stdout.write(JSON.stringify({
      result: 'PASS',
      identity: { database: identity.DB_NAME, server: identity.SERVER_NAME, port: EXPECTED.port },
      helper: { scalar: true, set: true, tvp: true },
      lockWaited: true,
      usedDistinctAlias: Boolean(row.HAS_DISTINCT_ALIAS),
      resolvedSameFolio: true,
      transactionsRolledBack: true,
      businessDataWritten: false,
      note: 'Solo SELECT, helper de aplicación de lock y BEGIN/ROLLBACK; no ejecuta DML de negocio.',
    }) + '\n');
  } finally {
    await rollbackQuietly(txB, txBOpen);
    await rollbackQuietly(txA, txAOpen);
    await pool.close();
  }
}

run().catch((error) => {
  process.stderr.write(`${error?.message || 'Ensayo DEV fallido'}\n`);
  process.exitCode = 1;
});
