import { JrqWriteGuard } from './jrq-write.guard';
import { resolveJrqFront } from './jrq-front';

describe('lecturas JRQ contextuales', () => {
  it('resuelve únicamente Fronts canónicos relacionados con JRQ', () => {
    expect(resolveJrqFront()).toBe('DAT_JAA_CAT');
    expect(resolveJrqFront(' dat_rec ')).toBe('DAT_REC');
    expect(() => resolveJrqFront('AUTH')).toThrow('Front no autorizado');
    expect(() => resolveJrqFront(['DAT_REC'])).toThrow('Front inválido');
  });
  it('valida R del Front solicitado y usa DAT_JAA_CAT para consumidores legacy sin contexto', async () => {
    const access = {
      getEffectiveCrudPermissions: jest
        .fn()
        .mockResolvedValue({ canRead: true }),
    };
    const guard = new JrqWriteGuard(
      access as never,
      { query: jest.fn() } as never,
    );
    const ctx = (query: unknown) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ method: 'GET', user: { sub: 1 }, query }),
        }),
      }) as never;
    await expect(guard.canActivate(ctx({}))).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenLastCalledWith(
      { sub: 1 },
      'DAT_JAA_CAT',
      'jrq',
      true,
      undefined,
    );
    await expect(guard.canActivate(ctx({ front: 'PV_CAJAS' }))).resolves.toBe(
      true,
    );
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 1 },
      'PV_CAJAS',
      'jrq',
      true,
      undefined,
    );
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
    await expect(
      guard.canActivate(ctx({ front: 'PV_CAJAS' })),
    ).rejects.toThrow();
    await expect(guard.canActivate(ctx({}))).rejects.toThrow();
    await expect(guard.canActivate(ctx({ front: 'AUTH' }))).rejects.toThrow();
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalledWith(
      { sub: 1 },
      'AUTH',
      'jrq',
      true,
    );
    await expect(
      guard.canActivate(ctx({ front: ['PV_CAJAS'] })),
    ).rejects.toThrow('Front inválido');
  });
  it('permite a Insumos leer JRQ usando su grant y sucursales, nunca C/U/D de JRQ', async () => {
    const user = { sub: 88, username: 'insumos', roleId: 8, suc: 'DF04' };
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: true,
      }),
      getUserBranchScope: jest.fn().mockResolvedValue({
        accesoTotal: false,
        sucursales: ['DF04'],
      }),
    };
    const db = { query: jest.fn().mockResolvedValue([{ SUC: 'DF04' }]) };
    const guard = new JrqWriteGuard(access as never, db as never);
    const run = (method: string) =>
      guard.canActivate({
        switchToHttp: () => ({
          getRequest: () => ({
            user,
            method,
            query: { front: 'DAT_JAO_INSUMO' },
          }),
        }),
      } as never);

    await expect(run('GET')).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_INSUMO',
      'traspasos-almacenes',
      true,
      undefined,
    );
    expect(access.getUserBranchScope).toHaveBeenCalledWith(
      user,
      'DAT_JAO_INSUMO',
    );
    await expect(run('POST')).rejects.toThrow(
      'Insumos no puede modificar jerarquías',
    );
  });
});
import ExcelJS from 'exceljs';
import { parseSheet, sheetFor, sheets, workbook } from './jrq-excel';
import { JrqService } from './jrq.service';

const file = (buffer: Buffer) =>
  ({ buffer, originalname: 'jrq.xlsx' }) as Express.Multer.File;
const user = { sub: 10 } as never;
async function upload(rows: unknown[][], name = 'JRQ_GUIA') {
  const book = new ExcelJS.Workbook();
  book.addWorksheet(name).addRows(rows);
  return file(Buffer.from(await book.xlsx.writeBuffer()));
}
it('exporta las seis hojas sin convertir claves GUIA a numero', async () => {
  const key = '0000123456789123456789012';
  const buffer = await workbook(async (s) => [
    Object.fromEntries(
      s.fields.map((f, i) => [f, i === 1 ? 'Texto' : f === 'GUIA' ? key : 1]),
    ),
  ]);
  for (const s of sheets) {
    const [row] = parseSheet(file(buffer), s);
    expect(row.error).toBeNull();
    expect(row.values[s.fields[0]]).toBe(s.fields[0] === 'GUIA' ? key : 1);
  }
});
it('la plantilla solo tiene ejemplos en notas', async () => {
  const buffer = await workbook();
  const generated = new ExcelJS.Workbook();
  await generated.xlsx.load(buffer);
  for (const sheet of sheets) {
    expect(() => parseSheet(file(buffer), sheet)).toThrow('sin registros');
    const ws = generated.getWorksheet(sheet.name)!;
    for (const [index, field] of sheet.fields.entries()) {
      const note = ws.getCell(1, index + 1).note as string;
      expect(note).toContain(`Campo ${field}`);
      expect(note).toContain('Ejemplo ilustrativo solo en esta nota');
      expect(note).toContain(
        index === 0 ? 'Clave obligatoria' : 'Campo opcional',
      );
    }
  }
  expect(
    generated.getWorksheet('JRQ_SUBD')!.getCell(1, 3).note as string,
  ).toContain('[CLAVE NUMERICA DE EJEMPLO]');
  expect(
    generated.getWorksheet('JRQ_GUIA')!.getCell(1, 1).note as string,
  ).toContain('GUIA-EJEMPLO-REEMPLAZAR (texto)');
});
it('autoriza el catálogo JRQ de DAT_JAA_TRAS con R y requiere alcance sucursal', async () => {
  const db = {
    query: jest.fn().mockResolvedValue([{ SUC: 'DF04' }]),
  };
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true }),
    getUserBranchScope: jest.fn().mockResolvedValue({
      accesoTotal: false,
      sucursales: ['DF04'],
    }),
  };
  const api = new JrqService(db as never, access as never);

  await expect(
    (api as any).flags(user, undefined, 'DAT_JAA_TRAS'),
  ).resolves.toEqual({
    canRead: true,
  });
  expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
    user,
    'DAT_JAA_TRAS',
    'jrq',
    true,
    undefined,
  );
  expect(access.getUserBranchScope).toHaveBeenCalledWith(user, 'DAT_JAA_TRAS');

  access.getUserBranchScope.mockResolvedValueOnce({
    accesoTotal: false,
    sucursales: [],
  });
  await expect(
    (api as any).flags({ sub: 10, suc: '000' }, undefined, 'DAT_JAA_TRAS'),
  ).rejects.toThrow('sucursales autorizadas');
});
it.each(['DAT_REC', 'DAT_JAA_SUG', 'DAT_JAO_ORD'])(
  'acepta el Front consumidor %s cuando el mapa canónico lo relaciona con JRQ',
  async (front) => {
    const access = {
      getEffectiveCrudPermissions: jest
        .fn()
        .mockResolvedValue({ canRead: true }),
    };
    const api = new JrqService({ query: jest.fn() } as never, access as never);

    await expect((api as any).flags(user, undefined, front)).resolves.toEqual({
      canRead: true,
    });
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      front,
      'jrq',
      true,
      undefined,
    );
  },
);

it('propaga Front explícito durante previsualización, aplicación y revalidación JRQ', async () => {
  const input = await upload(
    [
      ['DEPA', 'DDEPA'],
      [99, 'Nuevo'],
    ],
    'JRQ_DEPA',
  );
  const manager = {
    query: jest.fn().mockResolvedValue([{ fila: 2, copies: 1, DEPA: null }]),
    insert: jest.fn().mockResolvedValue({}),
  };
  const db = {
    manager,
    transaction: jest.fn(async (_level, run) => run(manager)),
  };
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: true,
      canCreate: true,
    }),
  };
  const api = new JrqService(db as never, access as never);

  const preview = await api.process(user, 'JRQ_DEPA', input, false, 'DAT_REC');
  const applied = await api.process(
    user,
    'JRQ_DEPA',
    input,
    true,
    'DAT_REC',
    preview.token,
  );

  expect(applied.aplicado).toBe(true);
  expect(
    access.getEffectiveCrudPermissions.mock.calls.map((call) => call[1]),
  ).toEqual(['DAT_REC', 'DAT_REC', 'DAT_REC']);
});
it('acepta hoja aislada con padre ausente y conserva texto', async () => {
  const [row] = parseSheet(
    await upload([
      ['GUIA', 'DESCORT', 'SCLA2'],
      ['00001', 'Ejemplo', null],
    ]),
    sheetFor('jrq_guia'),
  );
  expect(row.values).toEqual({
    GUIA: '00001',
    DESCORT: 'Ejemplo',
    SCLA2: null,
  });
});
it('rechaza encabezados repetidos, formulas, longitud y claves numericas en GUIA', async () => {
  const bad = await upload([
    ['GUIA', 'GUIA', 'SCLA2'],
    ['X', 'Y', 1],
  ]);
  expect(() => parseSheet(bad, sheetFor('JRQ_GUIA'))).toThrow('Encabezados');
  const rows = parseSheet(
    await upload([
      ['GUIA', 'DESCORT', 'SCLA2'],
      [123, 'dato', 2],
      ['ABC', 'x'.repeat(256), null],
      ['DEF', { formula: '1+1', result: 2 }, 1],
      ['a', 'ok', 'abc'],
    ]),
    sheetFor('JRQ_GUIA'),
  );
  expect(rows.map((r) => !!r.error)).toEqual([true, true, true, true]);
});
it('revalida permiso y cambio concurrente antes de escribir', async () => {
  const input = await upload([
    ['GUIA', 'DESCORT', 'SCLA2'],
    ['ABC', 'dato', 3],
  ]);
  const query = jest
    .fn()
    .mockResolvedValue([{ fila: 2, copies: 1, GUIA: null }]);
  const manager = { query, insert: jest.fn() };
  const db = { manager, transaction: jest.fn((_, cb) => cb(manager)) };
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true }),
  };
  const api = new JrqService(db as never, access as never);
  const preview = await api.process(
    user,
    'JRQ_GUIA',
    input,
    false,
    'DAT_JAA_CAT',
  );
  await expect(
    api.process(user, 'JRQ_GUIA', input, true, 'DAT_JAA_CAT', preview.token),
  ).rejects.toThrow('permisos');
  query.mockResolvedValue([
    { fila: 2, copies: 1, GUIA: 'ABC', DESCORT: 'nuevo', SCLA2: 3 },
  ]);
  access.getEffectiveCrudPermissions.mockResolvedValue({
    canRead: true,
    canUpdate: true,
  });
  await expect(
    api.process(user, 'JRQ_GUIA', input, true, 'DAT_JAA_CAT', preview.token),
  ).rejects.toThrow('cambiaron');
  expect(manager.insert).not.toHaveBeenCalled();
  expect(query.mock.calls.every(([sql]) => sql.startsWith('SELECT'))).toBe(
    true,
  );
});

it('revalida el permiso de escritura con el manager de la transaccion', async () => {
  const input = await upload([
    ['GUIA', 'DESCORT', 'SCLA2'],
    ['NUEVA-JRQ', 'dato', null],
  ]);
  const manager = {
    query: jest.fn().mockResolvedValue([{ fila: 2, copies: 1, GUIA: null }]),
    insert: jest.fn().mockResolvedValue({}),
  };
  const db = {
    manager,
    transaction: jest.fn(async (_level, run) => run(manager)),
  };
  const access = {
    getEffectiveCrudPermissions: jest
      .fn()
      .mockResolvedValueOnce({ canRead: true })
      .mockResolvedValueOnce({ canRead: true, canCreate: true })
      .mockResolvedValueOnce({ canRead: true }),
  };
  const api = new JrqService(db as never, access as never);
  const preview = await api.process(
    user,
    'JRQ_GUIA',
    input,
    false,
    'DAT_JAA_CAT',
  );

  await expect(
    api.process(user, 'JRQ_GUIA', input, true, 'DAT_JAA_CAT', preview.token),
  ).rejects.toThrow('permisos');

  expect(access.getEffectiveCrudPermissions).toHaveBeenCalledTimes(3);
  expect(access.getEffectiveCrudPermissions.mock.calls[2][4]).toBe(manager);
  expect(manager.query).toHaveBeenCalledTimes(2);
  expect(manager.insert).not.toHaveBeenCalled();
});

it('usa el manager transaccional para aplicar alta autorizada y auditar', async () => {
  const input = await upload([
    ['GUIA', 'DESCORT', 'SCLA2'],
    ['NUEVA-JRQ', 'dato', null],
  ]);
  const manager = {
    query: jest.fn().mockResolvedValue([{ fila: 2, copies: 1, GUIA: null }]),
    insert: jest.fn().mockResolvedValue({}),
  };
  const db = {
    manager,
    transaction: jest.fn(async (_level, run) => run(manager)),
  };
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: true,
      canCreate: true,
    }),
  };
  const api = new JrqService(db as never, access as never);
  const preview = await api.process(
    user,
    'JRQ_GUIA',
    input,
    false,
    'DAT_JAA_CAT',
  );
  const result = await api.process(
    user,
    'JRQ_GUIA',
    input,
    true,
    'DAT_JAA_CAT',
    preview.token,
  );

  expect(result.aplicado).toBe(true);
  expect(access.getEffectiveCrudPermissions.mock.calls[2][4]).toBe(manager);
  expect(manager.query).toHaveBeenCalledTimes(3);
  expect(manager.query.mock.calls[2][0]).toContain('INSERT dbo.JRQ_GUIA');
  expect(manager.insert).toHaveBeenCalledTimes(1);
});

it('las rutas historicas de escritura exigen CRUD independiente y preservan consultas compartidas', async () => {
  const access = {
    getEffectiveCrudPermissions: jest
      .fn()
      .mockResolvedValue({ canRead: true, canUpdate: true }),
  };
  const guard = new JrqWriteGuard(
    access as never,
    { query: jest.fn() } as never,
  );
  const run = (method: string) =>
    guard.canActivate({
      switchToHttp: () => ({ getRequest: () => ({ user, method }) }),
    } as never);
  await expect(run('GET')).resolves.toBe(true);
  await expect(run('PATCH')).resolves.toBe(true);
  for (const m of ['POST', 'DELETE'])
    await expect(run(m)).rejects.toThrow('permiso');
  expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
    user,
    'DAT_JAA_CAT',
    'jrq',
    true,
    undefined,
  );
});

it.each(['DAT_REC', 'DAT_JAA_SUG', 'DAT_JAO_ORD'])(
  'el guard JRQ respeta R/C/U/D contextual para %s',
  async (front) => {
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: true,
        canCreate: true,
        canUpdate: true,
        canDelete: true,
      }),
    };
    const guard = new JrqWriteGuard(
      access as never,
      { query: jest.fn() } as never,
    );
    const run = (method: string) =>
      guard.canActivate({
        switchToHttp: () => ({
          getRequest: () => ({ user, method, query: { front } }),
        }),
      } as never);

    await expect(run('GET')).resolves.toBe(true);
    await expect(run('POST')).resolves.toBe(true);
    await expect(run('PATCH')).resolves.toBe(true);
    await expect(run('DELETE')).resolves.toBe(true);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledTimes(4);
    expect(
      access.getEffectiveCrudPermissions.mock.calls.map((call) => call[1]),
    ).toEqual([front, front, front, front]);
  },
);

it('rechaza Front JRQ no mapeado antes de consultar permisos', async () => {
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }),
  };
  const guard = new JrqWriteGuard(
    access as never,
    { query: jest.fn() } as never,
  );
  await expect(
    guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({ user, method: 'POST', query: { front: 'AUTH' } }),
      }),
    } as never),
  ).rejects.toThrow('Front no autorizado');
  expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
});

it('no bloquea C/U/D directos por R independiente y conserva R en consultas', async () => {
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: false,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }),
  };
  const guard = new JrqWriteGuard(
    access as never,
    { query: jest.fn() } as never,
  );
  const run = (method: string) =>
    guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({ user, method, query: { front: 'DAT_REC' } }),
      }),
    } as never);

  await expect(run('POST')).resolves.toBe(true);
  await expect(run('PATCH')).resolves.toBe(true);
  await expect(run('DELETE')).resolves.toBe(true);
  await expect(run('GET')).rejects.toThrow('consultar jerarquias');
});

it('el guard legacy aplica alcance sucursal válido, inválido y ausente a DAT_JAA_TRAS', async () => {
  const access = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }),
    getUserBranchScope: jest.fn().mockResolvedValue({
      accesoTotal: false,
      sucursales: ['DF04'],
    }),
  };
  const db = { query: jest.fn().mockResolvedValue([{ SUC: 'DF04' }]) };
  const guard = new JrqWriteGuard(access as never, db as never);
  const run = (method: string, requestUser = user) =>
    guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({
          user: requestUser,
          method,
          query: { front: 'DAT_JAA_TRAS' },
        }),
      }),
    } as never);

  await expect(run('GET')).resolves.toBe(true);
  await expect(run('DELETE')).resolves.toBe(true);
  expect(access.getUserBranchScope).toHaveBeenCalledWith(user, 'DAT_JAA_TRAS');
  expect(db.query).toHaveBeenCalledWith(
    expect.stringContaining('dbo.DAT_SUC'),
    ['DF04'],
  );

  db.query.mockResolvedValueOnce([]);
  await expect(run('GET')).rejects.toThrow('sucursales autorizadas válidas');
  access.getUserBranchScope.mockResolvedValueOnce({
    accesoTotal: false,
    sucursales: [],
  });
  await expect(run('GET', { sub: 10, suc: '' } as never)).rejects.toThrow(
    'sucursales autorizadas para traspasos',
  );
});

it('una hoja sin cambios no crea una auditoria de escritura', async () => {
  const input = await upload([
    ['GUIA', 'DESCORT', 'SCLA2'],
    ['ac', 'dato', 3],
  ]);
  const manager = {
    query: jest
      .fn()
      .mockResolvedValue([
        { fila: 2, copies: 1, GUIA: 'AC', DESCORT: 'dato', SCLA2: 3 },
      ]),
    insert: jest.fn(),
  };
  const db = { manager, transaction: jest.fn((_, fn) => fn(manager)) };
  const api = new JrqService(
    db as never,
    { getEffectiveCrudPermissions: async () => ({ canRead: true }) } as never,
  );
  const result = await api.process(
    user,
    'JRQ_GUIA',
    input,
    false,
    'DAT_JAA_CAT',
  );
  expect(result.rows[0].accion).toEqual('sin_cambio');
  expect(result.rows[0].despues.GUIA).toEqual('AC');
  const applied = await api.process(
    user,
    'JRQ_GUIA',
    input,
    true,
    'DAT_JAA_CAT',
    result.token,
  );
  expect(applied.aplicado).toBe(false);
  expect(manager.insert).not.toHaveBeenCalled();
});
