const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sql = require('mssql');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO' ||
  !env.DB_USER ||
  !env.DB_PASS
) {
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

async function main() {
  await pool.connect();
  const identity = (
    await pool.request().query(`
      SELECT DB_NAME() AS databaseName, @@SERVERNAME AS serverName,
        CONVERT(varchar(30), DATABASEPROPERTYEX(DB_NAME(), 'Status')) AS databaseStatus;
    `)
  ).recordset[0];
  if (
    identity.databaseName !== 'IOEDESARROLLO' ||
    identity.serverName !== 'dd7842d7ba7e' ||
    identity.databaseStatus !== 'ONLINE'
  ) {
    throw new Error('Identidad o estado DEV no coincide');
  }

  const preimage = (
    await pool.request().query(`
      SELECT f.CODIGO AS frontCode, p.IDGRUPMOD_FRONT AS groupId,
        p.IDMODULO AS backendId, p.CAN_READ AS canRead,
        p.CAN_CREATE AS canCreate, p.CAN_UPDATE AS canUpdate,
        p.CAN_DELETE AS canDelete, p.ACTIVO AS active
      FROM dbo.GRUPMOD_FRONT_PERM p
      JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT = p.IDMOD_FRONT
      JOIN dbo.MODULO b ON b.IDMODULO = p.IDMODULO
      WHERE p.IDGRUPMOD_FRONT IN (7003, 9004, 9005)
        AND LOWER(LTRIM(RTRIM(b.CODIGO))) = 'traspasos-almacenes'
        AND UPPER(LTRIM(RTRIM(f.CODIGO))) IN (
          'DAT_JAO_INSUMO', 'DAT_JAO_INSUMO_MAQUILADO', 'DAT_JAO_INSUMO_BISELADO'
        )
      ORDER BY f.CODIGO;
    `)
  ).recordset;
  const preimageHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(preimage))
    .digest('hex');
  const scriptPath = path.join(root, 'sql', '2026-12-23_insumos_crud_permisos_dev.sql');
  const script = fs.readFileSync(scriptPath, 'utf8');
  const applied = await pool.request().query(script);
  const postimage = applied.recordsets?.at(-1) ?? applied.recordset ?? [];
  const expected = [
    { frontCode: 'DAT_JAO_INSUMO', groupId: 7003, canRead: true, canCreate: false },
    { frontCode: 'DAT_JAO_INSUMO_BISELADO', groupId: 9005, canRead: true, canCreate: true },
    { frontCode: 'DAT_JAO_INSUMO_MAQUILADO', groupId: 9004, canRead: true, canCreate: true },
  ];
  if (postimage.length !== 3) throw new Error('Postflight no devolvió tres filas');
  for (const row of expected) {
    const found = postimage.find(
      (item) => item.frontCode === row.frontCode && Number(item.groupId) === row.groupId,
    );
    if (
      !found ||
      found.canRead !== row.canRead ||
      found.canCreate !== row.canCreate ||
      found.canUpdate !== false ||
      found.canDelete !== false ||
      found.active !== true ||
      String(found.backendCode).trim().toLowerCase() !== 'traspasos-almacenes'
    ) {
      throw new Error(`Postflight inválido para ${row.frontCode}`);
    }
  }

  const evidence = {
    utc: new Date().toISOString(),
    target: {
      host: '172.16.100.40',
      port: 1434,
      databaseName: identity.databaseName,
      serverName: identity.serverName,
      databaseStatus: identity.databaseStatus,
    },
    operation: 'INSERT transaccional de tres filas GRUPMOD_FRONT_PERM; sin cambios a grupos, UMS ni tablas funcionales.',
    preimage,
    preimageSha256: preimageHash,
    postimage,
    scriptSha256: crypto.createHash('sha256').update(script).digest('hex'),
    rollbackFile: 'sql/2026-12-23_insumos_crud_permisos_dev_rollback.sql',
  };
  const outputDir = path.join(root, 'outputs', 'insumos_crud_permissions_dev');
  fs.mkdirSync(outputDir, { recursive: true });
  const output = path.join(outputDir, `apply_${Date.now()}.json`);
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(JSON.stringify({ output, target: evidence.target, postimage }) + '\n');
}

main()
  .catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
