const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const dotenv = require('dotenv');
const sql = require('mssql');

const root = path.resolve(__dirname, '..', '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const target = {
  host: '172.16.100.40',
  port: 1434,
  serverName: 'dd7842d7ba7e',
  database: 'IOEDESARROLLO',
};
const action = process.argv[2];

if (!['--apply', '--rollback'].includes(action)) {
  console.error('Uso: node run-dev-migration.cjs --apply|--rollback');
  process.exit(2);
}
if (
  env.DB_HOST?.trim() !== target.host ||
  Number(env.DB_PORT) !== target.port ||
  env.DB_NAME !== target.database ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  console.error(JSON.stringify({ ok: false, reason: 'DB target mismatch' }));
  process.exit(2);
}

const utcStamp = new Date()
  .toISOString()
  .replace(/[-:]/g, '')
  .replace(/\.\d{3}/, '');
const evidenceDir = path.join(
  root,
  'outputs',
  'session_timeout_dev_20261130',
);
const backupPath =
  '/var/opt/mssql/data/IOEDESARROLLO_pre_session_timeout_' +
  utcStamp +
  '_' +
  randomUUID().slice(0, 8) +
  '.bak';
const migrationPath = path.join(
  __dirname,
  action === '--apply' ? '01_apply.sql' : '02_rollback.sql',
);
const pool = new sql.ConnectionPool({
  server: target.host,
  port: target.port,
  database: target.database,
  user: env.DB_USER,
  password: env.DB_PASS,
  connectionTimeout: 10000,
  requestTimeout: 30 * 60 * 1000,
  options: { encrypt: false, trustServerCertificate: true },
});

async function main() {
  await pool.connect();
  const identityQuery = [
    "SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name,",
    "  d.state_desc, d.is_read_only,",
    "  CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(30)) AS version",
    "FROM sys.databases d WHERE d.name = DB_NAME();",
  ].join('\n');
  const identity = (await pool.request().query(identityQuery)).recordset[0];
  if (
    identity.server_name !== target.serverName ||
    identity.database_name !== target.database ||
    identity.state_desc !== 'ONLINE' ||
    identity.is_read_only
  ) {
    throw new Error('Connected database did not pass the exact development guard.');
  }

  const capacityQuery = [
    'SELECT TOP (1)',
    '  v.available_bytes / 1024 / 1024 AS available_mb,',
    '  b.compressed_backup_size / 1024 / 1024 AS prior_compressed_mb',
    'FROM sys.database_files f',
    'CROSS APPLY sys.dm_os_volume_stats(DB_ID(), f.file_id) v',
    'OUTER APPLY (',
    "  SELECT TOP (1) bs.compressed_backup_size FROM msdb.dbo.backupset bs",
    "  WHERE bs.database_name = DB_NAME() AND bs.type = 'D'",
    '  ORDER BY bs.backup_finish_date DESC',
    ") b WHERE f.type_desc = 'ROWS';",
  ].join('\n');
  const capacity = (await pool.request().query(capacityQuery)).recordset[0];
  if (
    capacity?.available_mb == null ||
    capacity?.prior_compressed_mb == null ||
    Number(capacity.available_mb) <
      Number(capacity.prior_compressed_mb) + 512
  ) {
    throw new Error('Insufficient verified free space for fresh compressed backup.');
  }

  const preflightQuery = [
    'SELECT',
    '  (SELECT COUNT_BIG(*) FROM dbo.USUARIO_TOKEN) AS token_rows,',
    '  (SELECT COUNT_BIG(*) FROM dbo.USUARIO_TOKEN',
    '    WHERE REVOKED_AT IS NULL AND EXPIRES_AT > SYSUTCDATETIME())',
    '    AS active_unexpired_refresh_rows,',
    "  CASE WHEN OBJECT_ID(N'dbo.USUARIO_SESION', N'U') IS NULL THEN 0 ELSE 1 END",
    '    AS session_table_exists,',
    "  CASE WHEN OBJECT_ID(N'dbo.USUARIO_SESION_TIMEOUT_CONFIG', N'U') IS NULL",
    '    THEN 0 ELSE 1 END AS config_table_exists,',
    "  CASE WHEN COL_LENGTH(N'dbo.USUARIO_TOKEN', N'IDSESION') IS NULL",
    '    THEN 0 ELSE 1 END AS token_session_column_exists;',
  ].join('\n');
  const preflight = (await pool.request().query(preflightQuery)).recordset[0];
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(
    path.join(evidenceDir, 'preflight.json'),
    JSON.stringify(
      { capturedAtUtc: new Date().toISOString(), target, identity, capacity, preflight },
      null,
      2,
    ),
  );

  if (
    action === '--apply' &&
    (preflight.session_table_exists ||
      preflight.config_table_exists ||
      preflight.token_session_column_exists)
  ) {
    throw new Error(
      'Session-timeout objects already exist; inspect schema before applying.',
    );
  }

  const backupRequest = pool.request();
  backupRequest.input('backupPath', sql.NVarChar(4000), backupPath);
  await backupRequest.query([
    'BACKUP DATABASE [IOEDESARROLLO] TO DISK = @backupPath',
    'WITH COPY_ONLY, CHECKSUM, COMPRESSION, STATS = 10;',
  ].join('\n'));
  const verifyRequest = pool.request();
  verifyRequest.input('backupPath', sql.NVarChar(4000), backupPath);
  await verifyRequest.query(
    'RESTORE VERIFYONLY FROM DISK = @backupPath WITH CHECKSUM;',
  );

  const script = fs.readFileSync(migrationPath, 'utf8');
  await pool.request().batch(script);

  const postflightQuery =
    action === '--apply'
      ? [
          'SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name,',
          '  (SELECT COUNT_BIG(*) FROM dbo.USUARIO_SESION) AS session_rows,',
          '  (SELECT COUNT_BIG(*) FROM dbo.USUARIO_TOKEN WHERE IDSESION IS NOT NULL)',
          '    AS linked_token_rows,',
          '  (SELECT COUNT(*) FROM dbo.USUARIO_SESION_TIMEOUT_CONFIG',
          '    WHERE NIVEL_ALCANCE = 0) AS global_config_rows,',
          '  (SELECT HABILITADO FROM dbo.USUARIO_SESION_TIMEOUT_CONFIG',
          '    WHERE NIVEL_ALCANCE = 0) AS enabled,',
          '  (SELECT DURACION_MINUTOS FROM dbo.USUARIO_SESION_TIMEOUT_CONFIG',
          '    WHERE NIVEL_ALCANCE = 0) AS duration_minutes;',
        ].join('\n')
      : [
          'SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name,',
          "  CASE WHEN OBJECT_ID(N'dbo.USUARIO_SESION', N'U') IS NULL THEN 0 ELSE 1 END",
          '    AS session_table_exists,',
          "  CASE WHEN OBJECT_ID(N'dbo.USUARIO_SESION_TIMEOUT_CONFIG', N'U') IS NULL THEN 0 ELSE 1 END",
          '    AS config_table_exists,',
          "  CASE WHEN COL_LENGTH(N'dbo.USUARIO_TOKEN', N'IDSESION') IS NULL THEN 0 ELSE 1 END",
          '    AS token_session_column_exists,',
          '  (SELECT COUNT_BIG(*) FROM dbo.USUARIO_TOKEN) AS token_rows;',
        ].join('\n');
  const postflight = (await pool.request().query(postflightQuery)).recordset[0];
  if (action === '--apply') {
    if (
      Number(postflight.session_rows) !== 0 ||
      Number(postflight.linked_token_rows) !== 0 ||
      postflight.global_config_rows !== 1 ||
      !postflight.enabled ||
      Number(postflight.duration_minutes) !== 15
    ) {
      throw new Error('Development migration postflight did not match expected state.');
    }
  } else if (
    postflight.session_table_exists ||
    postflight.config_table_exists ||
    postflight.token_session_column_exists ||
    String(postflight.token_rows) !== String(preflight.token_rows)
  ) {
    throw new Error('Development rollback postflight did not match expected state.');
  }
  const result = {
    completedAtUtc: new Date().toISOString(),
    action,
    target,
    backupPath,
    backupVerified: true,
    preflight,
    postflight,
  };
  fs.writeFileSync(
    path.join(
      evidenceDir,
      action === '--apply' ? 'postflight.json' : 'rollback.json',
    ),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));
}

main()
  .catch((error) => {
    console.error(
      JSON.stringify({
        ok: false,
        action,
        target,
        backupPath,
        errorCode: error.code || error.name,
        errorMessage: error.message,
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.close().catch(() => {});
  });
