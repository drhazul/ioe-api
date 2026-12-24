import { PvCtrFolAsvrService } from './pvctrfolasvr.service';

it('crea el folio con cliente en una transacción con permiso C', async () => {
  const runner: any = { query: jest.fn()
    .mockResolvedValueOnce([{ IDFOL: 'F1' }])
    .mockResolvedValueOnce([{ IDFOL: 'F1', SUC: 'DF01', CLIEN: 10463030002, AUT: 'CP' }]),
    connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true };
  const db = { createQueryRunner: jest.fn(() => runner) };
  const repo = { metadata: { tablePath: 'dbo.PV_CTR_FOL_ASVR' } };
  const svc: any = new PvCtrFolAsvrService(repo as any, db as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockResolvedValue({ accesoTotal: false, suc: 'DF01', sucursales: ['DF01'] });
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  svc.regularizeHistoricalFolioRow = jest.fn();
  const result = await svc.createAuto({ SUC: 'DF01', OPV: '5001', CLIEN: 10463030002 }, { sub: 1, username: '5001' });
  expect(result.CLIEN).toBe(10463030002);
  expect(svc.alcance.mock.calls.map((call: any[]) => call[1])).toEqual(['canCreate']);
  expect(runner.query.mock.calls[0][0]).not.toContain('@CLIEN=@3');
  expect(runner.query.mock.calls[0][0]).toContain('SET CLIEN = @3');
  expect(runner.query.mock.calls[0][1]).toEqual(['DF01', '5001', null, 10463030002]);
  expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
  expect(runner.release).toHaveBeenCalledTimes(1);
});

it('no expone detalles SQL si falla la creación', async () => {
  const runner = { query: jest.fn().mockRejectedValue(new Error('SQL privado')), connect: jest.fn(), startTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true };
  const db = { createQueryRunner: () => runner };
  const svc: any = new PvCtrFolAsvrService({} as any, db as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockResolvedValue({ accesoTotal: false, suc: 'DF01', sucursales: ['DF01'] });
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  await expect(svc.createAuto({ SUC: 'DF01', CLIEN: 42 }, { sub: 1, username: '5001' }))
    .rejects.toMatchObject({ status: 500, message: expect.not.stringContaining('SQL privado') });
});

it('revierte la creación si falla la lectura posterior del folio', async () => {
  const runner = { query: jest.fn().mockResolvedValueOnce([{ IDFOL: 'F1' }]).mockRejectedValueOnce(new Error('fallo de lectura')), connect: jest.fn(), startTransaction: jest.fn(), rollbackTransaction: jest.fn(), commitTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true };
  const svc: any = new PvCtrFolAsvrService({ metadata: { tablePath: 'dbo.PV_CTR_FOL_ASVR' } } as any, { createQueryRunner: () => runner } as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockResolvedValue({ accesoTotal: false, suc: 'DF01', sucursales: ['DF01'] });
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  await expect(svc.createAuto({ SUC: 'DF01', CLIEN: 42 }, { sub: 1, username: '5001' })).rejects.toMatchObject({ status: 500 });
  expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  expect(runner.commitTransaction).not.toHaveBeenCalled();
  expect(runner.release).toHaveBeenCalledTimes(1);
});

it('revierte si el cliente persistido no coincide con el solicitado', async () => {
  const runner = { query: jest.fn().mockResolvedValueOnce([{ IDFOL: 'F1' }]).mockResolvedValueOnce([{ IDFOL: 'F1', CLIEN: 1 }]), connect: jest.fn(), startTransaction: jest.fn(), rollbackTransaction: jest.fn(), commitTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true };
  const svc: any = new PvCtrFolAsvrService({ metadata: { tablePath: 'dbo.PV_CTR_FOL_ASVR' } } as any, { createQueryRunner: () => runner } as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockResolvedValue({ accesoTotal: false, suc: 'DF01', sucursales: ['DF01'] });
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  await expect(svc.createAuto({ SUC: 'DF01', CLIEN: 42 }, { sub: 1, username: '5001' })).rejects.toMatchObject({ status: 500 });
  expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  expect(runner.commitTransaction).not.toHaveBeenCalled();
});

it('rechaza creación de cotización sin permiso de alta antes de escribir', async () => {
  const db = { createQueryRunner: jest.fn() };
  const svc: any = new PvCtrFolAsvrService({} as any, db as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockRejectedValueOnce(new Error('Sin permiso'));
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  await expect(svc.createAuto({ SUC: 'DF01', CLIEN: 42 }, { sub: 1, username: '5001' })).rejects.toThrow('Sin permiso');
  expect(db.createQueryRunner).not.toHaveBeenCalled();
});

it('repetir una solicitud con la misma clave devuelve el mismo folio sin crear otro', async () => {
  let saved: any;
  let creates = 0;
  const runner: any = {
    query: jest.fn(async (query: string, args: any[]) => {
      if (query.includes('sp_getapplock')) return [{ LOCK_RESULT: 0 }];
      if (query.includes('FROM dbo.PV_COT_CREACION_IDEMPOTENTE')) return saved ? [saved] : [];
      if (query.includes('EXEC dbo.sp_pvctrfolasvr_create')) { creates++; return [{ IDFOL: 'F1' }]; }
      if (query.includes('INSERT INTO dbo.PV_COT_CREACION_IDEMPOTENTE')) { saved = { IDUSUARIO: args[1], SUC: args[2], OPV: args[3], CLIEN: args[4], IDFOL: args[5] }; return []; }
      if (query.includes('SELECT TOP 1 * FROM')) return [{ IDFOL: 'F1', SUC: 'DF01', CLIEN: 42, AUT: 'CP' }];
      throw new Error(`Consulta inesperada: ${query}`);
    }),
    connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true,
  };
  const svc: any = new PvCtrFolAsvrService({ metadata: { tablePath: 'dbo.PV_CTR_FOL_ASVR' } } as any, { createQueryRunner: () => runner } as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockResolvedValue({ accesoTotal: false, suc: 'DF01', sucursales: ['DF01'] });
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  const dto = { SUC: 'DF01', CLIEN: 42, REQUEST_ID: '7abb0ed3-87c5-49f4-9baa-279d670d8789' };
  const actor = { sub: 1, username: '5001' };
  expect((await svc.createAuto(dto, actor)).IDFOL).toBe('F1');
  expect((await svc.createAuto(dto, actor)).IDFOL).toBe('F1');
  expect(creates).toBe(1);
});

it('rechaza reutilizar una clave para un cliente diferente', async () => {
  const runner = {
    query: jest.fn(async (query: string) => query.includes('sp_getapplock')
      ? [{ LOCK_RESULT: 0 }]
      : [{ IDUSUARIO: 1, SUC: 'DF01', OPV: '5001', CLIEN: 42, IDFOL: 'F1' }]),
    connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true,
  };
  const svc: any = new PvCtrFolAsvrService({} as any, { createQueryRunner: () => runner } as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockResolvedValue({ accesoTotal: false, suc: 'DF01', sucursales: ['DF01'] });
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  await expect(svc.createAuto({ SUC: 'DF01', CLIEN: 43, REQUEST_ID: '7abb0ed3-87c5-49f4-9baa-279d670d8789' }, { sub: 1, username: '5001' })).rejects.toMatchObject({ status: 409 });
  expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  expect(runner.commitTransaction).not.toHaveBeenCalled();
});

it.each([
  ['usuario', { IDUSUARIO: 2 }],
  ['sucursal', { SUC: 'DF02' }],
  ['operador', { OPV: 'OTRO' }],
])('rechaza reutilizar una clave vinculada a otro %s', async (_label, changed) => {
  const saved = { IDUSUARIO: 1, SUC: 'DF01', OPV: '5001', CLIEN: 42, IDFOL: 'F1', ...changed };
  const runner = {
    query: jest.fn(async (query: string) => query.includes('sp_getapplock') ? [{ LOCK_RESULT: 0 }] : [saved]),
    connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(), isTransactionActive: true,
  };
  const svc: any = new PvCtrFolAsvrService({} as any, { createQueryRunner: () => runner } as any, {} as any, {} as any, {} as any);
  svc.alcance = jest.fn().mockResolvedValue({ accesoTotal: false, suc: 'DF01', sucursales: ['DF01'] });
  svc.normalizeOpvToUsername = jest.fn().mockResolvedValue('5001');
  await expect(svc.createAuto({ SUC: 'DF01', CLIEN: 42, REQUEST_ID: '7abb0ed3-87c5-49f4-9baa-279d670d8789' }, { sub: 1, username: '5001' })).rejects.toMatchObject({ status: 409 });
  expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  expect(runner.commitTransaction).not.toHaveBeenCalled();
});
