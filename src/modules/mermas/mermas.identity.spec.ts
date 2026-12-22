import { DataSource } from 'typeorm';
import { MermasService } from './mermas.service';

describe('identidad de MermasService', () => {
  it.each([undefined, null, '', ' ', 'invalido', 1.5])('rechaza rol inválido %s', async (roleId) => {
    const query = jest.fn();
    const service = new MermasService({ query } as unknown as DataSource, { getUserBranchScope: async () => ({ accesoTotal: true, sucursales: [] }) } as never);
    await expect(service.catalogSucursales({ sub: 1, username: 'operador', roleId } as never)).rejects.toThrow('Token de usuario invalido.');
    expect(query).not.toHaveBeenCalled();
  });

  it('conserva rol cero explícito mediante alias', async () => {
    const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new MermasService({ query } as unknown as DataSource, { getUserBranchScope: async () => ({ accesoTotal: true, sucursales: [] }) } as never);
    await expect(service.catalogSucursales({ sub: 1, username: 'operador', IDROL: 0 } as never)).resolves.toEqual([]);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
