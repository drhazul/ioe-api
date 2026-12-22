import { MermasService } from './mermas.service';

describe('contexto de gestión de mermas', () => {
  it('resuelve código y alcance sin exigir acceso total al catálogo de roles', async () => {
    const query = jest.fn().mockResolvedValue([{ CODIGO: 'INVJEF', NOMBRE: 'ROL PERSONALIZADO' }]);
    const getUserBranchScope = jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: ['DF01'] });
    const service = new MermasService({ query } as never, { getUserBranchScope } as never);
    const user = { sub: 7, roleId: 2, username: 'operador', suc: 'DF01' } as any;

    await expect(service.contextoGestion(user)).resolves.toEqual({
      roleName: 'ROL PERSONALIZADO', isAdmin: false, isInventoryRole: true,
    });
    expect(getUserBranchScope).toHaveBeenCalledWith(
      { sub: 7, roleId: 2, username: 'operador' }, 'DAT_JAA_MERM',
    );
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM dbo.ROL'), [2]);
  });

  it('rechaza identidad sin sucursal autorizada', async () => {
    const query = jest.fn();
    const getUserBranchScope = jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: [] });
    const service = new MermasService({ query } as never, { getUserBranchScope } as never);
    await expect(service.contextoGestion({ sub: 7, roleId: 2, username: 'operador', suc: '000' } as any))
      .rejects.toThrow('Sin sucursal autorizada');
    expect(query).not.toHaveBeenCalled();
  });
  it('usa el contexto validado y el código de inventarios', async () => {
    const service = Object.create(MermasService.prototype) as MermasService;
    const internal = service as any;
    internal.resolveUserContext = jest.fn().mockResolvedValue({
      roleName: 'Nombre', roleCode: 'INVJEF', isAdmin: false,
    });
    internal.isInventoryRole = jest.fn().mockReturnValue(true);
    const user = { sub: 3 } as any;
    await expect(service.contextoGestion(user)).resolves.toEqual({
      roleName: 'Nombre', isAdmin: false, isInventoryRole: true,
    });
    expect(internal.resolveUserContext).toHaveBeenCalledWith(user, 'gestion');
    expect(internal.isInventoryRole).toHaveBeenCalledWith('INVJEF');
  });
});
