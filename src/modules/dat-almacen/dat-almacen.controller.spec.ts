import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA as ROUTE_PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ForbiddenException } from '@nestjs/common';
import { DatAlmacenController } from './dat-almacen.controller';

describe('DatAlmacenController', () => {
  const rows = [
    { ALMACEN: '001', DESCRIPCION: 'Principal', ACTIVO: true, FCNR: null },
  ];
  const user = { idUsuario: 7, roleId: 3, suc: 'DF01' } as any;
  let service: { findAll: jest.Mock };
  let access: { resolve: jest.Mock };
  let controller: DatAlmacenController;

  it('keeps JWT on both GET routes, including legacy root', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, DatAlmacenController)).toContain(JwtAuthGuard);
    for (const [handler, path] of [[DatAlmacenController.prototype.findAll, '/'], [DatAlmacenController.prototype.findAllForFront, 'consulta/:front']] as const) {
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
      expect(Reflect.getMetadata(ROUTE_PATH_METADATA, handler)).toBe(path);
    }
  });

  beforeEach(() => {
    service = { findAll: jest.fn().mockResolvedValue(rows) };
    access = { resolve: jest.fn().mockResolvedValue(['DF01']) };
    controller = new DatAlmacenController(service as any, access as any);
  });

  it('keeps the authenticated legacy catalog endpoint unchanged', async () => {
    await expect(controller.findAll()).resolves.toEqual(rows);
    expect(service.findAll).toHaveBeenCalledTimes(1);
    expect(access.resolve).not.toHaveBeenCalled();
  });

  it.each([
    ['DAT_JAA_MB51', 'datmb51'],
    ['DAT_JAA_MB52', 'datmb52'],
  ] as const)('checks existing Front R and scope for %s', async (front, backend) => {
    await expect(controller.findAllForFront(front, user)).resolves.toEqual(rows);
    expect(access.resolve).toHaveBeenCalledWith(user, backend);
    expect(service.findAll).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported Front codes before reading the catalog', async () => {
    await expect(controller.findAllForFront('DAT_JAA_ALM', user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(access.resolve).not.toHaveBeenCalled();
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('propagates Front permission or branch-scope denial', async () => {
    access.resolve.mockRejectedValue(new ForbiddenException('Sin sucursales autorizadas.'));
    await expect(controller.findAllForFront('DAT_JAA_MB51', user)).rejects.toThrow(
      'Sin sucursales autorizadas.',
    );
    expect(service.findAll).not.toHaveBeenCalled();
  });
});
