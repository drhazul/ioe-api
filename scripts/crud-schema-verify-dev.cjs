const fs = require('node:fs'),
  path = require('node:path'),
  sql = require('mssql');
const root = path.resolve(__dirname, '..'),
  env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO'
)
  throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  requestTimeout: 30000,
});
async function main() {
  await pool.connect();
  const identity = (
    await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')
  ).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e')
    throw Error('Identidad DEV incorrecta');
  const [columns, keys, foreign, triggers] = (
    await pool.request().query(`
DECLARE @id int=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM','U');
SELECT c.name,TYPE_NAME(c.user_type_id) tipo,c.scale,c.is_nullable,dc.definition valor
FROM sys.columns c LEFT JOIN sys.default_constraints dc ON dc.object_id=c.default_object_id
WHERE c.object_id=@id ORDER BY c.column_id;
SELECT i.name,i.is_primary_key,i.is_disabled,i.has_filter,ic.key_ordinal,ic.is_included_column,c.name columna
FROM sys.indexes i JOIN sys.index_columns ic ON i.object_id=ic.object_id AND i.index_id=ic.index_id
JOIN sys.columns c ON c.object_id=i.object_id AND ic.column_id=c.column_id
WHERE i.object_id=@id ORDER BY i.name,ic.key_ordinal,ic.index_column_id;
SELECT f.name,f.is_disabled,f.is_not_trusted,OBJECT_SCHEMA_NAME(f.referenced_object_id) esquema,
OBJECT_NAME(f.referenced_object_id) destino,COL_NAME(@id,k.parent_column_id) columna,
COL_NAME(f.referenced_object_id,k.referenced_column_id) referencia
FROM sys.foreign_keys f JOIN sys.foreign_key_columns k ON k.constraint_object_id=f.object_id
WHERE f.parent_object_id=@id ORDER BY f.name,k.constraint_column_id;
SELECT name,is_disabled FROM sys.triggers WHERE parent_id=@id;`)
  ).recordsets;
  const file = path.join(
    root,
    'outputs',
    'crud_schema_dev_' + Date.now() + '.json',
  );
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        identity,
        utc: new Date().toISOString(),
        columns,
        keys,
        foreign,
        triggers,
      },
      null,
      2,
    ),
    { flag: 'wx' },
  );
  const assert = require('node:assert/strict');
  const ids = ['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO'];
  const flags = [
    'CAN_READ',
    'CAN_CREATE',
    'CAN_UPDATE',
    'CAN_DELETE',
    'ACTIVO',
  ];
  assert.deepEqual(
    columns.map((c) => [c.name, c.tipo, c.is_nullable]),
    [
      ...ids.map((n) => [n, 'int', false]),
      ...flags.map((n) => [n, 'bit', false]),
      ['FCNR', 'datetime2', false],
    ],
  );
  assert.equal(columns.at(-1).scale, 0);
  assert.deepEqual(
    keys
      .filter((k) => k.is_primary_key && !k.is_disabled)
      .map((k) => k.columna),
    ids,
  );
  const ix = keys.filter(
    (k) =>
      k.name === 'IX_GMFP_GROUP_BACKEND' && !k.is_disabled && !k.has_filter,
  );
  assert.deepEqual(
    ix.filter((k) => k.key_ordinal).map((k) => k.columna),
    [ids[0], ids[2]],
  );
  assert.deepEqual(
    ix
      .filter((k) => k.is_included_column)
      .map((k) => k.columna)
      .sort(),
    [ids[1], ...flags].sort(),
  );
  assert.equal(foreign.length, 3);
  for (const col of ids)
    assert.ok(
      foreign.some(
        (f) =>
          f.columna === col &&
          f.referencia === col &&
          f.esquema === 'dbo' &&
          f.destino === (col === ids[2] ? 'MODULO' : 'GRUPMOD_FRONT_MOD') &&
          !f.is_disabled &&
          !f.is_not_trusted,
      ),
    );
  assert.equal(new Set(foreign.map((f) => f.name)).size, 2);
  assert.ok(triggers.every((t) => t.is_disabled));
  console.log(file);
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
