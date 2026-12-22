import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Alcance de ordenes', () => {
  const getUserBranchScope = jest.fn();
  const service = new OrdenesTrabajoService(
    {} as never, {} as never, {} as never, { getUserBranchScope } as never,
  );
  const user = { username: 'ADMIN', sub: 1, roleId: 0, suc: 'DF01' };
  beforeEach(() => getUserBranchScope.mockReset());
  const scope = (suc: string | null, moduleCode?: string, actor = user) =>
    service['resolveSucScope'](actor as never, suc, moduleCode);

  it('asignaciones sustituyen propia incluso con nombre ADMIN', async () => {
    getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: ['df04'] });
    await expect(scope('DF01')).rejects.toThrow('Sucursal no autorizada');
    expect(getUserBranchScope).toHaveBeenCalledWith(user, 'DAT_JAO_ORD');
    expect(await scope('df04', 'DAT_JAO_REP')).toMatchObject({
      isAdmin: false, allowedSucsCsv: 'DF04', requestedSuc: 'DF04',
    });
    expect(getUserBranchScope).toHaveBeenLastCalledWith(user, 'DAT_JAO_REP');
  });

  it('sin asignaciones limita a propia y rechaza 000', async () => {
    getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: [] });
    expect((await scope(null)).allowedSucs).toEqual(['DF01']);
    await expect(scope(null, undefined, { ...user, suc: '000' })).rejects.toThrow('sin sucursal');
  });

  it.each(['ANALISTA_INV', 'INVJEF'])(
    'el rol %s no concede alcance transversal sin asignacion Front',
    async (roleCode) => {
      getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: [] });
      const actor = { ...user, roleCode };
      expect((await scope(null, 'DAT_JAA_ALM', actor)).allowedSucs).toEqual(['DF01']);
      await expect(scope('DF24', 'DAT_JAA_ALM', actor)).rejects.toThrow('Sucursal no autorizada');
    },
  );

  it.each([
    { ...user, sub: true },
    { ...user, roleId: false },
    { ...user, sub: '1.5' },
  ])('rechaza identidad invalida %#', async (actor) => {
    await expect(scope(null, undefined, actor as never)).rejects.toThrow('identidad valida');
    expect(getUserBranchScope).not.toHaveBeenCalled();
  });

  it('total efectivo admite otra sucursal', async () => {
    getUserBranchScope.mockResolvedValue({ accesoTotal: true, sucursales: [] });
    expect((await scope('DF24')).isAdmin).toBe(true);
  });
});
