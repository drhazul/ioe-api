import { DatContCtrlService } from './datcontctrl.service';
import { DatDetSvrEntity } from '../datdetsvr/datdetsvr.entity';

describe('borrado de control de conteo', () => {
  function setup(suc: string | null) {
    const manager = { findOne: jest.fn().mockResolvedValue({ TOKENREG: 'T', CONT: 'C', SUC: suc }),
      delete: jest.fn().mockResolvedValue({}), remove: jest.fn().mockResolvedValue({}) };
    const repo = { manager: { transaction: (action) => action(manager) } };
    const access = { getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: true, sucursales: [] }) };
    return { service: new DatContCtrlService(repo as any, {} as any, access as any), manager };
  }
  it('rechaza conteo sin sucursal antes de borrar', async () => {
    const { service, manager } = setup(null);
    await expect(service.remove('T', { sub: 1, roleId: 0 } as any)).rejects.toThrow('sin sucursal');
    expect(manager.delete).not.toHaveBeenCalled(); expect(manager.remove).not.toHaveBeenCalled();
  });
  it('elimina detalles de sucursal específica dentro de transacción', async () => {
    const { service, manager } = setup('DF01');
    await expect(service.remove('T', { sub: 1, roleId: 0 } as any)).resolves.toEqual({ deleted: true, TOKENREG: 'T' });
    expect(manager.delete).toHaveBeenCalledWith(DatDetSvrEntity, { CONT: 'C', SUC: 'DF01' });
    expect(manager.remove).toHaveBeenCalledTimes(1);
  });

  it('rechaza una sucursal fuera de USR_MOD_SUC al crear', async () => {
    const repo = { exist: jest.fn().mockResolvedValue(false), create: jest.fn(), save: jest.fn() };
    const access = { getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: ['DF01'] }) };
    const service = new DatContCtrlService(repo as any, {} as any, access as any);
    await expect(service.create({ TOKENREG: 'T', SUC: 'DF02' } as any, { sub: 7, roleId: 2 } as any))
      .rejects.toThrow('Sin acceso a sucursal DF02');
    expect(repo.save).not.toHaveBeenCalled();
  });
});
