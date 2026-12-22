import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('configuración vigente de visibilidad', () => {
  it('vuelve a consultar si un panel tiene reglas después de un cambio', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ ok: 1 }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ ok: 1 }]);
    const service = new OrdenesTrabajoService({ query } as any, {} as any, {} as any, {} as any);
    expect(await (service as any).hasFlowVisibilityPanelConfig('operativo')).toBe(false);
    expect(await (service as any).hasFlowVisibilityPanelConfig('operativo')).toBe(true);
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('no concede administración por rol o nivel nulo cuando cero está configurado', () => {
    const config = { get: (key: string) => key === 'ADMIN_ROLE_IDS' || key === 'ADMIN_NIVELES' ? '0' : undefined };
    const service = new OrdenesTrabajoService({} as any, {} as any, config as any, {} as any);
    expect((service as any).isAdmin({ username: 'TEST', roleId: null, nivel: null })).toBe(false);
    expect((service as any).isAdmin({ username: 'TEST', roleId: '', nivel: '' })).toBe(false);
    expect((service as any).isAdmin({ username: 'TEST', roleId: 0, nivel: null })).toBe(true);
  });
});
