import { MeService } from './me.service';

describe('módulos front efectivos', () => {
  it('consulta únicamente módulos de grupos activos', async () => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const service = new MeService(
      { createQueryBuilder: () => qb } as any,
      { find: jest.fn().mockResolvedValue([{ IDGRUPMOD_FRONT: 5, ACTIVO: true }]) } as any,
      {} as any,
      {} as any,
      {} as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
    );
    const result = await service.getRoleDatmodulos(123, 15011);
    expect(qb.innerJoin).toHaveBeenCalledWith('gfm.GRUPO', 'grupo', 'grupo.ACTIVO = 1');
    expect(qb.andWhere).toHaveBeenCalledWith('gfm.IDGRUPMOD_FRONT IN (:...ids)', { ids: [5] });
    expect(result.modulos).toEqual([]);
  });

  it.each([15011, 0])('prioriza grupos individuales sobre el rol %i', async (roleId) => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(), innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const roles = { find: jest.fn().mockResolvedValue([{ IDGRUPMOD_FRONT: 5 }]) };
    const users = { find: jest.fn().mockResolvedValue([{ IDGRUPMOD_FRONT: 9 }]) };
    const service = new MeService({ createQueryBuilder: () => qb } as any, roles as any, {} as any, {} as any, {} as any, users as any);
    const result = await service.getRoleDatmodulos(123, roleId);
    expect(result.accesoTotal).toBe(false);
    expect(roles.find).not.toHaveBeenCalled();
    expect(qb.andWhere).toHaveBeenCalledWith('gfm.IDGRUPMOD_FRONT IN (:...ids)', { ids: [9] });
  });

  it('conserva acceso total front por grupo cero', async () => {
    const catalog = { find: jest.fn().mockResolvedValue([{ CODIGO: 'MOD_VENTAS', NOMBRE: 'Ventas', ACTIVO: true }]) };
    const service = new MeService({} as any, { find: jest.fn().mockResolvedValue([{ IDGRUPMOD_FRONT: 0 }]) } as any, {} as any, {} as any, catalog as any, { find: jest.fn().mockResolvedValue([]) } as any);
    const result = await service.getRoleDatmodulos(123, 15011);
    expect(result.accesoTotal).toBe(true);
    expect(result.modulos.map((m) => m.codigo)).toEqual(['MOD_VENTAS']);
    expect(catalog.find).toHaveBeenCalledWith({ where: { ACTIVO: true } });
  });
});
