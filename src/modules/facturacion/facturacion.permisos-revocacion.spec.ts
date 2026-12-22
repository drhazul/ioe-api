import { FacturacionService } from './facturacion.service';

describe('Facturacion por grupo y sucursal', () => {
  const user = { sub: 3, roleId: 1, username: 'ADMIN', suc: 'DF01' } as never;
  const permissions = jest.fn();
  const branches = jest.fn();
  const query = jest.fn();
  const service = new FacturacionService(
    { query } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      getEffectiveCrudPermissions: permissions,
      getUserBranchScope: branches,
    } as never,
  );
  beforeEach(() => {
    permissions
      .mockReset()
      .mockResolvedValue({ canRead: true, canUpdate: true, canCreate: true });
    branches
      .mockReset()
      .mockResolvedValue({ accesoTotal: false, sucursales: ['DF04', 'DF14'] });
    query.mockReset().mockResolvedValue([]);
  });
  it.each([undefined, 'consulta'])(
    'revalida permisos de %s tras revocacion',
    async (vista) => {
      await service.sucursales(user, vista);
      expect(query).toHaveBeenCalledWith(expect.stringContaining('SUC IN'), [
        'DF04',
        'DF14',
      ]);
      expect(permissions).toHaveBeenCalledWith(
        user,
        vista ? 'FACTURA_VIEW' : 'FACTURA',
        'facturacion',
        true,
      );
      permissions.mockResolvedValue({ canRead: false });
      await expect(service.sucursales(user, vista)).rejects.toThrow('permiso');
      expect(query).toHaveBeenCalledTimes(1);
    },
  );
  it('propaga falla temporal y reintenta sin conceder acceso por rol', async () => {
    permissions.mockRejectedValueOnce(new Error('temporal'));
    await expect(service.sucursales(user)).rejects.toThrow('temporal');
    await service.sucursales(user);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('consulta y gestion no se sustituyen', async () => {
    permissions.mockImplementation(async (_, code) => ({
      canRead: code === 'FACTURA_VIEW',
    }));
    await service.sucursales(user, 'consulta');
    await expect(
      service.actualizarClienteFiscal('A', {}, user),
    ).rejects.toThrow('permiso');
    await expect(service.sucursales(user)).rejects.toThrow('permiso');
  });
  it('no emite ni unifica sin alta', async () => {
    permissions.mockResolvedValue({ canRead: true, canUpdate: true });
    await expect(service.emitir('A', user)).rejects.toThrow('permiso');
    await expect(
      service.crearUnificacion({ idFols: ['A', 'B'], user }),
    ).rejects.toThrow('permiso');
    expect(query).not.toHaveBeenCalled();
  });
  it('rechaza grupos mixtos y documentos ajenos antes del PAC', async () => {
    query.mockResolvedValue([
      { IDFOL: 'A', SUC: 'DF04' },
      { IDFOL: 'B', SUC: 'DF01' },
    ]);
    await expect(service.previewUnificacion(['A', 'B'], user)).rejects.toThrow(
      'Sucursal',
    );
    await expect(
      service.reversarUnificacion({ grupoId: 'A', motivo: 'test', user }),
    ).rejects.toThrow('Sucursal');
    query.mockResolvedValue([{ IDFOL: 'A', SUC: 'DF01' }]);
    await expect(service.refrescarEstado('A', user)).rejects.toThrow(
      'Sucursal',
    );
    await expect(service.cancelar('A', undefined, user)).rejects.toThrow(
      'Sucursal',
    );
    await expect(service.reenviarCorreo('A', undefined, user)).rejects.toThrow(
      'Sucursal',
    );
  });
  it('aplica UMS exacta a listados QUADRUM con lectura cfdi y conserva excepcion documental', async () => {
    await service.listarPendientesPorIdFols(['A'], user, 'quadrum');
    expect(permissions).toHaveBeenCalledWith(
      user,
      'FACTURA_QUADRUM',
      'cfdi',
      true,
    );
    expect(branches).toHaveBeenCalledWith(user, 'FACTURA_QUADRUM');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('OPENJSON(@1)'),
      ['["A"]', '["DF04","DF14"]'],
    );
    await expect(service.validarFolio('A', user, 'quadrum')).rejects.toThrow(
      'Vista',
    );
    await expect(service.sucursales(user, 'otra')).rejects.toThrow('Vista');
    permissions.mockResolvedValue({ canRead: false });
    await expect(
      service.listarPendientesPorIdFols(['A'], user, 'quadrum'),
    ).rejects.toThrow('permiso');
  });
  it('filtra SQL y no usa 000 como alcance total', async () => {
    await service.listarPendientesPorIdFols(['A'], user);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('OPENJSON(@1)'),
      ['["A"]', '["DF04","DF14"]'],
    );
    branches.mockResolvedValue({ accesoTotal: false, sucursales: [] });
    await expect(
      service.sucursales({ username: 'admin', suc: '000' } as never),
    ).rejects.toThrow('sucursal');
  });
  it('deniega el folio antes de consultar detalles, cliente o PAC',async()=>{
    jest.spyOn(service as any,'buildHeaderSelectSql').mockResolvedValueOnce('SELECT SUC FROM dbo.FAC_SVR_SHAP');
    query.mockResolvedValue([{SUC:'DF01'}]);
    await expect(service.validarFolio('X',user)).rejects.toThrow('Sucursal');
    expect(query).toHaveBeenCalledTimes(1);
    jest.restoreAllMocks();
  });
});
