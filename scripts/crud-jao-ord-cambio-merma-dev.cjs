const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const assert = require('node:assert/strict');
const mode = process.argv[2];
const groupIds = [3, 7003, 9003, 9004, 9005, 10006];
const backends = ['datart', 'ordenes-trabajo'];
const beforeFlags = [true, false, false, false];
const fullFlags = [true, true, true, true];

if (!['verify', 'apply', 'rollback', 'rehearse-rollback'].includes(mode)) {
  throw new Error('Modo requerido: verify | apply | rollback | rehearse-rollback');
}
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO' ||
  !env.DB_USER ||
  !env.DB_PASS
) {
  throw new Error('Configuración no coincide con DEV autorizado');
}

const expectedRoles = {
  3: { ADMIN: 4, INVJEF: 3 },
  7003: { JEF_TALLER: 5 },
  9003: { ANALISTA_ORD: 4, CONDECAL: 1 },
  9004: { ENC_MAQUILA: 2 },
  9005: { ENC_BISEL: 4 },
  10006: { JEF_TALLER: 1 },
};
async function verifyAudience(request) {
  const { recordset } = await request.query(`
    WITH assignments AS (
      SELECT u.IDUSUARIO,u.IDROL,d.IDGRUPMOD_FRONT gid FROM dbo.USUARIO u
      JOIN dbo.USR_GRUPMOD_FRONT d ON d.IDUSUARIO=u.IDUSUARIO AND d.ACTIVO=1
      WHERE UPPER(LTRIM(RTRIM(u.ESTATUS)))='ACTIVO'
      UNION
      SELECT u.IDUSUARIO,u.IDROL,r.IDGRUPMOD_FRONT FROM dbo.USUARIO u
      JOIN dbo.ROL_GRUPMOD_FRONT r ON r.IDROL=u.IDROL AND r.ACTIVO=1
      WHERE UPPER(LTRIM(RTRIM(u.ESTATUS)))='ACTIVO' AND NOT EXISTS
        (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT d WHERE d.IDUSUARIO=u.IDUSUARIO AND d.ACTIVO=1)
    )
    SELECT a.gid, UPPER(LTRIM(RTRIM(r.CODIGO))) roleCode, COUNT(*) n
    FROM assignments a LEFT JOIN dbo.ROL r ON r.IDROL=a.IDROL
    WHERE a.gid IN (${groupIds.join(',')})
    GROUP BY a.gid, UPPER(LTRIM(RTRIM(r.CODIGO)))`);
  const counts = {};
  for (const row of recordset) (counts[row.gid] ??= {})[row.roleCode] = row.n;
  assert.deepEqual(counts, expectedRoles, 'Audiencia efectiva distinta');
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

async function selectRows(request) {
  return (
    await request.query(`
      SELECT p.IDGRUPMOD_FRONT,m.CODIGO AS backend,
        p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO
      FROM dbo.GRUPMOD_FRONT_PERM p
      JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT
      JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
      JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT
      JOIN dbo.GRUPMOD_FRONT_MOD gm
        ON gm.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT=p.IDMOD_FRONT
      WHERE f.CODIGO='DAT_JAO_ORD' AND g.ACTIVO=1 AND f.ACTIVO=1 AND m.ACTIVO=1
        AND p.IDGRUPMOD_FRONT IN (${groupIds.join(',')})
        AND m.CODIGO IN ('datart','ordenes-trabajo')
      ORDER BY p.IDGRUPMOD_FRONT,m.CODIGO
    `)
  ).recordset;
}

function assertRows(rows, expected, label) {
  assert.deepEqual(rows.map(r => [r.IDGRUPMOD_FRONT, r.backend]),
    groupIds.flatMap(id => backends.map(backend => [id, backend])));
  if (rows.length !== groupIds.length * backends.length) {
    throw new Error(`${label}: cantidad de permisos no coincide`);
  }
  for (const row of rows) {
    if (
      Number(row.ACTIVO) !== 1 ||
      !backends.includes(String(row.backend).toLowerCase()) ||
      [row.CAN_READ, row.CAN_CREATE, row.CAN_UPDATE, row.CAN_DELETE]
        .map(Boolean)
        .some((flag, index) => flag !== expected[index])
    ) {
      throw new Error(`${label}: flags inesperadas en ${row.IDGRUPMOD_FRONT}/${row.backend}`);
    }
  }
}

async function main() {
  await pool.connect();
  const identity = (
    await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')
  ).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') {
    throw new Error('Identidad DEV incorrecta');
  }

  const dry = mode === 'rehearse-rollback';
  const reversing = dry || mode === 'rollback';
  const expectedBefore = reversing ? fullFlags : beforeFlags;
  const expectedAfter = mode === 'apply' ? fullFlags : beforeFlags;
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let finished = false;
  try {
    const request = () => new sql.Request(tx);
    const check = (await request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
    assert.deepEqual(check, identity);
    await verifyAudience(request());
    const triggers = await request().query("SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') AND is_disabled=0");
    assert.equal(triggers.recordset.length, 0);
    const before = await selectRows(request());
    assertRows(before, expectedBefore, 'Preflight');
    let backup;
    if (reversing) {
      const filename = process.argv[3];
      if (!/^crud_jao_ord_cambio_merma_dev_apply_\d+\.json$/.test(filename ?? '')) {
        throw new Error('Se requiere el nombre del archivo de aplicación original en outputs.');
      }
      backup = JSON.parse(fs.readFileSync(path.join(root, 'outputs', filename), 'utf8'));
      assert.deepEqual(backup.identity, identity);
      assert.equal(backup.mode, 'apply');
      assert.equal(backup.front, 'DAT_JAO_ORD');
      assert.deepEqual(backup.groups, groupIds);
      assert.deepEqual(backup.audience, expectedRoles);
      assertRows(backup.before, beforeFlags, 'Respaldo');
      assert.deepEqual([...before], backup.after);
    }
    if (mode !== 'verify') {
      const updated = await request().query(`
        UPDATE p
        SET CAN_READ=1,
            CAN_CREATE=${mode === 'apply' ? 1 : 0},
            CAN_UPDATE=${mode === 'apply' ? 1 : 0},
            CAN_DELETE=${mode === 'apply' ? 1 : 0}
        FROM dbo.GRUPMOD_FRONT_PERM p
        JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT
        JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
        WHERE f.CODIGO='DAT_JAO_ORD'
          AND m.CODIGO IN ('datart','ordenes-trabajo')
          AND p.IDGRUPMOD_FRONT IN (${groupIds.join(',')})
          AND p.ACTIVO=1
      `);
      if (updated.rowsAffected[0] !== before.length) {
        throw new Error('Cantidad de grants modificados distinta a preflight');
      }
    }
    const after = await selectRows(request());
    assertRows(after, expectedAfter, 'Postflight');
    if (reversing) assert.deepEqual([...after], backup.before);
    if (dry) await tx.rollback();
    else await tx.commit();
    finished = true;
    const persisted = await selectRows(pool.request());
    assert.deepEqual([...persisted], [...(dry ? before : after)]);

    const result = {
      identity,
      utc: new Date().toISOString(),
      mode,
      front: 'DAT_JAO_ORD',
      groups: groupIds,
      audience: expectedRoles,
      before,
      after,
      persisted,
      rolledBack: dry,
      noRoleOrBranchAssignmentsChanged: true,
      limitation:
        'DEV only. This migration changes both canonical Backends datart and ordenes-trabajo. Reconcile datart callers before applying in another environment.',
    };
    const output = path.join(
      root,
      'outputs',
      `crud_jao_ord_cambio_merma_dev_${mode}_${Date.now()}.json`,
    );
    fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, {
      flag: 'wx',
    });
    process.stdout.write(
      JSON.stringify({ identity, mode, output, rows: after.length }) + '\n',
    );
  } catch (error) {
    if (!finished) await tx.rollback();
    throw error;
  }
}

main()
  .catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  })
  .finally(() => pool.close());
