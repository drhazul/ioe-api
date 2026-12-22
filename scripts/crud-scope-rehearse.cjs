// Only local temp tables receive DML. Verify both the removed and retained sets.
const assert = require('node:assert/strict');
const sql = require('mssql');
const tables = [
  [
    'scopes',
    'USR_MOD_SUC',
    ['MODULO', 'USUARIO', 'SUC'],
    ['ACTIVO', 'FCNR'],
    286,
  ],
  [
    'grants',
    'GRUPMOD_FRONT_PERM',
    ['IDGRUPMOD_FRONT', 'IDMOD_FRONT', 'IDMODULO'],
    ['CAN_READ', 'CAN_CREATE', 'CAN_UPDATE', 'CAN_DELETE', 'ACTIVO', 'FCNR'],
    20,
  ],
  ['links', 'GRUPMOD_FRONT_MOD', ['IDGRUPMOD_FRONT', 'IDMOD_FRONT'], [], 1],
];

function compare(name, keys, owned, original, remaining, replayed) {
  const key = (r) => JSON.stringify(keys.map((k) => r[k]));
  const index = (rows) => new Map(rows.map((r) => [key(r), r]));
  const removed = index(owned),
    prior = index(original),
    kept = index(remaining);
  assert.equal(removed.size, owned.length);
  assert.equal(prior.size, original.length);
  assert.equal(kept.size, remaining.length);
  assert.equal(prior.size - kept.size, removed.size);
  const same = (a, b) =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => a[k] === b[k]);
  for (const [id, row] of prior) {
    const target = removed.get(id) ?? kept.get(id);
    if (!target || !same(row, target) || removed.has(id) === kept.has(id))
      throw Error('Diferencia de preimagen o fila ajena en ' + name);
  }
  const final = index(replayed);
  if (
    final.size !== prior.size ||
    final.size !== replayed.length ||
    [...prior].some(([id, row]) => !final.has(id) || !same(row, final.get(id)))
  )
    throw Error('Reaplicación incompleta en ' + name);
  return { reverted: removed.size, preserved: kept.size, restored: final.size };
}

module.exports = async function rehearse(pool, owned) {
  const { recordset: schema } = await pool.request().query(`
    IF DB_NAME()<>'IOEDESARROLLO' OR @@SERVERNAME<>'dd7842d7ba7e' THROW 51000,'Destino incorrecto',1;
    SELECT t.name AS tabla, c.name AS columna
    FROM sys.tables t JOIN sys.columns c ON c.object_id=t.object_id
    WHERE t.schema_id=SCHEMA_ID('dbo')
      AND t.name IN ('USR_MOD_SUC','GRUPMOD_FRONT_PERM','GRUPMOD_FRONT_MOD');
  `);
  for (const [, table, keys, extra] of tables) {
    assert.deepEqual(
      schema.filter(r => r.tabla === table).map(r => r.columna).sort(),
      [...keys, ...extra].sort(),
      'Columnas sin conciliar en ' + table,
    );
  }
  const req = pool.request();
  const copy = [],
    undo = [],
    redo = [];
  for (const [name, table, keys, extra, count] of tables) {
    assert.equal(owned[name].length, count);
    const columns = [...keys, ...extra]
      .map((k) => (k === 'FCNR' ? 'CONVERT(varchar(33),FCNR,126) AS FCNR' : k))
      .join(',');
    const types = [...keys, ...extra]
      .map(
        (k) =>
          k +
          ' ' +
          (k.startsWith('ID')
            ? 'int'
            : k.startsWith('CAN_') || k === 'ACTIVO'
              ? 'bit'
              : 'nvarchar(256)'),
      )
      .join(',');
    const match = keys.map((k) => 'a.' + k + '=b.' + k).join(' AND ');
    req.input(name, sql.NVarChar(sql.MAX), JSON.stringify(owned[name]));
    copy.push(`SELECT ${columns} INTO #original_${name} FROM dbo.${table};
      SELECT * INTO #work_${name} FROM #original_${name};
      CREATE UNIQUE INDEX UX_work_${name} ON #work_${name} (${keys.join(',')});
      SELECT * FROM #original_${name};`);
    undo.push(`DELETE a FROM #work_${name} a INNER JOIN OPENJSON(@${name}) WITH (${types}) b ON ${match};
      SELECT * FROM #work_${name};`);
    redo.unshift(
      `INSERT INTO #work_${name} SELECT * FROM OPENJSON(@${name}) WITH (${types});`,
    );
  }
  const verifyLinks = `IF EXISTS (
    SELECT 1 FROM #work_grants p
    LEFT JOIN #work_links gm ON gm.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT=p.IDMOD_FRONT
    LEFT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
    WHERE gm.IDMOD_FRONT IS NULL OR m.IDMODULO IS NULL
  ) THROW 51001,'Permiso sin vínculo Front o sin módulo Backend',1;`;
  const query = [
    "IF DB_NAME()<>'IOEDESARROLLO' OR @@SERVERNAME<>'dd7842d7ba7e' THROW 51000,'Destino incorrecto',1;",
    'SET NOCOUNT ON;',
    ...copy,
    verifyLinks,
    ...undo,
    verifyLinks,
    ...redo,
    verifyLinks,
    ...tables.map(([name]) => 'SELECT * FROM #work_' + name + ';'),
  ].join('\n');
  const { recordsets: sets } = await req.query(query);
  assert.equal(sets.length, 9);
  return Object.fromEntries(
    tables.map(([name, , keys], i) => [
      name,
      compare(name, keys, owned[name], sets[i], sets[i + 3], sets[i + 6]),
    ]),
  );
};
module.exports.compare = compare;
