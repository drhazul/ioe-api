import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DatSucController } from './dat-suc.controller';
import { DatSucService } from './dat-suc.service';
import { AccessService } from '../access/access.service';

describe('DatSucController', () => {
  let controller: DatSucController;
  let access: { getEffectiveCrudPermissions: jest.Mock; getUserBranchScope: jest.Mock };
  let service: { findAll: jest.Mock };

  beforeEach(async () => {
    access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true }),
      getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: ['DF01'] }),
    };
    service = {
      findAll: jest.fn().mockResolvedValue([
        { SUC: 'DF01', DESC: 'Centro', ENCAR: 'X', ZONA: 'N', RFC: 'A', IVA_INTEGRADO: 1, DIRECCION: 'privada' },
        { SUC: 'DF02', DESC: 'Norte', ENCAR: 'Y', ZONA: 'N', RFC: 'B', IVA_INTEGRADO: 0, DIRECCION: 'privada' },
      ]),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DatSucController],
      providers: [
        { provide: AccessService, useValue: access },
        { provide: DatSucService, useValue: service },
      ],
    }).compile();

    controller = module.get<DatSucController>(DatSucController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('uses caller Front R and filters selector rows by UMS', async () => {
    const result = await controller.findForFront(
      { sub: 11, roleId: 5, suc: 'DF02', username: 'u' } as any,
      'DAT_JAA_CAT',
    );

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 11, roleId: 5, suc: 'DF02', username: 'u' },
      'DAT_JAA_CAT',
      'jrq',
      true,
    );
    expect(access.getUserBranchScope).toHaveBeenCalledWith(
      { sub: 11, roleId: 5, suc: 'DF02', username: 'u' },
      'DAT_JAA_CAT',
    );
    expect(result).toEqual([
      { SUC: 'DF01', DESC: 'Centro', ENCAR: 'X', ZONA: 'N', RFC: 'A', IVA_INTEGRADO: 1 },
    ]);
  });

  it('uses home sucursal when caller Front has no explicit UMS rows', async () => {
    access.getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: [] });
    const result = await controller.findForFront(
      { sub: 11, roleId: 5, suc: 'DF02', username: 'u' } as any,
      'DAT_JAA_CAT',
    );
    expect(result).toEqual([
      { SUC: 'DF02', DESC: 'Norte', ENCAR: 'Y', ZONA: 'N', RFC: 'B', IVA_INTEGRADO: 0 },
    ]);
  });

  it('denies caller Front without effective R before reading branch data', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
    await expect(
      controller.findForFront({ sub: 11, roleId: 5 } as any, 'DAT_JAA_CAT'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('denies Front without canonical Backend relation', async () => {
    await expect(
      controller.findForFront({ sub: 11, roleId: 5 } as any, 'NO_FRONT'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
  });

  it('does not turn invalid or empty UMS/home scope into global branch access', async () => {
    access.getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: ['000'] });
    await expect(
      controller.findForFront({ sub: 11, roleId: 5, suc: '000' } as any, 'DAT_JAA_CAT'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
