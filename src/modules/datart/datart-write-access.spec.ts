import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { DatArtAccess } from './datart-access';
import { DatArtController } from './datart.controller';
import { DatArtService } from './datart.service';

describe('Control de escrituras DAT_ART', () => {
  const user = { sub: 5003, roleId: 12008, username: '5001', suc: 'DF01' } as any;
  const flags = { canRead: true, canCreate: false, canUpdate: true, canDelete: false };
  const api = { getEffectiveCrudPermissions: jest.fn().mockResolvedValue(flags), getUserBranchScope: jest.fn().mockResolvedValue({ accesoTotal: false, sucursales: ['DF01', 'DF04'] }) };
  const access = new DatArtAccess(api as any);
  const service = { create: jest.fn(), update: jest.fn().mockResolvedValue({ ok: true }), remove: jest.fn(), massiveUpload: jest.fn(), massivePreview: jest.fn() };
  const controller = new DatArtController(service as any, access);

  beforeEach(() => jest.clearAllMocks());

  it('permite actualización solo en sucursal asignada y rechaza alta y baja sin bandera', async () => {
    await expect(controller.update('DF04', 'A', '1', {}, user)).resolves.toEqual({ ok: true });
    await expect(controller.update('DF05', 'A', '1', {}, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.create({ SUC: 'DF01', ART: 'A', UPC: '1' }, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.remove('DF01', 'A', '1', user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.update).toHaveBeenCalledTimes(1);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('pasa alcance resuelto a carga masiva', async () => {
    await controller.massiveUpload({ file: true }, user);
    expect(service.massiveUpload).toHaveBeenCalledWith({ file: true }, user, ['DF01', 'DF04']);
  });

  it('previsualización exige lectura y actualización y transmite ambos alcances', async () => {
    api.getEffectiveCrudPermissions.mockResolvedValue(flags);
    await controller.massivePreview({ file: true }, user);
    expect(service.massivePreview).toHaveBeenCalledWith({ file: true }, ['DF01', 'DF04'], ['DF01', 'DF04']);
    service.massivePreview.mockClear();
    api.getEffectiveCrudPermissions.mockResolvedValue({ ...flags, canRead: false });
    await expect(controller.massivePreview({ file: true }, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.massivePreview).not.toHaveBeenCalled();
    api.getEffectiveCrudPermissions.mockResolvedValue({ ...flags, canUpdate: false });
    await expect(controller.massivePreview({ file: true }, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.massivePreview).not.toHaveBeenCalled();
    api.getEffectiveCrudPermissions.mockResolvedValue(flags);
  });

  it('resuelve CRUD de consumidor con Front explícito y conserva alcance sucursal', async () => {
    api.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    });

    await controller.create({ SUC: 'DF04', ART: 'A', UPC: '1' }, user, 'DAT_JAA_TRAS');
    await controller.update('DF04', 'A', '1', {}, user, 'DAT_JAA_TRAS');
    await controller.remove('DF04', 'A', '1', user, 'DAT_JAA_TRAS');
    await controller.massiveUpload({ file: true }, user, 'DAT_JAA_TRAS');

    expect(api.getEffectiveCrudPermissions).toHaveBeenCalledTimes(4);
    expect(api.getEffectiveCrudPermissions.mock.calls).toEqual([
      [user, 'DAT_JAA_TRAS', 'datart', true],
      [user, 'DAT_JAA_TRAS', 'datart', true],
      [user, 'DAT_JAA_TRAS', 'datart', true],
      [user, 'DAT_JAA_TRAS', 'datart', true],
    ]);
    expect(api.getUserBranchScope).toHaveBeenCalledTimes(4);
    expect(service.create).toHaveBeenCalledTimes(1);
    expect(service.update).toHaveBeenCalledTimes(1);
    expect(service.remove).toHaveBeenCalledTimes(1);
    expect(service.massiveUpload).toHaveBeenCalledWith({ file: true }, user, ['DF01', 'DF04']);
  });

  it('no exige R para baja ni actualización masiva, pero conserva Front y sucursal', async () => {
    api.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: false,
      canCreate: false,
      canUpdate: true,
      canDelete: true,
    });

    await controller.remove('DF04', 'A', '1', user, 'DAT_JAA_TRAS');
    await controller.massiveUpload({ file: true }, user, 'DAT_JAA_TRAS');

    expect(service.remove).toHaveBeenCalledTimes(1);
    expect(service.massiveUpload).toHaveBeenCalledWith({ file: true }, user, ['DF01', 'DF04']);
    expect(api.getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_JAA_TRAS', 'datart', true);
  });

  function excel(branches: string[]) {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['SUC', 'ART', 'UPC'], ...branches.map((suc) => [suc, 'A', '1'])]), 'Datos');
    return { originalname: 'articulos.xlsx', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) };
  }

  it('rechaza lote mixto antes de crear transacción o staging', async () => {
    const source = { createQueryRunner: jest.fn() };
    const actual = new DatArtService(source as any, {} as any, access);
    await expect(actual.massiveUpload(excel(['DF01', 'DF05']), user, ['DF01'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(source.createQueryRunner).not.toHaveBeenCalled();
  });

  it('no trunca sucursales largas antes de validar alcance', async () => {
    const source = { createQueryRunner: jest.fn() };
    const actual = new DatArtService(source as any, {} as any, access);
    await expect(actual.massiveUpload(excel(['DF01,DF04']), user, ['DF01'])).rejects.toBeInstanceOf(BadRequestException);
    expect(source.createQueryRunner).not.toHaveBeenCalled();
  });
});
