import { ConteosService } from './conteos.service';

describe('ConteosService scope', () => {
  const build = (accessTotal: boolean) => {
    const dataSource = { query: jest.fn().mockResolvedValue([]) };
    const access = {
      hasExplicitFrontTotal: jest.fn().mockResolvedValue(accessTotal),
      getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: accessTotal, sucursales: accessTotal ? [] : ['DF01'] }),
    };
    const service = new ConteosService(
      dataSource as never,
      {} as never,
      {} as never,
      access as never,
    );
    return { service, dataSource, access };
  };

  it('no concede alcance general por roleId=1; filtra por USR_MOD_SUC', async () => {
    const { service, dataSource, access } = build(false);
    await service.listConteos({ sub: 12, roleId: 1, username: 'inventario' } as never);
    expect(access.hasExplicitFrontTotal).toHaveBeenCalledWith(12, 1);
    expect(access.getUserBranchScope).toHaveBeenCalledWith(
      { sub: 12, roleId: 1, username: 'inventario' }, 'DAT_JAA_ALM',
    );
    expect(dataSource.query.mock.calls[0][0]).toContain('WHERE SUC IN (@0)');
    expect(dataSource.query.mock.calls[0][1]).toEqual(['DF01']);
  });

  it('concede alcance general solo con grupo Front 0 explícito', async () => {
    const { service, dataSource, access } = build(true);
    await service.listConteos({ sub: 12, roleId: 2, username: 'inventario' } as never);
    expect(access.hasExplicitFrontTotal).toHaveBeenCalledWith(12, 2);
    expect(access.getUserBranchScope).not.toHaveBeenCalled();
    expect(dataSource.query.mock.calls[0][0]).not.toContain('WHERE SUC');
    expect(dataSource.query.mock.calls[0][1]).toEqual([]);
  });

  it('deniega sincronización si la sucursal no está asignada a capturas', async () => {
    const user = { sub: 12, roleId: 2, username: 'inventario' };
    const dataSource = { createQueryRunner: jest.fn() };
    const ctrlRepo = {
      findOne: jest.fn().mockResolvedValue({
        CONT: 'CONTEO-1',
        SUC: 'DF01',
        ESTA: 'ABIERTO',
      }),
    };
    const access = {
      hasExplicitFrontTotal: jest.fn().mockResolvedValue(false),
      getUserBranchScope: jest.fn(async (_user: unknown, module: string) => ({
        accesoTotal: false,
        sucursales: module === 'DAT_JAA_ALM' ? ['DF01'] : ['DF02'],
      })),
    };
    const service = new ConteosService(
      dataSource as never,
      {} as never,
      ctrlRepo as never,
      access as never,
    );

    await expect(
      service.syncCapturasFromDetalle('CONTEO-1', user as never, 'DF01'),
    ).rejects.toThrow('No autorizado para leer capturas de la sucursal DF01');

    expect(access.getUserBranchScope).toHaveBeenNthCalledWith(
      1,
      user,
      'DAT_JAA_ALM',
    );
    expect(access.getUserBranchScope).toHaveBeenNthCalledWith(
      2,
      user,
      'DAT_CONT_CAPTURA',
    );
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });
});
