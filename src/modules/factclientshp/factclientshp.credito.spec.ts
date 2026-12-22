import { ForbiddenException } from '@nestjs/common';
import { validate } from 'class-validator';
import { FactClientShpService } from './factclientshp.service';
import { UpdateFactClientShpDto } from './dto/update-factclientshp.dto';

describe('L_CRED', () => {
  const user = { sub: 7, username: 'TEST', roleId: 2, suc: 'DF01' };
  const access = {
    getEffectiveCrudAuthorization: jest.fn().mockResolvedValue({
      accesoTotal: false,
      permissions: {canRead: true, canCreate: false, canUpdate: false, canDelete: false},
    }),
    getUserBranchScope: jest.fn().mockImplementation(async (_, code) => ({accesoTotal: false, sucursales: code === 'FACTURA_MTTOCLIENTE' ? ['DF04'] : []})),
  };
  const service = new FactClientShpService({query: jest.fn().mockResolvedValue([])} as any, access as any, {} as any);

  it('rechaza edición sin módulo GES_CRED', async () => {
    await expect(service.update(1, { L_CRED: 50 }, user)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rechaza rol vacío antes de consultar módulos de crédito', async () => {
    await expect(service.update(1, { L_CRED: 50 }, { ...user, roleId: '' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('valida importes negativos y precisión', async () => {
    for (const value of [-1, 1.234]) {
      const dto = Object.assign(new UpdateFactClientShpDto(), { L_CRED: value });
      expect((await validate(dto)).length).toBeGreaterThan(0);
    }
  });

  it('no otorga alcance global por nombre o rol', async () => {
    await expect(service.findAuthorizedSucs({...user, username: 'ADMIN', roleId: 1})).resolves.toEqual(['DF01']);
    await expect(service.findAuthorizedSucs({...user, roleId: '', suc: 'DF01'})).rejects.toThrow('Identidad');
    await expect(service.findAuthorizedSucs({...user, suc: '000'})).rejects.toThrow('sucursal');
  });

  it('separa mantenimiento de punto de venta y de FACTURA', async () => {
    await expect(service.findAuthorizedSucs(user, 'mtto')).resolves.toEqual(['DF04']);
    expect(access.getUserBranchScope).toHaveBeenCalledWith(user, 'FACTURA_MTTOCLIENTE');
    expect(access.getEffectiveCrudAuthorization).toHaveBeenCalledWith(user, 'FACTURA_MTTOCLIENTE', 'factclientshp');
    await expect(service.findAuthorizedSucs(user)).resolves.toEqual(['DF01']);
    await expect(service.findAuthorizedSucs(user, 'otra')).rejects.toThrow('Vista');
  });

  it('lectura no permite alta ni cambio', async () => {
    await expect(service.update(1, {}, user, 'mtto')).rejects.toThrow('permiso');
    await expect(service.create({} as never, user, 'mtto')).rejects.toThrow('permiso');
  });

  it('omitir vista exige permiso de caja independiente', async () => {
    access.getEffectiveCrudAuthorization.mockResolvedValueOnce({
      accesoTotal: false,
      permissions: {canRead: false, canCreate: false, canUpdate: false, canDelete: false},
    });
    await expect(service.findAuthorizedSucs(user)).rejects.toThrow('permiso');
    expect(access.getEffectiveCrudAuthorization).toHaveBeenLastCalledWith(user, 'PV_CAJAS', 'factclientshp');
    await expect(service.update(1, {}, user)).rejects.toThrow('permiso');
  });

  it('reserva el limite de credito a su propia vista y permiso', async () => {
    access.getEffectiveCrudAuthorization.mockResolvedValueOnce({
      accesoTotal: false,
      permissions: {canRead: true, canCreate: false, canUpdate: true, canDelete: false},
    });
    await expect(service.update(1, {L_CRED: 20}, user, 'mtto')).rejects.toThrow('credito');
    await expect(service.update(1, {}, user, 'credito')).rejects.toThrow('Acceso total');
    expect(access.getEffectiveCrudAuthorization).toHaveBeenLastCalledWith(user, 'GES_CRED', 'factclientshp');
  });

  it('exige ACCESO_TOTAL para vista directa GES_CRED aunque exista CRUD', async () => {
    access.getEffectiveCrudAuthorization.mockResolvedValueOnce({
      accesoTotal: false,
      permissions: {canRead: true, canCreate: true, canUpdate: true, canDelete: true},
    });
    await expect(service.findAuthorizedSucs(user, 'credito')).rejects.toThrow('Acceso total');

    access.getEffectiveCrudAuthorization.mockResolvedValueOnce({
      accesoTotal: true,
      permissions: {canRead: true, canCreate: true, canUpdate: true, canDelete: true},
    });
    access.getUserBranchScope.mockResolvedValueOnce({accesoTotal: true, sucursales: []});
    await expect(service.findAuthorizedSucs({...user, roleId: 1}, 'credito')).resolves.toEqual([]);
  });

  it('limita pendientes al alcance autorizado', async () => {
    const target = new FactClientShpService({} as any, access as any, {} as any);
    const manager = {query: jest.fn()};
    (target as any).facSvrShapColumnsCache = new Set(['CLIEN','SUC','ESTATUS','RFCRECEPTOR']);
    await (target as any).syncPendingFacSvrShapByCliente(manager, {IDC: 1}, ['DF04']);
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('AND SUC IN ('), expect.arrayContaining(['DF04']));
  });
});
