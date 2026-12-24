import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Colaboradores de Taller', () => {
  const query = jest.fn();
  const getEffectiveCrudPermissions = jest.fn();
  const getUserBranchScope = jest.fn();
  const actor = { sub: 1, username: 'ADMIN', suc: 'DF01', roleId: 1 } as never;
  const dto = { nomb: 'Prueba', apelp: 'Prueba', suc: 'DF04', depto: 'TALLER' };
  const service = new OrdenesTrabajoService(
    { query, transaction: (fn: any) => fn({ query }) } as never,
    {} as never,
    {} as never,
    { getUserBranchScope, getEffectiveCrudPermissions } as never,
  );
  beforeEach(() => {
    query.mockReset().mockResolvedValue([]);
    getEffectiveCrudPermissions
      .mockReset()
      .mockResolvedValue({ canRead: true, canCreate: true, canUpdate: true });
    getUserBranchScope
      .mockReset()
      .mockResolvedValue({ accesoTotal: false, sucursales: ['DF04', 'DF05'] });
  });
  it('limita ambos catalogos por modulo exacto', async () => {
    await service.listarColaboradoresTaller(actor);
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      actor,
      'DAT_JAO_COLABORADOR',
      'ordenes-trabajo',
      true,
    );
    expect(query).toHaveBeenCalledTimes(2);
    for (const [sql, params] of query.mock.calls) {
      expect(sql).toContain('SUC IN (@0,@1)');
      expect(params).toEqual(['DF04', 'DF05']);
    }
  });
  it('permite lectura desde Insumos bajo sus propios permisos y sucursales', async () => {
    await service.listarColaboradoresTaller(actor, 'DAT_JAO_INSUMO_BISELADO');
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      actor,
      'DAT_JAO_INSUMO_BISELADO',
      'traspasos-almacenes',
      true,
    );
    expect(getUserBranchScope).toHaveBeenCalledWith(
      actor,
      'DAT_JAO_INSUMO_BISELADO',
    );
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.every(([, params]) => params[0] === 'DF04')).toBe(
      true,
    );
  });
  it('permite leer receptores bajo DAT_JAA_TRAS y limita sucursal destino', async () => {
    await service.listarColaboradoresTaller(actor, 'DAT_JAA_TRAS', 'DF05');
    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      actor,
      'DAT_JAA_TRAS',
      'traspasos-almacenes',
      true,
    );
    expect(getUserBranchScope).toHaveBeenCalledWith(actor, 'DAT_JAA_TRAS');
    expect(query).toHaveBeenCalledTimes(2);
    for (const [sql, params] of query.mock.calls) {
      expect(sql).toContain('SUC IN (@0)');
      expect(params).toEqual(['DF05']);
    }
  });
  it('rechaza sucursal destino no asignada para elegir receptor', async () => {
    await expect(
      service.listarColaboradoresTaller(actor, 'DAT_JAA_TRAS', 'DF01'),
    ).rejects.toThrow('Sucursal no autorizada');
    expect(query).not.toHaveBeenCalled();
  });
  it('lectura no permite escribir', async () => {
    getEffectiveCrudPermissions.mockResolvedValue({ canRead: true });
    await expect(service.crearColaboradorTaller(dto, actor)).rejects.toThrow(
      'permiso',
    );
    await expect(
      service.editarColaboradorTaller('1', dto, actor),
    ).rejects.toThrow('permiso');
    await expect(
      service.cambiarEstatusColaboradorTaller(
        '1',
        { estatus: 'ACTIVO' },
        actor,
      ),
    ).rejects.toThrow('permiso');
    expect(query).not.toHaveBeenCalled();
  });
  it('rechaza destino y condiciona edicion y estatus al origen', async () => {
    await expect(
      service.editarColaboradorTaller('1', { ...dto, suc: 'DF01' }, actor),
    ).rejects.toThrow('Sucursal');
    await expect(
      service.crearColaboradorTaller({ ...dto, suc: 'DF01' }, actor),
    ).rejects.toThrow('Sucursal');
    await expect(
      service.editarColaboradorTaller('1', dto, actor),
    ).rejects.toThrow('no encontrado');
    await expect(
      service.cambiarEstatusColaboradorTaller(
        '1',
        { estatus: 'ACTIVO' },
        actor,
      ),
    ).rejects.toThrow('no encontrado');
    expect(query.mock.calls[0][0]).toContain('SUC IN (@6,@7)');
    expect(query.mock.calls[1][0]).toContain('SUC IN (@2,@3)');
  });
  it('no interpreta 000 como global', async () => {
    getUserBranchScope.mockResolvedValue({
      accesoTotal: false,
      sucursales: [],
    });
    await expect(
      service.listarColaboradoresTaller({ suc: '000' } as never),
    ).rejects.toThrow('sucursal');
    await service.listarColaboradoresTaller(actor);
    expect(query.mock.calls[0][1]).toEqual(['DF01']);
  });
});
