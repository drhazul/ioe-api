import { ForbiddenException } from '@nestjs/common';
import { alcancePv } from '../pvctrfolasvr/alcance-pv';
import { PvCtrFolFormService } from './pvctrfolform.service';

jest.mock('../pvctrfolasvr/alcance-pv', () => ({ alcancePv: jest.fn() }));

describe('PvCtrFolFormService: alcance', () => {
  const user = { sub: 1, roleId: 1, username: 'opv', suc: 'DF01' } as any;
  let repo: any;
  let service: any;
  const scope = {
    accesoTotal: false,
    sucursales: ['DF01'],
    suc: 'DF01',
    opv: 'opv',
    canCreate: true,
    canUpdate: true,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    repo = {
      findOne: jest.fn(),
      query: jest.fn(),
      manager: { transaction: jest.fn() },
    };
    service = new (PvCtrFolFormService as any)(repo, {});
    (alcancePv as jest.Mock).mockResolvedValue(scope);
  });

  it.each([
    ['lectura', 'canRead', (s: any) => s.findOne('1', user)],
    [
      'creación',
      'canCreate',
      (s: any) => s.create({ IDF: '1', IDFOL: '2' }, user),
    ],
    [
      'actualización',
      'canUpdate',
      (s: any) => s.update('1', { FORM: 'A' }, user),
    ],
    ['eliminación', 'canDelete', (s: any) => s.remove('1', user)],
  ])('rechaza %s antes de SQL', async (_name, action, invoke) => {
    (alcancePv as jest.Mock).mockRejectedValue(new ForbiddenException());
    await expect(invoke(service)).rejects.toBeInstanceOf(ForbiddenException);
    expect(alcancePv).toHaveBeenCalledWith(
      expect.anything(),
      user,
      expect.any(String),
      action,
      expect.any(String),
    );
    expect(repo.findOne).not.toHaveBeenCalled();
    expect(repo.query).not.toHaveBeenCalled();
    expect(repo.manager.transaction).not.toHaveBeenCalled();
  });

  it('permite leer detalle de sucursal autorizada', async () => {
    const row = { IDF: '1', IDFOL: '2' };
    repo.findOne.mockResolvedValue(row);
    repo.query.mockResolvedValue([
      { SUC: 'DF01', AUT: 'CP', ESTA: 'PENDIENTE' },
    ]);
    await expect(service.findOne('1', user)).resolves.toEqual(row);
  });

  it('rechaza detalle de sucursal ajena', async () => {
    repo.findOne.mockResolvedValue({ IDF: '1', IDFOL: '2' });
    repo.query.mockResolvedValue([
      { SUC: 'DF01', AUT: 'CP', ESTA: 'PENDIENTE' },
    ]);
    (alcancePv as jest.Mock).mockResolvedValue({
      ...scope,
      sucursales: ['OTRA'],
      suc: 'OTRA',
    });
    await expect(service.findOne('1', user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('rechaza cambio de folio sin consultar destino', async () => {
    repo.manager.transaction.mockImplementation((_level: string, run: any) =>
      run({ getRepository: () => repo }),
    );
    repo.findOne.mockResolvedValue({ IDF: '1', IDFOL: '2' });
    repo.query.mockResolvedValue([
      { SUC: 'DF01', AUT: 'CP', ESTA: 'PENDIENTE' },
    ]);
    repo.save = jest.fn();
    await expect(
      service.update('1', { IDFOL: '3' }, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.query.mock.calls.length).toBeLessThanOrEqual(1);
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('impide alta sobre cotización cerrada', async () => {
    repo.manager.transaction.mockImplementation((_level: string, run: any) =>
      run({ getRepository: () => repo }),
    );
    repo.query.mockResolvedValue([
      { SUC: 'DF01', folioSuc: 'DF01', AUT: 'CP', ESTA: 'CERRADO' },
    ]);
    repo.insert = jest.fn();
    await expect(
      service.create({ IDF: '1', IDFOL: '2' }, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.insert).not.toHaveBeenCalled();
  });
});
