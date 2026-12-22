/* Read-only recovery inspection. Does not authorize or perform mutations. */
const fs = require('node:fs');
const path = require('node:path');
const { reconcilePreparedEvidence } = require('./fiscal_catalog_recovery.cjs');

const ROOT = path.join(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'outputs', 'fiscal_catalog_dev');
const IDENTITY_QUERY = 'SELECT DB_NAME() db, @@SERVERNAME serverName';

// Row and both reference counts stay in one read-only snapshot query.
const SNAPSHOT_QUERY = `
  SELECT
    f.IDMOD_FRONT id,
    f.CODIGO code,
    f.NOMBRE name,
    f.ACTIVO active,
    f.DEPTO depto,
    CONVERT(varchar(33), f.FCNR, 126) stamp,
    (SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_MOD m WHERE m.IDMOD_FRONT = f.IDMOD_FRONT) links,
    (SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_PERM p WHERE p.IDMOD_FRONT = f.IDMOD_FRONT) grants
  FROM dbo.MOD_FRONT f
  WHERE UPPER(LTRIM(RTRIM(f.CODIGO))) = N'ADMIN_CATALOGOS_FISCALES'
`;

async function main() {
  // Keep environment and driver access inside CLI execution, never module import.
  const dotenv = require('dotenv');
  const sql = require('mssql');
  const env = dotenv.parse(fs.readFileSync(path.join(ROOT, '.env')));
  if (
    env.DB_HOST?.trim() !== '172.16.100.40' ||
    Number(env.DB_PORT) !== 1434 ||
    env.DB_NAME?.trim() !== 'IOEDESARROLLO'
  ) {
    throw Error('Destino DEV incorrecto');
  }

  const evidence = JSON.parse(
    fs.readFileSync(path.join(OUTPUT_DIR, 'prepared.json'), 'utf8'),
  );
  const pool = new sql.ConnectionPool({
    server: '172.16.100.40',
    port: 1434,
    database: 'IOEDESARROLLO',
    user: env.DB_USER,
    password: env.DB_PASS,
    options: { encrypt: false, trustServerCertificate: true },
  });

  try {
    await pool.connect();
    const identity = (await pool.request().query(IDENTITY_QUERY)).recordset[0];
    if (identity?.db !== 'IOEDESARROLLO' || identity?.serverName !== 'dd7842d7ba7e') {
      throw Error('Identidad DEV incorrecta');
    }

    const snapshot = (await pool.request().query(SNAPSHOT_QUERY)).recordset;
    const diagnostics = reconcilePreparedEvidence(evidence, identity, snapshot);
    const rows = snapshot.map(({ links, grants, ...row }) => row);
    const result = {
      identity,
      at: new Date().toISOString(),
      ...diagnostics,
      rows,
    };
    const output = path.join(
      OUTPUT_DIR,
      `reconcile-${Date.now()}-${process.pid}.json`,
    );
    fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ state: result.state, references: result.references, output }));
    return result;
  } finally {
    await pool.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { IDENTITY_QUERY, SNAPSHOT_QUERY, main };
