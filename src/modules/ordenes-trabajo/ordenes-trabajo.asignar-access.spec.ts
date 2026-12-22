import { ForbiddenException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';

describe('Asignación CRUD y sucursales', () => {
  const user = { sub: 12018, roleId: 7002, username: 'test', suc: 'DF01' } as any;
  function create(read: boolean, update: boolean) {
    const query = jest.fn().mockResolvedValue([]);
    const getEffectiveCrudPermissions = jest.fn().mockResolvedValue({
      canRead: read,
      canCreate: false,
      canUpdate: update,
      canDelete: false,
    });
    const service = Object.create(OrdenesTrabajoService.prototype) as OrdenesTrabajoService;
    (service as any).access = { getEffectiveCrudPermissions };
    (service as any).dataSource = { query };
    (service as any).assertActionPermission = jest.fn();
    (service as any).resolveRoleCode = jest.fn().mockResolvedValue('JEF_TALLER');
    (service as any).isControlCalidadRole = jest.fn().mockResolvedValue(false);
    (service as any).canAccessAsignadoOptions = jest.fn().mockReturnValue(true);
    (service as any).resolveAsignadoDeptos = jest.fn().mockReturnValue([]);
    (service as any).validateOrdByRequiredFlow = jest.fn().mockResolvedValue({ ok: true });
    (service as any).executeLoteActionWithParams = jest.fn().mockResolvedValue({ ok: true });
    return { service, getEffectiveCrudPermissions, query };
  }
  it('sin R rechaza validación y catálogo operativo', async () => {
    const { service: s, query } = create(false, true);
    await expect(s.validarAsignarOrd({ code: 'A' } as any, user)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(s.listarColaboradoresAsignar('DF01', user, true)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(s.listarColaboradoresAsignar('DF01', user, false, 'vencer')).rejects.toBeInstanceOf(ForbiddenException);
    expect((s as any).assertActionPermission).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
  it('R valida con scope asignación pero no ejecuta lote', async () => {
    const { service: s } = create(true, false);
    await s.validarAsignarOrd({ code: 'A' } as any, user);
    expect((s as any).validateOrdByRequiredFlow.mock.calls[0][2].scopeFrontCode).toBe('DAT_JAO_ORD_ASIGNAR');
    await expect(s.asignarLote({ iords: ['A'], idopv: '1' } as any, user, null)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('R+U conserva rol y envía scope al helper compartido', async () => {
    const { service: s } = create(true, true);
    await s.asignarLote({ iords: ['A'], idopv: '1' } as any, user, null);
    expect((s as any).assertActionPermission).toHaveBeenCalledWith('ASIGNAR', user);
    expect((s as any).executeLoteActionWithParams.mock.calls[0][3].scopeFrontCode).toBe('DAT_JAO_ORD_ASIGNAR');
  });
  it.each([
    ['operativo', 'DAT_JAO_ORD'],
    ['reportes', 'DAT_JAO_REP'],
    ['estado', 'DAT_JAO_ORD_ESTADO'],
    ['anulados', 'DAT_JAO_ORD'],
    ['entregadas', 'DAT_JAO_ORD_ENTREGADAS'],
    ['vencer', 'DAT_JAO_ORDENES_VENCER'],
  ])('catálogo %s exige R y scope Front %s', async (context, frontCode) => {
    const { service: s, getEffectiveCrudPermissions } = create(true, false);
    (s as any).resolveSucScope = jest.fn().mockResolvedValue({ isAdmin: false, allowedSucs: ['DF01'] });

    await s.listarColaboradoresAsignar('DF01', user, false, context);

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      frontCode,
      'ordenes-trabajo',
      true,
    );
    expect((s as any).resolveSucScope).toHaveBeenCalledWith(
      user,
      'DF01',
      frontCode,
    );
  });
  it('el contexto ausente conserva contrato antiguo bajo R y scope operativo', async () => {
    const { service: s, getEffectiveCrudPermissions } = create(true, false);
    (s as any).resolveSucScope = jest.fn().mockResolvedValue({ isAdmin: false, allowedSucs: ['DF01'] });

    await s.listarColaboradoresAsignar('DF01', user);

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD',
      'ordenes-trabajo',
      true,
    );
    expect((s as any).resolveSucScope).toHaveBeenCalledWith(
      user,
      'DF01',
      'DAT_JAO_ORD',
    );
  });
  it('rechaza contextos que intenten seleccionar un código arbitrario', async () => {
    const { service: s, getEffectiveCrudPermissions, query } = create(true, true);

    await expect(
      s.listarColaboradoresAsignar('DF01', user, false, 'auth'),
    ).rejects.toThrow('context debe ser');
    expect(getEffectiveCrudPermissions).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
  it('contexto de asignación conserva R, acción y scope propios', async () => {
    const { service: s, getEffectiveCrudPermissions } = create(true, true);
    (s as any).resolveSucScope = jest.fn().mockResolvedValue({ isAdmin: false, allowedSucs: ['DF01'] });

    await s.listarColaboradoresAsignar('DF01', user, true);

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD_ASIGNAR',
      'ordenes-trabajo',
      true,
    );
    expect((s as any).resolveSucScope).toHaveBeenCalledWith(
      user,
      'DF01',
      'DAT_JAO_ORD_ASIGNAR',
    );
    expect((s as any).assertActionPermission).toHaveBeenCalledWith('ASIGNAR', user);
  });
  it('Control de Calidad conserva lectura de catálogo en Consulta Estado', async () => {
    const { service: s, getEffectiveCrudPermissions } = create(true, false);
    (s as any).resolveRoleCode = jest.fn().mockResolvedValue('CONTROL_CALIDAD');
    (s as any).isControlCalidadRole = jest.fn().mockResolvedValue(true);
    (s as any).canAccessAsignadoOptions = jest.fn().mockReturnValue(false);
    (s as any).resolveSucScope = jest.fn().mockResolvedValue({ isAdmin: false, allowedSucs: ['DF01'] });

    await s.listarColaboradoresAsignar('DF01', user, false, 'estado');

    expect(getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORD_ESTADO',
      'ordenes-trabajo',
      true,
    );
    expect((s as any).resolveSucScope).toHaveBeenCalledWith(
      user,
      'DF01',
      'DAT_JAO_ORD_ESTADO',
    );
  });
  it('rechaza sucursal ajena al alcance del contexto Front antes de consultar PV_OPV', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const getUserBranchScope = jest.fn().mockResolvedValue({
      accesoTotal: false,
      sucursales: ['DF01'],
    });
    const service = Object.create(
      OrdenesTrabajoService.prototype,
    ) as OrdenesTrabajoService;
    (service as any).access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true }),
      getUserBranchScope,
    };
    (service as any).dataSource = { query };
    (service as any).resolveRoleCode = jest.fn().mockResolvedValue('JEF_TALLER');
    (service as any).isControlCalidadRole = jest.fn().mockResolvedValue(false);
    (service as any).canAccessAsignadoOptions = jest.fn().mockReturnValue(true);
    (service as any).resolveAsignadoDeptos = jest.fn().mockReturnValue(['TALLER']);

    await expect(
      service.listarColaboradoresAsignar('DF04', user, false, 'vencer'),
    ).rejects.toThrow('Sucursal no autorizada');

    expect(getUserBranchScope).toHaveBeenCalledWith(
      user,
      'DAT_JAO_ORDENES_VENCER',
    );
    expect(query).not.toHaveBeenCalled();
  });
});
