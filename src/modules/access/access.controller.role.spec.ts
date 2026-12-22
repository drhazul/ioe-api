import { AccessController } from './access.controller';

describe('menú front de access', () => {
  it.each([null, '', '  ', false, true, [], {}, '1.5', -1])(
    'rechaza rol inválido %p antes de consultar',
    async roleId => {
      const service = { getFrontMenu: jest.fn() };
      const controller = new AccessController(service as never);
      await expect(controller.getFrontMenu({ sub: 4, roleId })).rejects.toThrow('Rol de usuario inválido');
      expect(service.getFrontMenu).not.toHaveBeenCalled();
    },
  );

  it.each([null, '', '  ', false, true, [], {}, '4.5', 0])(
    'rechaza identidad inválida %p antes de consultar',
    async sub => {
      const service = { getFrontMenu: jest.fn() };
      const controller = new AccessController(service as never);
      await expect(controller.getFrontMenu({ sub, roleId: 4 })).rejects.toThrow('Identidad de usuario inválida');
      expect(service.getFrontMenu).not.toHaveBeenCalled();
    },
  );

  it.each([[4, 7], ['4', 7]])('acepta claims numéricos con usuario=%p rol=%p', async (sub, roleId) => {
    const service = { getFrontMenu: jest.fn() };
    const controller = new AccessController(service as never);
    service.getFrontMenu.mockResolvedValue([]);
    await expect(controller.getFrontMenu({ sub, roleId })).resolves.toEqual({ ok: true, data: [], message: 'ok', isAdmin: false });
    expect(service.getFrontMenu).toHaveBeenCalledWith(4, 7);
  });
});

describe('permisos CRUD efectivos del usuario', () => {
  it('valida códigos e identidad antes de resolver permiso', async () => {
    const service = {
      getEffectiveCrudPermissions: jest.fn(),
      hasExplicitFrontTotal: jest.fn(),
    };
    const controller = new AccessController(service as never);
    await expect(
      controller.getMyCrudPermissions({ sub: 4, roleId: 7 }, '../ventas', 'ventas'),
    ).rejects.toThrow('front inválido');
    await expect(
      controller.getMyCrudPermissions({ sub: 0, roleId: 7 }, 'MOD_VENTAS', 'MOD_VENTAS'),
    ).rejects.toThrow('Identidad de usuario inválida');
    expect(service.getEffectiveCrudPermissions).not.toHaveBeenCalled();
  });

  it('devuelve CRUD y acceso total explícito para códigos válidos', async () => {
    const service = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: true, canCreate: false, canUpdate: true, canDelete: false,
      }),
      hasExplicitFrontTotal: jest.fn().mockResolvedValue(false),
    };
    const controller = new AccessController(service as never);
    await expect(
      controller.getMyCrudPermissions(
        { sub: '4', roleId: '7' }, ' dat_jaa_alm ', ' conteos ',
      ),
    ).resolves.toEqual({
      ok: true,
      data: { canRead: true, canCreate: false, canUpdate: true, canDelete: false, accesoTotal: false },
      message: 'ok',
    });
    expect(service.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: '4', roleId: '7' }, 'DAT_JAA_ALM', 'CONTEOS', true,
    );
    expect(service.hasExplicitFrontTotal).toHaveBeenCalledWith(4, 7);
  });
});
