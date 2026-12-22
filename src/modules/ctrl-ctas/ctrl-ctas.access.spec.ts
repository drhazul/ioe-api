import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { JwtPayload } from '../auth/jwt.strategy';
import type { AccessService } from '../access/access.service';
import { CtrlCtasConsultaDto } from './dto/ctrl-ctas-consulta.dto';
import { CtrlCtasService } from './ctrl-ctas.service';

const user = {
  sub: 42,
  idUsuario: 42,
  roleId: 8,
  username: 'test-user',
  suc: 'DF01',
} as JwtPayload;

function createService(options?: {
  canRead?: boolean;
  accesoTotal?: boolean;
  sucursales?: string[];
  roleId?: number;
}) {
  const dataSource = {
    query: jest.fn().mockResolvedValue([]),
  };
  const accessService = {
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: options?.canRead ?? false,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    }),
    hasExplicitFrontTotal: jest
      .fn()
      .mockResolvedValue(options?.accesoTotal ?? false),
    getUserBranchScope: jest.fn().mockResolvedValue({
      accesoTotal: options?.accesoTotal ?? false,
      sucursales: options?.sucursales ?? ['DF01'],
    }),
  };
  const service = new CtrlCtasService(
    dataSource as unknown as DataSource,
    accessService as unknown as AccessService,
  );
  return { service, dataSource, accessService };
}

describe('ctrl-ctas: permisos CRUD y sucursal', () => {
  it.each([
    ['GET /config', (service: CtrlCtasService) => service.getConfig(user)],
    [
      'GET /catalog/ctas',
      (service: CtrlCtasService) => service.catalogCtas(user),
    ],
    [
      'GET /catalog/clientes',
      (service: CtrlCtasService) => service.catalogClientes(user),
    ],
    [
      'GET /catalog/opvs',
      (service: CtrlCtasService) => service.catalogOpvs(user),
    ],
    [
      'POST /consulta/resumen-cliente',
      (service: CtrlCtasService) =>
        service.resumenCliente(new CtrlCtasConsultaDto(), user),
    ],
    [
      'POST /consulta/resumen-transaccion',
      (service: CtrlCtasService) =>
        service.resumenTransaccion(new CtrlCtasConsultaDto(), user),
    ],
    [
      'POST /consulta/detalle',
      (service: CtrlCtasService) =>
        service.detalleTransaccion(new CtrlCtasConsultaDto(), user),
    ],
  ])('%s exige permiso R antes de leer datos', async (_route, request) => {
    const { service, dataSource, accessService } = createService();

    await expect(request(service)).rejects.toBeInstanceOf(ForbiddenException);
    expect(accessService.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'DAT_CONS_CTAS',
      'ctrl-ctas',
      true,
    );
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('no concede acceso por roleId 1 ni por ADMIN sin R', async () => {
    const admin = { ...user, roleId: 1, username: 'ADMIN' };
    const { service, dataSource, accessService } = createService();

    await expect(service.getConfig(admin)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(accessService.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      admin,
      'DAT_CONS_CTAS',
      'ctrl-ctas',
      true,
    );
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('toma sucursales solo de UMS exacto y omite el código 000', async () => {
    const { service, accessService, dataSource } = createService({
      canRead: true,
      sucursales: [' df04 ', '000', 'DF04'],
    });
    dataSource.query.mockResolvedValueOnce([{ HAS_IDOPV: 1 }]);

    await expect(service.getConfig(user)).resolves.toMatchObject({
      isAdmin: false,
      forcedSuc: 'DF04',
      allowedSucs: ['DF04'],
      canSelectSucs: false,
    });
    expect(accessService.getUserBranchScope).toHaveBeenCalledWith(
      user,
      'DAT_CONS_CTAS',
    );
  });

  it('el catálogo de clientes restringido excluye filas sin sucursal', async () => {
    const { service, dataSource } = createService({
      canRead: true,
      sucursales: ['DF01'],
    });
    dataSource.query.mockResolvedValueOnce([]);

    await expect(
      service.catalogClientes(user, { sucs: 'DF01' }),
    ).resolves.toEqual([]);

    const [sql, params] = dataSource.query.mock.calls[0];
    expect(sql).toContain('cli.SUC');
    expect(sql).not.toContain('OR cli.SUC IS NULL');
    expect(params[0]).toBe('["DF01"]');
  });

  it('rechaza solicitar una sucursal fuera de UMS antes de consultar catálogo', async () => {
    const { service, dataSource } = createService({
      canRead: true,
      sucursales: ['DF01'],
    });

    await expect(
      service.catalogClientes(user, { sucs: 'DF02' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });

  it('usa fallback propio solo cuando UMS exacto no tiene asignaciones y SUC existe', async () => {
    const { service, accessService, dataSource } = createService({
      canRead: true,
      sucursales: [],
    });
    dataSource.query
      .mockResolvedValueOnce([{ HAS_IDOPV: 1 }])
      .mockResolvedValueOnce([{ SUC: 'DF01' }]);

    await expect(service.getConfig(user)).resolves.toMatchObject({
      allowedSucs: ['DF01'],
      forcedSuc: 'DF01',
    });
    expect(dataSource.query.mock.calls[1][0]).toContain('FROM dbo.DAT_SUC');
    expect(dataSource.query.mock.calls[1][1]).toEqual(['DF01']);
    expect(accessService.getUserBranchScope).toHaveBeenCalledWith(
      user,
      'DAT_CONS_CTAS',
    );
  });

  it('no sustituye una asignación UMS inválida 000 por la sucursal propia', async () => {
    const { service, dataSource } = createService({
      canRead: true,
      sucursales: ['000'],
    });
    dataSource.query.mockResolvedValueOnce([{ HAS_IDOPV: 1 }]);

    await expect(service.getConfig(user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(dataSource.query).toHaveBeenCalledTimes(1);
  });

  it('sin sucursales asignadas, valida suc propia distinta de 000 contra DAT_SUC', async () => {
    const { service, dataSource } = createService({
      canRead: true,
      sucursales: [],
    });
    dataSource.query
      .mockResolvedValueOnce([{ HAS_IDOPV: 1 }])
      .mockResolvedValueOnce([]);

    await expect(service.getConfig(user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(dataSource.query.mock.calls[1][0]).toContain('FROM dbo.DAT_SUC');
    expect(dataSource.query.mock.calls[1][1]).toEqual(['DF01']);
  });

  it('solo atribuye registros sin SUC por IDFOL único a sucursal vigente de DAT_SUC', async () => {
    const { service, accessService, dataSource } = createService({
      canRead: true,
      sucursales: ['DF01'],
    });
    dataSource.query
      .mockResolvedValueOnce([{ HAS_IDOPV: 1 }])
      .mockResolvedValueOnce([]);

    await expect(
      service.resumenCliente(new CtrlCtasConsultaDto(), user),
    ).resolves.toEqual([]);

    const [sql, params] = dataSource.query.mock.calls[1];
    expect(sql).toContain('FROM dbo.PV_CTR_FOL_ASVR folio');
    expect(sql).toContain('INNER JOIN dbo.DAT_SUC suc');
    expect(sql).toContain(
      "NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(255), folio.IDFOL))), '') IS NOT NULL",
    );
    expect(sql).toContain(
      "NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(255), ctas.IDFOL))), '') IS NOT NULL",
    );
    expect(sql).toContain('GROUP BY folio.IDFOL');
    expect(sql).toContain('HAVING COUNT(DISTINCT');
    expect(sql).not.toContain(
      "OR NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(255), ctas.SUC))), '') IS NULL",
    );
    expect(params[0]).toBe('["DF01"]');
    expect(accessService.getUserBranchScope).toHaveBeenCalledWith(
      user,
      'DAT_CONS_CTAS',
    );
  });

  it('grupo Front 0 explícito es único alcance total', async () => {
    const { service, accessService, dataSource } = createService({
      canRead: true,
      accesoTotal: true,
      sucursales: [],
    });
    dataSource.query.mockResolvedValueOnce([{ HAS_IDOPV: 1 }]);
    const admin = { ...user, roleId: 1 };

    await expect(service.getConfig(admin)).resolves.toMatchObject({
      isAdmin: true,
      allowedSucs: [],
      canSelectSucs: true,
    });
    expect(accessService.hasExplicitFrontTotal).toHaveBeenCalledWith(
      user.sub,
      admin.roleId,
    );
    expect(accessService.getUserBranchScope).not.toHaveBeenCalled();
  });

  it('roleId 0 obtiene total solo con grupo Front 0 explícito', async () => {
    const { service, accessService, dataSource } = createService({
      canRead: true,
      accesoTotal: true,
      sucursales: [],
    });
    dataSource.query.mockResolvedValueOnce([{ HAS_IDOPV: 1 }]);
    const roleZero = { ...user, roleId: 0 };

    await expect(service.getConfig(roleZero)).resolves.toMatchObject({
      isAdmin: true,
      allowedSucs: [],
    });
    expect(accessService.hasExplicitFrontTotal).toHaveBeenCalledWith(
      user.sub,
      roleZero.roleId,
    );
    expect(accessService.getUserBranchScope).not.toHaveBeenCalled();
  });

  it('roleId 0 sin grupo Front 0 explícito no recibe total implícito', async () => {
    const { service, dataSource } = createService({ canRead: true });
    const roleZero = { ...user, roleId: 0 };

    await expect(service.getConfig(roleZero)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(dataSource.query).not.toHaveBeenCalled();
  });
});
