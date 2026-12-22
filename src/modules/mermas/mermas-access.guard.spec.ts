import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MermasAccessGuard } from './mermas-access.guard';
import { MermasController } from './mermas.controller';
import { MermasService } from './mermas.service';

describe('Mermas por vista', () => {
  const proto = MermasController.prototype;
  const user = { sub: 10, roleId: 2, username: 'test', suc: 'DF01' } as never;
  const access = { getEffectiveCrudPermissions: jest.fn() };
  const guard = new MermasAccessGuard(access as never, new Reflector());
  const ctx = (handler: Function, vista?: string) => ({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user, query: { vista } }) }),
  } as unknown as ExecutionContext);
  const routes = Object.getOwnPropertyNames(proto).filter(name => name !== 'constructor');
  it.each(routes)('%s exige lectura y acepta las banderas completas', async name => {
    const handler = proto[name as keyof MermasController];
    const flags = { canCreate: true, canUpdate: true, canDelete: true, canRead: false };
    access.getEffectiveCrudPermissions.mockResolvedValue(flags);
    await expect(guard.canActivate(ctx(handler))).rejects.toThrow();
    access.getEffectiveCrudPermissions.mockResolvedValue({ ...flags, canRead: true });
    await expect(guard.canActivate(ctx(handler))).resolves.toBe(true);
  });
  it('gestion no habilita auditoria ni consulta', async () => {
    access.getEffectiveCrudPermissions.mockImplementation(async (_, code) => ({ canRead: code === 'DAT_JAA_MERM' }));
    await expect(guard.canActivate(ctx(proto.sucursales, 'auditoria'))).rejects.toThrow();
    await expect(guard.canActivate(ctx(proto.sucursales, 'invalida'))).rejects.toThrow();
    await expect(guard.canActivate(ctx(proto.etiqueta, 'gestion'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx(proto.etiqueta))).rejects.toThrow();
    await expect(guard.canActivate(ctx(proto.findAllConsulta, 'gestion'))).rejects.toThrow();
    await expect(guard.canActivate(ctx(proto.create))).rejects.toThrow();
  });
  function fixture() {
    const query = jest.fn().mockResolvedValue([]);
    const manager = { query: jest.fn().mockResolvedValue([]) };
    const db = { query, transaction: (fn: Function) => fn(manager) };
    const getUserBranchScope = jest.fn(async (_, code) => ({
      accesoTotal: false, sucursales: [code === 'DAT_JAA_MERM' ? 'DF04' : code === 'DAT_CONSU_MERMA' ? 'DF14' : 'DF24'],
    }));
    const service = new MermasService(db as never, { getUserBranchScope } as never);
    return { service, query, manager };
  }
  it('listas y reportes usan solo la asignacion de su vista', async () => {
    const { service, query } = fixture();
    await service.findAll({}, user, false);
    expect(query.mock.calls[1][1]).toContain('DF04');
    await service.findAll({}, user, true);
    expect(query.mock.calls[4][1]).toContain('DF14');
    await service.listAuditoriaPendientes({}, user);
    expect(query.mock.calls[7][1]).toContain('DF24');
    await expect(service.reporteMensual({ suc: 'DF04' }, user)).rejects.toThrow('fuera');
    await expect(service.listGestionCabecerasAbiertas(user, 'DF01')).rejects.toThrow('fuera');
  });
  it('solicitud delega evidencia al procedimiento y no fuerza estado', async () => {
    const { service, query } = fixture();
    jest.spyOn(service as any, 'fetchHeader').mockResolvedValue({ suc: 'DF04', idEstatus: 1 });
    query.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('evidencia'));
    await expect(service.solicitarAutorizacion('D', user)).rejects.toThrow();
    expect(query.mock.calls[1][0]).toContain('sp_merma_solicitar_autorizacion');
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('no elimina una cabecera con partidas activas', async () => {
    const { service, manager } = fixture();
    jest.spyOn(service as any, 'fetchHeader').mockResolvedValue({ suc: 'DF04', idEstatus: 1 });
    await expect(service.remove('D', user)).rejects.toThrow('vacio');
    expect(manager.query).toHaveBeenCalledTimes(1);
    expect(manager.query.mock.calls[0][0]).toContain('NOT EXISTS');
  });
  it('no elimina evidencia de una partida de otro documento', async () => {
    const { service, manager } = fixture();
    jest.spyOn(service as any, 'fetchHeader').mockResolvedValue({ suc: 'DF04', idEstatus: 1 });
    await expect(service.removeDetalle('D', 'otra', user)).rejects.toThrow('Detalle no encontrado');
    expect(manager.query).toHaveBeenCalledTimes(1);
    expect(manager.query.mock.calls[0][1]).toEqual(['D', 'otra', 'DF04']);
  });
});
