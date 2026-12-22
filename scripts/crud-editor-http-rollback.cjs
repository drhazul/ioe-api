const assert = require('node:assert/strict');
module.exports = async function verifyEditor({
  runner,
  request,
  server,
  adminToken,
  otherToken,
}) {
  assert.ok(runner.isTransactionActive);
  const [identity] = await runner.query(
    'SELECT DB_NAME() db,@@SERVERNAME servidor,@@TRANCOUNT depth',
  );
  assert.equal(identity.db, 'IOEDESARROLLO');
  assert.equal(identity.servidor, 'dd7842d7ba7e');
  assert.equal(identity.depth, 1);
  assert.equal(
    (
      await runner.query(
        "SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.GRUPMOD_FRONT_PERM') AND is_disabled=0",
      )
    ).length,
    0,
  );
  const snapshot =
    'SELECT IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,CONVERT(varchar(33),FCNR,126) FCNR FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=13007 ORDER BY IDMOD_FRONT,IDMODULO';
  const initial = await runner.query(snapshot);
  const root = '/access/grupos-front/13007/permisos-crud';
  const auth = 'Bearer ' + adminToken;
  const read = async (suffix) =>
    (
      await request(server)
        .get(root + suffix)
        .set('Authorization', auth)
        .expect(200)
    ).body.data;
  const put = (suffix, body, token = adminToken) =>
    request(server)
      .put(root + suffix)
      .set('Authorization', 'Bearer ' + token)
      .send(body);
  await request(server).get(root).expect(401);
  await request(server)
    .get(root)
    .set('Authorization', 'Bearer ' + otherToken)
    .expect(403);
  const raw = await read('');
  const target = raw.filter((x) => x.codigoFront === 'DAT_JAO_ORD');
  assert.deepEqual(target.map((x) => x.codigoBackend).sort(), [
    'datart',
    'ordenes-trabajo',
  ]);
  const id = target[0].idModFront;
  assert.ok(
    target.every(
      (x) =>
        x.activo && x.canRead && !x.canUpdate && !x.canDelete && !x.canCreate,
    ),
  );
  const expectedPermisos = raw.map(
    ({
      idModFront,
      idModulo,
      activo,
      canRead,
      canCreate,
      canUpdate,
      canDelete,
    }) => ({
      idModFront,
      idModulo,
      activo,
      canRead,
      canCreate,
      canUpdate,
      canDelete,
    }),
  );
  const body = {
    idModFront: id,
    activo: true,
    canRead: true,
    canCreate: false,
    canUpdate: true,
    canDelete: false,
    expectedPermisos,
  };
  await put('-front', body, otherToken).expect(403);
  await put(
    '',
    { expectedPermisos, permisos: expectedPermisos },
    otherToken,
  ).expect(403);
  await put('', {
    expectedPermisos,
    permisos: [
      ...expectedPermisos,
      { ...expectedPermisos[0], idModulo: 999999 },
    ],
  }).expect(400);
  await put('-front', { ...body, canUpdate: 'false' }).expect(400);
  assert.deepEqual(await runner.query(snapshot), initial);
  await put('-front', body).expect(200);
  const after = await runner.query(snapshot);
  assert.equal(after.filter((x) => x.IDMOD_FRONT === id).length, 2);
  assert.deepEqual(
    after,
    initial.map((x) => (x.IDMOD_FRONT === id ? { ...x, CAN_UPDATE: true } : x)),
  );
  const summary = (await read('-resumen')).filter((x) => x.idModFront === id);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].canUpdate, true);
  assert.equal(summary[0].backends.length, 2);
  await put('-front', body).expect(409);
  assert.deepEqual(await runner.query(snapshot), after);
  const current = expectedPermisos.map((row) =>
    row.idModFront === id ? { ...row, canUpdate: true } : row,
  );
  const split = current.map((row) =>
    row.idModFront === id
      ? {
          ...row,
          canCreate: row.idModulo === target[0].idModulo,
          canDelete: row.idModulo === target[1].idModulo,
        }
      : row,
  );
  await put('', { expectedPermisos: current, permisos: split }).expect(200);
  assert.deepEqual(
    await runner.query(snapshot),
    after.map((row) =>
      row.IDMOD_FRONT === id
        ? { ...row, CAN_CREATE: true, CAN_DELETE: true }
        : row,
    ),
  );
  return async (select) => {
    assert.deepEqual(await select(snapshot), initial);
    return {
      front: 'DAT_JAO_ORD',
      legacyUnion: 'RCUD',
      backends: 2,
      unauthenticated: 401,
      nonAdmin: 403,
      invalidPair: 400,
      invalidBoolean: 400,
      save: 200,
      stale: 409,
      restored: initial.length,
    };
  };
};
