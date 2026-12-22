import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { SugeridosService } from './sugeridos.service';

describe('entrega de orden de compra', () => {
  const actor = { sub: 2, roleId: 1, username: 'operador', suc: 'DF01' } as any;
  function setup(branch: string) {
    const db = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ CODIGO: 'TEST' }])
        .mockResolvedValueOnce([{ NPED: 'OC1', SUC: branch }]),
    };
    const access = {
      getUserBranchScope: jest
        .fn()
        .mockResolvedValue({ accesoTotal: false, sucursales: ['DF04'] }),
    };
    return {
      db,
      access,
      service: new SugeridosService(db as any, access as any),
    };
  }
  it('valida sucursal de la orden antes de consultar dirección', async () => {
    const { db, access, service } = setup('DF01');
    await expect(service.delivery('OC1', actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(access.getUserBranchScope).toHaveBeenCalledWith(
      expect.anything(),
      'DAT_ORD_COMP',
    );
    expect(db.query).toHaveBeenCalledTimes(2);
  });
  it('consulta solo el destino de la orden autorizada', async () => {
    const { db, service } = setup('DF04');
    db.query.mockResolvedValueOnce([{ SUC: 'DF04', DIRECCION: 'entrega' }]);
    await expect(service.delivery('OC1', actor)).resolves.toMatchObject({
      SUC: 'DF04',
    });
    expect(db.query).toHaveBeenLastCalledWith(
      expect.stringContaining('h.SUC = @1'),
      ['OC1', 'DF04'],
    );
  });
  it('rechaza si cambió la sucursal', async () => {
    const { db, service } = setup('DF04');
    db.query.mockResolvedValueOnce([]);
    await expect(service.delivery('OC1', actor)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
