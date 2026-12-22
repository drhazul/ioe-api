import { ForbiddenException } from '@nestjs/common';
import { DatArtAccess } from './datart-access';
import { DatArtController } from './datart.controller';
import { DatArtService } from './datart.service';

describe('Lectura de catálogo por sucursal', () => {
  const user = { sub: 1, roleId: 2, username: 'test', suc: 'DF01' } as any;
  const api = { getEffectiveCrudPermissions: jest.fn(), getUserBranchScope: jest.fn() };
  const access = new DatArtAccess(api as any);
  beforeEach(() => {
    jest.clearAllMocks();
    api.getEffectiveCrudPermissions.mockResolvedValue({ canRead: true });
    api.getUserBranchScope.mockResolvedValue({ accesoTotal: false, sucursales: ['DF01', 'DF04'] });
  });
  it('exige R y comprueba sucursal en detalle', async () => {
    const service = { findOne: jest.fn().mockResolvedValue({ ok: true }), findAll: jest.fn() };
    const controller = new DatArtController(service as any, access);
    await expect(controller.findCatalogOne('DF04', 'A', '1', user)).resolves.toEqual({ ok: true });
    await expect(controller.findCatalogOne('DF24', 'A', '1', user)).rejects.toBeInstanceOf(ForbiddenException);
    api.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
    await expect(controller.findCatalog({}, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.findOne).toHaveBeenCalledTimes(1);
    expect(service.findAll).not.toHaveBeenCalled();
  });
  it('consulta cada Front con sus permisos y alcance propios sin habilitar escritura', async () => {
    const service = { findAll: jest.fn().mockResolvedValue([]), findOne: jest.fn().mockResolvedValue({ ok: true }) };
    const controller = new DatArtController(service as any, access);
    await expect(controller.findForConsumer('DAT_JAA_MB51', { suc: 'DF01' }, user)).resolves.toEqual([]);
    expect(api.getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'DAT_JAA_MB51', 'datart', true);
    expect(api.getUserBranchScope).toHaveBeenCalledWith(user, 'DAT_JAA_MB51');
    expect(service.findAll).toHaveBeenCalledWith({ suc: 'DF01' }, ['DF01', 'DF04']);
    await expect(controller.findForConsumer('PV_CAJAS', { suc: 'DF01' }, user)).resolves.toEqual([]);
    expect(api.getEffectiveCrudPermissions).toHaveBeenCalledWith(user, 'PV_CAJAS', 'datart', true);
    await expect(controller.findForConsumer('DAT_JAO_ORD', { suc: 'DF01' }, user)).resolves.toEqual([]);
    expect(api.getUserBranchScope).toHaveBeenCalledWith(user, 'DAT_JAO_ORD');
    await expect(controller.findConsumerOne('DAT_JAA_MB51', 'DF04', 'A', '1', user)).resolves.toEqual({ ok: true });
    await expect(controller.findConsumerOne('DAT_JAA_MB51', 'DF24', 'A', '1', user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.findOne).toHaveBeenCalledTimes(1);
    await expect(controller.findForConsumer('DAT_JAA_CAT_INVENTADO', {}, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(access.resolveForFront(user, 'DAT_JAA_MB51', 'canUpdate')).rejects.toBeInstanceOf(ForbiddenException);
    api.getEffectiveCrudPermissions.mockResolvedValue({ canRead: false });
    await expect(controller.findForConsumer('DAT_JAA_MB52', {}, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.findAll).toHaveBeenCalledTimes(3);
  });
  for (const loteId of [undefined, '01234567-89ab-cdef-0123-456789abcdef']) {
    it(`aplica alcance en consulta y total, lote=${loteId ?? 'sin lote'}`, async () => {
      const qb: any = {};
      for (const method of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'select', 'take', 'skip']) qb[method] = jest.fn().mockReturnValue(qb);
      qb.getManyAndCount = jest.fn().mockResolvedValue([[], 0]);
      const repo = { createQueryBuilder: jest.fn().mockReturnValue(qb), find: jest.fn(), findAndCount: jest.fn() };
      const service = new DatArtService({} as any, repo as any, access);
      await service.findAll({ suc: 'DF24', withTotal: '1', loteId }, ['DF01', 'DF04']);
      expect(qb.andWhere).toHaveBeenCalledWith('UPPER(LTRIM(RTRIM(art.SUC))) IN (:...authorizedSucs)', { authorizedSucs: ['DF01', 'DF04'] });
      expect(qb.andWhere).toHaveBeenCalledWith('art.SUC LIKE :sucPattern', { sucPattern: 'DF24%' });
      expect(qb.getManyAndCount).toHaveBeenCalledTimes(1);
      expect(repo.find).not.toHaveBeenCalled();
    });
  }
  it('rechaza alcance vacío en vez de consultar todo', async () => {
    const repo = { createQueryBuilder: jest.fn() };
    const service = new DatArtService({} as any, repo as any, access);
    await expect(service.findAll({}, [])).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.createQueryBuilder).not.toHaveBeenCalled();
  });
});
