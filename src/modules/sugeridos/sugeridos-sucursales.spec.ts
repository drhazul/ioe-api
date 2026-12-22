import { DataSource } from 'typeorm';
import { SugeridosService } from './sugeridos.service';

describe('Sugeridos sucursales', () => {
  const user = {
    sub: 10,
    username: 'TEST',
    roleId: 13008,
    suc: 'DF01',
  } as never;
  it('permite calcular sucursal autorizada existente en DAT_SUC', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ CODIGO: 'ENC_SUCURSAL' }])
      .mockResolvedValueOnce([{ ok: 1 }])
      .mockResolvedValueOnce([]);
    const service = new SugeridosService({ query } as unknown as DataSource, { getUserBranchScope: async () => ({ accesoTotal: false, sucursales: ['DF24'] }) } as never);
    await expect(
      service.calcular({ suc: 'DF24' }, user),
    ).resolves.toMatchObject({ total: 0 });
    expect(query.mock.calls[2][1][0]).toBe('DF24');
  });
  it('rechaza sucursal no autorizada antes de calcular', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ CODIGO: 'ENC_SUCURSAL' }])
      .mockResolvedValueOnce([]);
    const service = new SugeridosService({ query } as unknown as DataSource, { getUserBranchScope: async () => ({ accesoTotal: false, sucursales: [] }) } as never);
    await expect(service.calcular({ suc: 'DF24' }, user)).rejects.toThrow(
      'No autorizado',
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('rechaza sucursal inexistente aunque figure autorizada', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ CODIGO: 'ENC_SUCURSAL' }])
      .mockResolvedValueOnce([]);
    const service = new SugeridosService({ query } as unknown as DataSource, { getUserBranchScope: async () => ({ accesoTotal: false, sucursales: ['DF24'] }) } as never);
    await expect(service.calcular({ suc: 'DF24' }, user)).rejects.toThrow(
      'no existe',
    );
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('rechaza crear orden en sucursal asignada pero inexistente antes del SP', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ CODIGO: 'INVJEF' }])
      .mockResolvedValueOnce([]);
    const service = new SugeridosService(
      { query } as unknown as DataSource,
      { getUserBranchScope: async () => ({ accesoTotal: false, sucursales: ['DF24'] }) } as never,
    );
    await expect(
      service.create({ suc: 'DF24', items: [] } as never, user),
    ).rejects.toThrow('no existe');
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).not.toContain('sp_sugeridos_crear_oc');
  });
});

it('separa cálculo de órdenes y no amplía por nombre ADMIN, jefatura o sucursal propia', async () => {
  const query = jest.fn().mockResolvedValue([{ CODIGO: 'INVJEF' }]);
  const access = {
    getUserBranchScope: async (_user: unknown, code: string) => ({
      accesoTotal: false, sucursales: [code === 'DAT_JAA_SUG' ? 'DF04' : 'DF14'],
    }),
  };
  const service = new SugeridosService({ query } as never, access as never);
  const user = { sub: 3, username: 'ADMIN', roleId: 2, suc: 'DF01' } as never;
  await expect(service.catalogSucursales(user)).resolves.toEqual(['DF04']);
  await expect(service.catalogSucursales(user, true)).resolves.toEqual(['DF14']);
  await expect(service.calcular({ suc: 'DF14' }, user)).rejects.toThrow('No autorizado');
  await expect(service.create({ suc: 'DF04' } as never, user)).rejects.toThrow('No autorizado');
  expect(query).toHaveBeenCalledTimes(4);
});

it.each([
  ['DF01', false, ['DF01']],
  ['000', false, []],
  ['', false, []],
  ['', true, ['DF01', 'DF02']],
] as const)('resuelve sucursal %s y total explícito %s', async (suc, accesoTotal, expected) => {
  const query = jest.fn().mockResolvedValueOnce([{ CODIGO: 'ANALISTA_INV' }])
    .mockResolvedValueOnce([{ SUC: 'DF01' }, { SUC: 'DF02' }]);
  const access = { getUserBranchScope: async () => ({ accesoTotal, sucursales: [] }) };
  const service = new SugeridosService({ query } as never, access as never);
  const user = { sub: 3, username: 'ADMIN', roleId: 1, suc } as never;
  await expect(service.catalogSucursales(user, true)).resolves.toEqual(expected);
  expect(query).toHaveBeenCalledTimes(accesoTotal ? 2 : 1);
});
