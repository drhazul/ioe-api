import { ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { DatContCapService } from './datcontcap.service';
import { In } from 'typeorm';

describe('alcance por sucursal de capturas', () => {
  const user = { sub: 9, roleId: 1, username: 'usuario', suc: '000' } as never;
  const rows = [{ SUC: 'DF01', CONT: 'C1', ESTA: 'CAPTURA' }, { SUC: 'DF02', CONT: 'C1', ESTA: 'CAPTURA' }];
  const setup = (total = false, branches = ['DF01', 'DF02']) => {
    const dataSource = { query: jest.fn().mockResolvedValue([]) };
    const controls = { find: jest.fn().mockResolvedValue(rows) };
    const assignments = { find: jest.fn().mockResolvedValue(branches.map(SUC => ({ SUC }))) };
    const access = { hasExplicitFrontTotal: jest.fn().mockResolvedValue(total) };
    const service = new DatContCapService(dataSource as never, {} as never, controls as never, {} as never, {} as never, assignments as never, access as never);
    return { service, dataSource, assignments, controls };
  };
  it('filtra listado por asignaciones aun con sucursal 000 y rol 1', async () => {
    const { service, dataSource, assignments } = setup();
    await service.conteosDisponibles(user);
    expect(assignments.find).toHaveBeenCalledWith({ where: { MODULO: 'DAT_CONT_CAPTURA', USUARIO: 'usuario', ACTIVO: true } });
    expect(dataSource.query).toHaveBeenCalledWith(expect.stringContaining('SUC IN (@0,@1)'), ['DF01', 'DF02']);
  });
  it('deniega sucursal ajena y exige sucursal cuando conteo es ambiguo', async () => {
    const { service, controls } = setup();
    await expect((service as any).resolveConteo('C1', user, 'DF99')).rejects.toBeInstanceOf(ForbiddenException);
    await expect((service as any).resolveConteo('C1', user)).rejects.toBeInstanceOf(ConflictException);
    expect(controls.find).toHaveBeenLastCalledWith({ where: { CONT: 'C1', SUC: In(['DF01', 'DF02']) } });
    await expect((service as any).resolveConteo('C1', user, 'DF02')).resolves.toMatchObject({ suc: 'DF02' });
    expect(controls.find).toHaveBeenLastCalledWith({ where: { CONT: 'C1', SUC: 'DF02' } });
  });
  it('permite alcance general solo con grupo total y sin asignaciones devuelve lista vacía', async () => {
    const all = setup(true, []);
    await all.service.conteosDisponibles(user);
    expect(all.dataSource.query).toHaveBeenCalledWith(expect.not.stringContaining('SUC IN'), []);
    const none = setup(false, []);
    await expect(none.service.conteosDisponibles(user)).resolves.toEqual([]);
    expect(none.dataSource.query).not.toHaveBeenCalled();
    await expect((none.service as any).resolveConteo('C1', user)).rejects.toThrow();
    expect(none.controls.find).not.toHaveBeenCalled();
  });
  it('rechaza claims malformados antes de consultar asignaciones', async () => {
    const { service, assignments } = setup();
    for (const invalid of [
      { sub: 9, roleId: null, username: 'usuario' },
      { sub: 9, roleId: ' ', username: 'usuario' },
      { sub: 9, roleId: false, username: 'usuario' },
      { sub: true, roleId: 1, username: 'usuario' },
      { sub: [], roleId: 1, username: 'usuario' },
      { sub: 9, roleId: 1, username: {} },
    ]) {
      await expect(service.conteosDisponibles(invalid as never)).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(assignments.find).not.toHaveBeenCalled();
  });
});
