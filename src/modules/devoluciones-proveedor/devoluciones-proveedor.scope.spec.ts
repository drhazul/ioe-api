import { DevolucionesProveedorService } from './devoluciones-proveedor.service';

describe('DEV_PROVD alcance de documentos', () => {
  const user = { sub: 10, username: 'test', roleId: 2 } as never;
  const own = { SUC: 'DF24', PROVD: 42, ESTATUS: 'BORRADOR', DOC_OC: 'OC1', DOC_REC: null };
  const other = { ...own, SUC: 'DF01' };
  function fixture(branches = ['DF24']) {
    const query = jest.fn().mockResolvedValueOnce([{
      IDUSUARIO: 10, USERNAME: 'test', IDROL: 2, SUC: 'DF01', ROLE_CODE: 'INVJEF',
    }]);
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: branches }),
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true }),
    };
    const service = new DevolucionesProveedorService({ query } as never, access as never);
    return { query, access, service };
  }
  it.each(['findOne', 'solicitar', 'autorizar', 'recibir', 'listEvidenciasDocumento'] as const)(
    '%s valida cabecera antes de partidas, evidencia o procedimiento', async name => {
      const { query, service } = fixture();
      query.mockResolvedValueOnce([other]);
      await expect(service[name]('D', user)).rejects.toThrow('Sucursal no autorizada');
      expect(query).toHaveBeenCalledTimes(2);
    });
  it('filtra la lista por UMS aunque haya rol jefe', async () => {
    const { query, service } = fixture();
    query.mockResolvedValueOnce([{ total: 0 }]).mockResolvedValueOnce([]);
    await service.findAll({}, user);
    expect(query.mock.calls[1][0]).toContain('h.SUC IN (@0)');
    expect(query.mock.calls[1][1]).toContain('DF24');
  });
  it('niega filtro fuera de alcance', async () => {
    const { service } = fixture();
    await expect(service.findAll({ suc: 'DF01' }, user)).rejects.toThrow('Sucursal no autorizada');
  });
  it('no consolida envio con sucursal ajena', async () => {
    const { query, service } = fixture();
    query.mockResolvedValueOnce([own]).mockResolvedValueOnce([other]);
    await expect(service.consolidar({ documentos: ['D1', 'D2'] } as never, user)).rejects.toThrow('Sucursal no autorizada');
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('salida exige todos los documentos autorizados', async () => {
    const { query, service } = fixture();
    query.mockResolvedValueOnce([]);
    await expect(service.salidaFisica('E1', user)).rejects.toThrow('fuera del alcance');
    expect(query.mock.calls[1][0]).toContain('NOT EXISTS');
    expect(query.mock.calls[1][1]).toEqual(['E1', 'DF24']);
    expect(query).toHaveBeenCalledTimes(2);
  });
  it.each([{ docRec: 'R1' }, { docOc: '' }])('exige un origen efectivo tras PATCH %j', async dto => {
    const { query, service } = fixture();
    query.mockResolvedValueOnce([own]);
    await expect(service.update('D', dto, user)).rejects.toThrow('Indique una orden');
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('editar valida proveedor y sucursal de la cabecera existente', async () => {
    const { query, service } = fixture();
    query.mockResolvedValueOnce([own]).mockResolvedValueOnce([]);
    await expect(service.update('D', { docOc: 'OC2' }, user)).rejects.toThrow('no corresponde');
    expect(query.mock.calls[2][1]).toEqual(['OC2', 'DF24', 42]);
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('no permite alta sin lectura de recepcion', async () => {
    const { query, access, service } = fixture();
    access.getEffectiveCrudPermissions.mockResolvedValueOnce({ canRead: false });
    await expect(service.create({ suc: 'DF24', provd: 42, docRec: 'R1' } as never, user)).rejects.toThrow('Sin lectura');
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(expect.anything(), 'DAT_REC', 'recepciones', true);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('permite alta manual con ambos documentos vacios, dentro de sucursal autorizada', async () => {
    const { query, access, service } = fixture();
    query.mockResolvedValueOnce([{ DOC: 'DEV-MANUAL-1' }]);
    const findOne = jest.spyOn(service, 'findOne').mockResolvedValue({ DOC: 'DEV-MANUAL-1' } as never);

    await service.create({ suc: 'DF24', provd: 42, tipoDev: 1, docOc: '', docRec: '' } as never, user);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toContain('sp_dev_provd_crear');
    expect(query.mock.calls[1][1]).toEqual(['DF24', '002', 42, 1, null, null, null, 'test']);
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
    expect(findOne).toHaveBeenCalledWith('DEV-MANUAL-1', user);
  });
  it('rechaza alta manual con documentos vacios fuera de sucursal autorizada', async () => {
    const { query, service } = fixture();
    await expect(service.create({ suc: 'DF01', provd: 42, tipoDev: 1, docOc: '', docRec: '' } as never, user))
      .rejects.toThrow('Sucursal no autorizada');
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('mantiene validacion de origen, lectura y sucursal cuando se informa una OC', async () => {
    const { query, access, service } = fixture();
    query.mockResolvedValueOnce([{ NPED: 'OC1', ESTATUS: 'PROCESADO' }])
      .mockResolvedValueOnce([{ DOC: 'DEV-OC-1' }]);
    jest.spyOn(service, 'findOne').mockResolvedValue({ DOC: 'DEV-OC-1' } as never);

    await service.create({ suc: 'DF24', provd: 42, tipoDev: 1, docOc: 'OC1' } as never, user);

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 10, roleId: 2 }, 'DAT_ORD_COMP', 'sugeridos', true,
    );
    expect(query.mock.calls[1][1]).toEqual(['OC1', 'DF24', 42]);
    expect(query.mock.calls[2][0]).toContain('sp_dev_provd_crear');
  });
  it('mantiene validacion de origen, lectura y sucursal cuando se informa una recepcion', async () => {
    const { query, access, service } = fixture();
    query.mockResolvedValueOnce([{ DOCREC: 'REC1', ESTATUS_REC: 'CONTABILIZADO' }])
      .mockResolvedValueOnce([{ DOC: 'DEV-REC-1' }]);
    jest.spyOn(service, 'findOne').mockResolvedValue({ DOC: 'DEV-REC-1' } as never);

    await service.create({ suc: 'DF24', provd: 42, tipoDev: 1, docRec: 'REC1' } as never, user);

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 10, roleId: 2 }, 'DAT_REC', 'recepciones', true,
    );
    expect(query.mock.calls[1][1]).toEqual(['REC1', 'DF24', 42]);
    expect(query.mock.calls[2][0]).toContain('sp_dev_provd_crear');
  });
  it('rechaza alta con OC y recepcion informadas simultaneamente', async () => {
    const { query, access, service } = fixture();
    await expect(service.create({ suc: 'DF24', provd: 42, docOc: 'OC1', docRec: 'REC1' } as never, user))
      .rejects.toThrow('Indique una orden de compra o una recepción');
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('rechaza orden con alcance de origen distinto', async () => {
    const { access, service } = fixture();
    access.getUserBranchScope.mockResolvedValueOnce({ accesoTotal: false, sucursales: ['DF24'] })
      .mockResolvedValueOnce({ accesoTotal: false, sucursales: ['DF04'] });
    await expect(service.create({ suc: 'DF24', provd: 42, docOc: 'OC1' } as never, user)).rejects.toThrow('Sucursal no autorizada');
  });
});
