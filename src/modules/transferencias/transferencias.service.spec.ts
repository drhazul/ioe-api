import { DataSource } from 'typeorm';
import { TransferenciasService } from './transferencias.service';

describe('TransferenciasService', () => {
  const user = {
    sub: 10,
    username: 'UJEFEINV',
    suc: 'DF01',
    roleId: 2,
  } as never;

  const scope = (sucursales: string[], accesoTotal = false) => ({
    getUserBranchScope: jest.fn().mockResolvedValue({ sucursales, accesoTotal }),
  } as never);

  it.each([true, false])('reportes para rol ordinario con acceso total %s', async total => {
    const query = jest.fn().mockResolvedValueOnce([{ CODIGO: 'OTRO' }])
      .mockResolvedValueOnce([{ SUC: 'DF01' }]);
    const service = new TransferenciasService({ query } as unknown as DataSource, scope(['DF01'], total));
    const result = service.catalogSucursales({ sub: 8, username: 'TEST', roleId: 99888 } as never, true);
    if (total) await expect(result).resolves.toEqual(['DF01']);
    else await expect(result).rejects.toThrow('Accion reservada a jefe de inventarios.');
  });

  function setup() {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ CODIGO: 'INVJEF', NOMBRE: 'JEFE' }])
      .mockResolvedValueOnce([{ total: 0 }])
      .mockResolvedValueOnce([]);
    const service = new TransferenciasService({
      query,
    } as unknown as DataSource, scope([], true));
    return { service, query };
  }

  it.each([undefined, null, '', '  '])('rechaza rol ausente o vacío %p', async roleId => {
    const query = jest.fn();
    const service = new TransferenciasService({ query } as unknown as DataSource, scope([], true));
    await expect(service.findAll({}, { sub: 5, username: 'TEST', roleId } as never)).rejects.toThrow('Token de usuario invalido');
    expect(query).not.toHaveBeenCalled();
  });

  it('muestra PENDIENTE y BORRADOR en la cola general del jefe', async () => {
    const { service, query } = setup();

    await service.findAll({}, user);

    const countParams = query.mock.calls[1][1] as string[];
    expect(countParams).toContain('PENDIENTE');
    expect(countParams).toContain('BORRADOR');
  });

  it.each([
    ['documento', { doc: '350000443' }],
    ['usuario', { usuario: 'UDF01JA04' }],
    ['fecha', { from: '2026-10-05', to: '2026-10-05' }],
    ['sucursal', { suc: 'DF04' }],
  ])('conserva BORRADOR cuando el jefe filtra por %s', async (_, filters) => {
    const { service, query } = setup();

    await service.findAll(filters, user);

    const countParams = query.mock.calls[1][1] as string[];
    expect(countParams).toEqual(
      expect.arrayContaining(['PENDIENTE', 'BORRADOR']),
    );
  });

  it('permite con acceso total encontrar un borrador de otra sucursal por documento', async () => {
    const { service, query } = setup();

    await service.findAll({ doc: '350000445' }, user);

    const countSql = query.mock.calls[1][0] as string;
    const countParams = query.mock.calls[1][1] as string[];
    expect(countSql).not.toContain('USR_MOD_SUC');
    expect(countParams).toEqual(
      expect.arrayContaining(['%350000445%', 'PENDIENTE', 'BORRADOR']),
    );
  });

  it('aplica la sucursal seleccionada sin recortar el acceso total explicito', async () => {
    const { service, query } = setup();

    await service.findAll({ suc: 'df04' }, user);

    const countSql = query.mock.calls[1][0] as string;
    const countParams = query.mock.calls[1][1] as string[];
    expect(countSql).toContain('h.SUC_ENT');
    expect(countSql).toContain('h.SUC_SAL');
    expect(countParams).toEqual(
      expect.arrayContaining(['DF04', 'PENDIENTE', 'BORRADOR']),
    );
  });
  it.each(['DF04', 'DF99'])('combina filtro %s con alcance asignado del usuario', async (suc) => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ CODIGO: 'ENC_SUCURSAL', NOMBRE: 'ENCARGADO' }])
      .mockResolvedValueOnce([{ total: 0 }])
      .mockResolvedValueOnce([]);
    const service = new TransferenciasService({ query } as unknown as DataSource, scope(['DF04']));
    await service.findAll({ suc }, { sub: 20, username: 'USUARIO', suc: 'DF04', roleId: 13008 } as never);
    const [sql, params] = query.mock.calls[1] as [string, string[]];
    expect(sql).toContain('IN (@0)');
    expect(sql).toContain('= @1 OR');
    expect(params.slice(0, 2)).toEqual(['DF04', suc]);
  });
  it('rechaza origen con inventario compartido antes de crear documento', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ CODIGO: 'INVJEF', NOMBRE: 'JEFE' }]);
    const service = new TransferenciasService({
      query,
    } as unknown as DataSource, scope([], true));
    await expect(
      service.create(
        { sucEnt: 'DF24', sucSal: 'DF02', mtv: '1' } as never,
        user,
      ),
    ).rejects.toThrow('comparte inventario');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rechaza origen y destino con el mismo inventario', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ CODIGO: 'INVJEF', NOMBRE: 'JEFE' }]);
    const service = new TransferenciasService({
      query,
    } as unknown as DataSource, scope([], true));
    await expect(
      service.create(
        { sucEnt: 'DF02', sucSal: 'DF01', mtv: '1' } as never,
        user,
      ),
    ).rejects.toThrow('compartir inventario');
    expect(query).toHaveBeenCalledTimes(1);
  });

  function restricted(estatus = 'PREPARACION', sucursales = ['DF04']) {
    const query = jest.fn()
      .mockResolvedValueOnce([{ CODIGO: 'INVJEF' }])
      .mockResolvedValueOnce([{ DOC: 'D', ESTATUS: estatus, SUC_ENT: 'DF24', SUC_SAL: 'DF04' }]);
    const access = scope(sucursales);
    const service = new TransferenciasService({ query } as unknown as DataSource, access);
    return { service, query, access };
  }

  it.each(['BORRADOR', 'TRANSITO', 'REVISANDO'])('origen sin destino no lee %s', async estatus => {
    const { service, query } = restricted(estatus);
    await expect(service.findOne('D', user)).rejects.toThrow('solicitante');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('reporte verifica su propio modulo antes de cargar detalle', async () => {
    const { service, query, access } = restricted('PENDIENTE', ['DF05']);
    await expect(service.reporteDetalle('D', user)).rejects.toThrow('fuera de sucursales');
    expect((access as { getUserBranchScope: jest.Mock }).getUserBranchScope)
      .toHaveBeenCalledWith(expect.anything(), 'DAT_REP_TRAN');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('jefe sin origen no consulta evidencia ni ejecuta SP', async () => {
    const { service, query } = restricted('PREPARACION', ['DF24']);
    await expect(service.transito('D', {}, user)).rejects.toThrow('No autorizado');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('confirma salida sin releer detalle fuera del alcance', async () => {
    const { service, query } = restricted();
    query.mockResolvedValueOnce([{ ID: 1 }]).mockResolvedValueOnce([]);
    await expect(service.transito('D', {}, user)).resolves.toEqual({
      doc: 'D', estatus: 'TRANSITO', fueraDeAlcance: true,
    });
    expect(query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls[3][0]).toContain('EXEC dbo.sp_trans_transito');
  });

  it('asignaciones sustituyen sucursal propia incluso para jefe', async () => {
    const { service, query } = restricted();
    await expect(service.create({ sucSal: 'DF24' } as never, user)).rejects.toThrow('No autorizado');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('no permite crear transferencia desde un origen sin asignación', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ CODIGO: 'INVJEF' }]);
    const service = new TransferenciasService(
      { query } as unknown as DataSource,
      scope(['DF24']),
    );

    await expect(
      service.create({ sucEnt: 'DF24', sucSal: 'DF04', mtv: '1' } as never, user),
    ).rejects.toThrow('No autorizado para la sucursal DF04');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('filtra el catálogo de orígenes por UMS exacta y conserva exclusión de inventario compartido', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ CODIGO: 'INVJEF' }])
      .mockResolvedValueOnce([
        { SUC: 'DF01' },
        { SUC: 'DF02' },
        { SUC: 'DF04' },
        { SUC: 'DF05' },
      ]);
    const service = new TransferenciasService(
      { query } as unknown as DataSource,
      scope(['DF04', 'DF05']),
    );

    await expect(service.catalogSucursalesOrigen(user, 'DF05')).resolves.toEqual(['DF04']);
  });

  it('no consulta existencias si falta asignación para origen o destino', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ CODIGO: 'INVJEF' }]);
    const service = new TransferenciasService(
      { query } as unknown as DataSource,
      scope(['DF24']),
    );

    await expect(
      service.catalogArticulos({ sucSal: 'DF04', sucEnt: 'DF24' } as never, user),
    ).rejects.toThrow('No autorizado para la sucursal DF04');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('no permite cambiar origen de borrador a sucursal no asignada', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ CODIGO: 'INVJEF' }])
      .mockResolvedValueOnce([
        { DOC: 'D', ESTATUS: 'BORRADOR', SUC_ENT: 'DF24', SUC_SAL: 'DF01' },
      ]);
    const service = new TransferenciasService(
      { query } as unknown as DataSource,
      scope(['DF24']),
    );

    await expect(
      service.update('D', { sucSal: 'DF05' } as never, user),
    ).rejects.toThrow('No autorizado para la sucursal DF05');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('000 y nombre ADMIN no conceden alcance', async () => {
    const { service, query } = restricted('PENDIENTE', []);
    await expect(service.catalogSucursales({ sub: 15, username: 'ADMIN', roleId: 1, suc: '000' } as never))
      .rejects.toThrow('sin sucursal autorizada');
    expect(query).not.toHaveBeenCalled();
  });
});
