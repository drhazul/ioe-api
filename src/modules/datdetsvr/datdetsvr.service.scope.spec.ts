import { DatDetSvrService } from './datdetsvr.service';

describe('DatDetSvrService scope', () => {
  it('bloquea edición EXT de otra sucursal antes de consultar estado o guardar', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ ID: 7, CONT: 'C1', SUC: 'DF02', EXT: 0 }),
      save: jest.fn(),
      merge: jest.fn(),
    };
    const ctrlRepo = { findOne: jest.fn() };
    const access = {
      getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: ['DF01'] }),
    };
    const service = new DatDetSvrService(repo as any, ctrlRepo as any, access as any);
    await expect(service.update(7, { EXT: 1 } as any, { sub: 8, roleId: 2 } as any))
      .rejects.toThrow('Sin acceso a sucursal DF02');
    expect(ctrlRepo.findOne).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });
});
