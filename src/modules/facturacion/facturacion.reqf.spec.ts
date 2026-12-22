import { FacturacionService } from './facturacion.service';

describe('REG_SINREQF', () => {
  const user = { sub: 10, roleId: 1, username: 'ADMIN', suc: 'DF01' } as never;
  const getEffectiveCrudPermissions = jest.fn();
  const getUserBranchScope = jest.fn();
  const query = jest.fn();
  const service = new FacturacionService(
    { query } as never,
    {} as never,
    {} as never,
    {} as never,
    { getEffectiveCrudPermissions, getUserBranchScope } as never,
  );
  beforeEach(() => {
    jest.clearAllMocks();
    getEffectiveCrudPermissions.mockResolvedValue({ canRead: true });
    getUserBranchScope.mockResolvedValue({
      accesoTotal: false,
      sucursales: ['DF04'],
    });
  });
  it('no hereda FACTURA ni permisos de nombre o rol', async () => {
    await service.sucursalesReqf(user);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('SUC IN'), [
      'DF04',
    ]);
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'REG_SINREQF',
      'facturacion',
      true,
    );
    getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
    await expect(service.sucursalesReqf(user)).rejects.toThrow('permiso');
  });
  it('rechaza marca sin cambio y consulta de otra sucursal', async () => {
    await expect(service.marcarFolioReqf('X', user)).rejects.toThrow('permiso');
    await expect(
      service.listarFoliosReqf({ suc: 'DF01', search: 'X' }, user),
    ).rejects.toThrow('no autorizada');
    expect(query).not.toHaveBeenCalled();
  });
  it('no amplia alcance con 000', async () => {
    getUserBranchScope.mockResolvedValue({
      accesoTotal: false,
      sucursales: [],
    });
    await expect(
      service.sucursalesReqf({ username: 'test', suc: '000' } as never),
    ).rejects.toThrow('sucursales');
  });
});
