import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA as ROUTE_PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ForbiddenException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { DatCmovController } from './dat-cmov.controller';

describe('DatCmovController', () => {
  const user = { sub: 17, roleId: 8, suc: 'DF01' } as any;
  const rows = [{ CLSM: 101, DESCRIPCION: 'Entrada' }];
  let service: { findAll: jest.Mock };
  let access: { getEffectiveCrudPermissions: jest.Mock };
  let controller: DatCmovController;

  it('keeps JWT on both GET routes, including legacy root', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, DatCmovController)).toContain(JwtAuthGuard);
    for (const [handler, path] of [[DatCmovController.prototype.findAll, '/'], [DatCmovController.prototype.findAllForFront, 'consulta/:front']] as const) {
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
      expect(Reflect.getMetadata(ROUTE_PATH_METADATA, handler)).toBe(path);
    }
  });

  beforeEach(() => {
    service = { findAll: jest.fn().mockResolvedValue(rows) };
    access = {
      getEffectiveCrudPermissions: jest
        .fn()
        .mockResolvedValue({ canRead: true }),
    };
    controller = new DatCmovController(service as any, access as any);
  });

  it('declares a contextual GET route for Front callers', () => {
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        DatCmovController.prototype.findAllForFront,
      ),
    ).toBe('consulta/:front');
  });

  it('allows read when the exact mapped Front/Backend has effective R', async () => {
    await expect(
      controller.findAllForFront(' dat_jaa_mb51 ', user),
    ).resolves.toBe(rows);

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAA_MB51',
      'dat-cmov',
      true,
    );
    expect(service.findAll).toHaveBeenCalledTimes(1);
  });

  it('denies before reading when effective R is missing', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });

    await expect(
      controller.findAllForFront('DAT_JAA_MB51', user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('rejects an unknown Front without querying permissions or catalog', async () => {
    await expect(
      controller.findAllForFront('DAT_JAA_MB52', user),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('preserves the legacy JWT route for existing callers', async () => {
    await expect(controller.findAll()).resolves.toBe(rows);

    expect(access.getEffectiveCrudPermissions).not.toHaveBeenCalled();
    expect(service.findAll).toHaveBeenCalledTimes(1);
  });
});
