import { MbBranchAccess } from './mb-branch-access';
import { Datmb51Service } from '../datmb51/datmb51.service';
import { Datmb52Service } from '../datmb52/datmb52.service';

describe('Permisos y sucursales MB51 y MB52', () => {
  const actor = { sub: 20, roleId: 2, username: 'test', suc: 'DF01' } as never;
  function fixture() {
    const query = jest.fn().mockResolvedValue([]);
    const crud = jest.fn().mockResolvedValue({ canRead: true });
    const scope = jest
      .fn()
      .mockResolvedValue({ accesoTotal: false, sucursales: ['DF04', 'DF24'] });
    const access = new MbBranchAccess(
      { getEffectiveCrudPermissions: crud, getUserBranchScope: scope } as never,
      { query } as never,
    );
    const repo = {
      findOne: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };
    const mb51 = new Datmb51Service({ query } as never, access, repo as never);
    const mb52 = new Datmb52Service({ query } as never, access);
    return { mb51, mb52, query, repo, access, crud, scope };
  }
  it('sin filtros limita antes de paginar y agrupar', async () => {
    const { mb51, mb52, query, scope } = fixture();
    await mb51.search({} as never, actor);
    expect(query.mock.calls[1][1][14]).toBe('DF04,DF24');
    await mb52.resumen({} as never, actor);
    const stockQuery = query.mock.calls.find(
      ([sql, params]) =>
        typeof sql === 'string' &&
        sql.includes('GROUP BY M.SUC, M.ART, M.ALMACEN') &&
        Array.isArray(params),
    );
    expect(stockQuery?.[1][0]).toBe('DF04,DF24');
    expect(scope.mock.calls.map((c) => c[1])).toEqual([
      'DAT_JAA_MB51',
      'DAT_JAA_MB52',
    ]);
  });
  it.each(['DF01', 'DF04,DF01', '%', '000'])(
    'bloquea filtro ajeno %s',
    async (suc) => {
      const { mb51, mb52, query } = fixture();
      await expect(
        mb51.search({ suc, sucs: ['DF04'] } as never, actor),
      ).rejects.toThrow('fuera');
      await expect(
        mb52.resumen({ sucs: [suc] } as never, actor),
      ).rejects.toThrow('fuera');
      expect(query).not.toHaveBeenCalled();
    },
  );
  it('omite el SP antiguo si no soporta la lista', async () => {
    const { mb51, query } = fixture();
    query.mockResolvedValueOnce([{ name: '@suc' }]);
    await mb51.search({} as never, actor);
    expect(query.mock.calls[1][0]).toContain('string_split(@14');
  });
  it('valida el resultado antes de anexar descripciones', async () => {
    const { mb52, query } = fixture();
    query.mockResolvedValueOnce([{}]).mockResolvedValueOnce([{ SUC: 'DF99' }]);
    await expect(mb52.resumen({} as never, actor)).rejects.toThrow('fuera');
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('lectura no habilita altas, cambios ni bajas', async () => {
    const { mb51, repo } = fixture();
    await expect(mb51.create({ SUC: 'DF04' } as never, actor)).rejects.toThrow(
      'Sin permiso',
    );
    await expect(mb51.update('X', {}, actor)).rejects.toThrow('Sin permiso');
    await expect(mb51.remove('X', actor)).rejects.toThrow('Sin permiso');
    expect(repo.findOne).not.toHaveBeenCalled();
  });
  it('valida sucursal actual y nueva en escritura', async () => {
    const { mb51, repo, crud } = fixture();
    crud.mockResolvedValue({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });
    repo.findOne
      .mockResolvedValueOnce({ SUC: 'DF04' })
      .mockResolvedValue({ SUC: 'DF01' });
    await expect(mb51.update('X', { SUC: 'DF01' }, actor)).rejects.toThrow(
      'fuera',
    );
    await expect(mb51.remove('X', actor)).rejects.toThrow('fuera');
    await expect(mb51.findOne('X', actor)).rejects.toThrow('fuera');
    expect(repo.delete).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
  });
  it('impide escribir si cambia la sucursal tras la lectura', async () => {
    const { mb51, repo, crud } = fixture();
    crud.mockResolvedValue({ canRead: true, canUpdate: true, canDelete: true });
    repo.findOne.mockResolvedValue({ IDPD: 'X', SUC: 'DF04' });
    repo.update.mockResolvedValue({ affected: 0 });
    repo.delete.mockResolvedValue({ affected: 0 });
    await expect(mb51.update('X', { SUC: 'DF24' }, actor)).rejects.toThrow(
      'modificado',
    );
    await expect(mb51.remove('X', actor)).rejects.toThrow('modificado');
    expect(repo.update).toHaveBeenCalledWith(
      { IDPD: 'X', SUC: 'DF04' },
      { SUC: 'DF24' },
    );
    expect(repo.delete).toHaveBeenCalledWith({ IDPD: 'X', SUC: 'DF04' });
  });
  it('sin UMS la sucursal propia no implica alcance general', async () => {
    const { access, scope } = fixture();
    scope.mockResolvedValueOnce({ accesoTotal: false, sucursales: [] });
    await expect(access.resolve(actor, 'datmb52')).resolves.toEqual(['DF01']);
    scope.mockResolvedValueOnce({ accesoTotal: true, sucursales: [] });
    await expect(access.resolve(actor, 'datmb51')).resolves.toBeNull();
  });
  it('MB52 de Insumos usa R y UMS del Front Insumos, sin abrir CRUD MB52', async () => {
    const { mb52, access, crud, scope } = fixture();
    await mb52.resumen({ sucs: ['DF04'] } as never, actor, 'DAT_JAO_INSUMO');
    expect(crud).toHaveBeenCalledWith(
      actor,
      'DAT_JAO_INSUMO',
      'traspasos-almacenes',
      true,
    );
    expect(scope).toHaveBeenCalledWith(actor, 'DAT_JAO_INSUMO');
  });
});
