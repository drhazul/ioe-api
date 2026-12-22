import { ForbiddenException } from '@nestjs/common';
import type { Response } from 'express';
import { AccessService } from '../access/access.service';
import type { JwtPayload } from '../auth/jwt.strategy';
import { MermasAutorizadasQueryDto } from './dto/mermas-autorizadas-query.dto';
import { OrdenesTrabajoController } from './ordenes-trabajo.controller';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

type RouteCall = (
  controller: OrdenesTrabajoController,
  response: Response,
) => Promise<unknown>;

const query = {} as MermasAutorizadasQueryDto;
const user = { sub: 100, roleId: 10 } as JwtPayload;
const routes: Array<[string, RouteCall]> = [
  ['listado', (controller) => controller.listMermasAutorizadas(query, user)],
  [
    'filtros',
    (controller) =>
      controller.listMermasAutorizadasFilterOptions(query, user),
  ],
  [
    'excel',
    (controller, response) =>
      controller.exportMermasAutorizadasExcel(query, user, response),
  ],
];

describe('Mermas Autorizadas CRUD read permission', () => {
  const access = {
    getEffectiveCrudPermissions: jest.fn(),
  };
  const service = {
    listMermasAutorizadas: jest.fn(),
    exportMermasAutorizadasExcel: jest.fn(),
  };
  const response = {
    set: jest.fn(),
    send: jest.fn(),
  } as unknown as Response;

  const controller = () =>
    new OrdenesTrabajoController(
      service as unknown as OrdenesTrabajoService,
      access as unknown as AccessService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    service.listMermasAutorizadas.mockResolvedValue({ items: [] });
    service.exportMermasAutorizadasExcel.mockResolvedValue(Buffer.from('xlsx'));
    response.set = jest.fn().mockReturnThis();
    response.send = jest.fn();
  });

  it.each(routes)('%s denies request without R before service access', async (_, call) => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });

    await expect(call(controller(), response)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_MERMA_AUTORIZADAS',
      'mermas-autorizadas',
      true,
    );
    expect(service.listMermasAutorizadas).not.toHaveBeenCalled();
    expect(service.exportMermasAutorizadasExcel).not.toHaveBeenCalled();
    expect(response.send).not.toHaveBeenCalled();
  });

  it('allows all three read endpoints when R is effective', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true });
    const instance = controller();

    await instance.listMermasAutorizadas(query, user);
    await instance.listMermasAutorizadasFilterOptions(query, user);
    await instance.exportMermasAutorizadasExcel(query, user, response);

    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledTimes(3);
    expect(service.listMermasAutorizadas).toHaveBeenNthCalledWith(
      1,
      query,
      user,
    );
    expect(service.listMermasAutorizadas).toHaveBeenNthCalledWith(
      2,
      query,
      user,
      true,
    );
    expect(service.exportMermasAutorizadasExcel).toHaveBeenCalledWith(
      query,
      user,
    );
    expect(response.send).toHaveBeenCalledWith(Buffer.from('xlsx'));
  });
});
