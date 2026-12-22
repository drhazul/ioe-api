import { DataSource } from 'typeorm';
import { RecepcionesService } from './recepciones.service';

describe('RecepcionesService', () => {
  function scope(sucursales: string[] = [], accesoTotal = false) {
    return { getUserBranchScope: jest.fn().mockResolvedValue({ sucursales, accesoTotal }) };
  }
  it.each([undefined, null, '', ' ', 'invalido', 1.5])(
    'rechaza rol ausente o inválido %s antes de conceder alcance administrativo',
    async (roleId) => {
      const query = jest.fn().mockResolvedValue([]);
      const service = new RecepcionesService({ query } as unknown as DataSource, scope() as never);
      await expect(service.catalogSucursales({ username: 'test', roleId } as never))
        .rejects.toThrow('Usuario sin rol válido.');
      expect(query).toHaveBeenCalledTimes(1);
    },
  );

  it('mantiene rol cero explícito y rol obtenido de base', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ IDROL: 0, IDUSUARIO: 7, USERNAME: 'test' }]).mockResolvedValueOnce([{ SUC: 'DF01' }]);
    const service = new RecepcionesService({ query } as unknown as DataSource, scope([], true) as never);
    await expect(service.catalogSucursales({ username: 'test' } as never)).resolves.toEqual([{ SUC: 'DF01' }]);
  });

  it('excluye PARCIAL y CONTABILIZADO de Pedidos pendientes del jefe', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        {
          IDUSUARIO: 10,
          USERNAME: 'UJEFEINV',
          SUC: 'DF01',
          IDROL: 2,
          ROLE_CODE: 'INVJEF',
          ROLE_NAME: 'JEFE DE INVENTARIOS',
        },
      ])
      .mockResolvedValueOnce([{ total: 0 }])
      .mockResolvedValueOnce([]);
    const service = new RecepcionesService({
      query,
    } as unknown as DataSource, scope() as never);

    await service.findAll({ suc: 'DF01' }, {
      sub: 10,
      username: 'UJEFEINV',
      suc: 'DF01',
      roleId: 2,
    } as never);

    const countSql = query.mock.calls[1][0] as string;
    expect(countSql).toContain("IN ('PROCESADO', 'VALIDADO', 'RECHAZADO')");
    expect(countSql).not.toContain("'PARCIAL'");
    expect(countSql).not.toContain("'CONTABILIZADO'");
  });

  function fixture(roleId: number, assigned: string[], total = false) {
    const actor = { sub: 10, username: 'test', roleId, suc: 'DF01' } as never;
    const query = jest.fn().mockResolvedValueOnce([{
      IDUSUARIO: 10, USERNAME: 'test', SUC: 'DF01', IDROL: roleId,
      ROLE_CODE: roleId === 2 ? 'INVJEF' : '',
    }]).mockResolvedValue([]);
    const access = scope(assigned, total);
    const service = new RecepcionesService({ query } as unknown as DataSource, access as never);
    return { actor, query, access, service };
  }

  it.each([0, 1, 2, 13008])('rol %s respeta asignaciones en catalogo', async role => {
    const { actor, service, access } = fixture(role, ['DF24', '000']);
    await expect(service.catalogSucursales(actor)).resolves.toEqual([{ SUC: 'DF24', NOMBRE: 'DF24' }]);
    expect(access.getUserBranchScope).toHaveBeenCalledWith(expect.objectContaining({ sub: 10 }), 'DAT_REC');
  });

  it('sin asignaciones conserva sucursal propia', async () => {
    const { actor, service } = fixture(2, []);
    await expect(service.catalogSucursales(actor)).resolves.toEqual([{ SUC: 'DF01', NOMBRE: 'DF01' }]);
  });

  it('encargado puede consultar asignada sin ampliar estados', async () => {
    const { actor, query, service } = fixture(13008, ['DF24']);
    await service.findAll({ suc: 'DF24' }, actor);
    expect(query.mock.calls[1][0]).toContain("= 'PROCESADO'");
    expect(query.mock.calls[1][1]).toContain('DF24');
  });

  it.each(['findAll', 'historial', 'indicadores'] as const)('jefe no obtiene sucursal ajena en %s', async key => {
    const { actor, service, query } = fixture(2, ['DF24']);
    await expect(service[key]({ suc: 'DF01' }, actor)).rejects.toThrow('No autorizado');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('detalle compartido exige sucursal del documento antes de leer partidas', async () => {
    const { actor, service, query } = fixture(2, ['DF24']);
    query.mockResolvedValueOnce([{ SUC: 'DF01' }]);
    await expect(service.findDocumento('D', actor)).rejects.toThrow('No autorizado');
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('total no incluye sucursal general 000', async () => {
    const { actor, service } = fixture(0, [], true);
    await expect(service.indicadores({ suc: '000' }, actor)).rejects.toThrow('No autorizado');
  });
});
