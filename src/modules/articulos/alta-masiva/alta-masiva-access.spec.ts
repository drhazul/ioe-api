import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { DatArtAccess } from '../../datart/datart-access';
import { AltaMasivaController } from './alta-masiva.controller';
import { AltaMasivaService } from './alta-masiva.service';

describe('Alta masiva: permisos y sucursal', () => {
  const user = { sub: 1, roleId: 2, username: 'test', suc: 'DF01' } as any;
  const api = { getEffectiveCrudPermissions: jest.fn(), getUserBranchScope: jest.fn() };
  const access = new DatArtAccess(api as any);
  const operations = { upload: jest.fn(), preview: jest.fn(), validate: jest.fn(), commit: jest.fn() };
  const controller = new AltaMasivaController(operations as any, access);
  beforeEach(() => {
    jest.clearAllMocks();
    api.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true, canCreate: false });
    api.getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: ['DF01'] });
  });
  it('exige C para carga, validación y commit, permite vista previa con R', async () => {
    await controller.preview({}, user);
    await expect(controller.upload({}, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.validate({ batchId: 'test' }, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.commit({ batchId: 'test' }, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(operations.preview).toHaveBeenCalledTimes(1);
    expect(operations.upload).not.toHaveBeenCalled();
    expect(operations.validate).not.toHaveBeenCalled();
    expect(operations.commit).not.toHaveBeenCalled();
  });
  function excel(branches: string[]) {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['SUC', 'ART', 'UPC'], ...branches.map((suc) => [suc, 'A', '1'])]), 'Datos');
    return { originalname: 'alta.xlsx', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) };
  }
  it('rechaza carga con sucursal ajena o truncable antes de staging', async () => {
    const source = { createQueryRunner: jest.fn() };
    const service = new AltaMasivaService(source as any, access);
    await expect(service.upload(excel(['DF01', 'DF04']), ['DF01'])).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.upload(excel(['DF01,DF04']), ['DF01'])).rejects.toBeInstanceOf(BadRequestException);
    expect(source.createQueryRunner).not.toHaveBeenCalled();
  });
  it('bloquea lote y revierte antes del SP cuando contiene sucursal ajena', async () => {
    const runner = { connect: jest.fn(), startTransaction: jest.fn(), query: jest.fn().mockResolvedValue([{ SUC: 'DF01' }, { SUC: 'DF04' }]), isTransactionActive: true, rollbackTransaction: jest.fn(), commitTransaction: jest.fn(), release: jest.fn() };
    const service = new AltaMasivaService({ createQueryRunner: () => runner } as any, access);
    await expect(service.commit('test', ['DF01'])).rejects.toBeInstanceOf(ForbiddenException);
    expect(runner.startTransaction).toHaveBeenCalledWith('SERIALIZABLE');
    expect(runner.query).toHaveBeenCalledTimes(1);
    expect(runner.query.mock.calls[0][0]).toContain('UPDLOCK,HOLDLOCK');
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(runner.release).toHaveBeenCalledTimes(1);
  });
  it('ejecuta commit de lote autorizado dentro de transacción', async () => {
    const runner = { connect: jest.fn(), startTransaction: jest.fn(), query: jest.fn().mockResolvedValueOnce([{ SUC: 'DF01' }]).mockResolvedValueOnce([{ ART: 'A', UPC: '1', SUC: 'DF01' }]), isTransactionActive: true, rollbackTransaction: jest.fn(), commitTransaction: jest.fn(), release: jest.fn() };
    const service = new AltaMasivaService({ createQueryRunner: () => runner } as any, access);
    await expect(service.commit('test', ['DF01'])).resolves.toMatchObject({ insertedRows: 1 });
    expect(runner.query.mock.calls[1][0]).toContain('sp_art_masiva_commit_batch');
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(runner.release).toHaveBeenCalledTimes(1);
  });
  it('conserva error del SP si este ya revirtió la transacción', async () => {
    const runner = { connect: jest.fn(), startTransaction: jest.fn(), query: jest.fn().mockResolvedValueOnce([{ SUC: 'DF01' }]).mockRejectedValueOnce(new Error('error del procedimiento')), isTransactionActive: true, rollbackTransaction: jest.fn().mockRejectedValue(new Error('transacción ya revertida')), commitTransaction: jest.fn(), release: jest.fn() };
    const service = new AltaMasivaService({ createQueryRunner: () => runner } as any, access);
    await expect(service.commit('test', ['DF01'])).rejects.toThrow('error del procedimiento');
    expect(runner.release).toHaveBeenCalledTimes(1);
  });
});
