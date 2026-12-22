import { ForbiddenException } from '@nestjs/common';
import { SugeridosService } from './sugeridos.service';

describe('identidad para sugeridos', () => {
  it.each([
    [0, '', true],
    [2, '', true],
    [13008, 'INVJEF', true],
    [13008, 'JEFE_INVENTARIOS', true],
    [13008, 'OTRO', false],
  ] as const)('expone capacidad de jefatura en lista y detalle %i %s', async (roleId, code, expected) => {
    const query = jest.fn().mockImplementation(async (sql: string) =>
      sql.includes('dbo.ROL') ? [{ CODIGO: code }] : [{ NPED: 'OC1', SUC: 'DF01' }],
    );
    const service = new SugeridosService({ query } as never, {
      getUserBranchScope: async () => ({ accesoTotal: true, sucursales: [] }),
    } as never);
    const user = { sub: 5, username: 'TEST', roleId } as never;
    expect((await service.findAll({}, user)).items[0].inventoryChief).toBe(expected);
    expect((await service.findOne('OC1', user)).inventoryChief).toBe(expected);
  });
  it.each([undefined, null, '', '  '])('rechaza rol ausente o vacío %p', async roleId => {
    const query = jest.fn();
    const service = new SugeridosService({ query } as never, { getUserBranchScope: async () => ({ accesoTotal: false, sucursales: [] }) } as never);
    await expect(service.findAll({}, { sub: 5, username: 'TEST', roleId } as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });
  it('conserva alias de rol explícito', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new SugeridosService({ query } as never, { getUserBranchScope: async () => ({ accesoTotal: false, sucursales: [] }) } as never);
    const context = await (service as any).resolveUserContext({ sub: 5, username: 'TEST', idRol: 13008 });
    expect(context.roleId).toBe(13008);
    expect(context.isAdmin).toBe(false);
  });
});
