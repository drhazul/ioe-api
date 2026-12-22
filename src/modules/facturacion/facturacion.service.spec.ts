import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { JwtPayload } from '../auth/jwt.strategy';
import type { FactClientShpEntity } from '../factclientshp/factclientshp.entity';
import { FactClientShpService } from '../factclientshp/factclientshp.service';
import { FacturifyClient } from './facturify.client';
import { FacturacionService } from './facturacion.service';

describe('FacturacionService.actualizarClienteFiscal', () => {
  type AssertAccess = (
    user?: JwtPayload | null,
    action?: string,
  ) => Promise<string[] | null>;
  type GetFolioData = (idFol: string) => Promise<unknown>;
  type TestableFacturacionService = {
    assertFacturacionWriteAccess: AssertAccess;
    getFolioData: GetFolioData;
  };

  const dataSource = {} as DataSource;
  const facturify = {} as FacturifyClient;
  const config = {} as ConfigService;
  const updateFromFacturacion =
    jest.fn<FactClientShpService['updateFromFacturacion']>();
  const factClientShpService = {
    updateFromFacturacion,
  } as unknown as FactClientShpService;
  const user = { username: 'udf01facturacion' } as JwtPayload;

  let service: FacturacionService;
  let assertAccess: jest.MockedFunction<AssertAccess>;
  let getFolioData: jest.MockedFunction<GetFolioData>;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new FacturacionService(
      dataSource,
      facturify,
      config,
      factClientShpService,
      {} as never,
    );
    assertAccess = jest.fn<AssertAccess>().mockResolvedValue(null);
    getFolioData = jest.fn<GetFolioData>();
    const internals = service as unknown as TestableFacturacionService;
    internals.assertFacturacionWriteAccess = assertAccess;
    internals.getFolioData = getFolioData;
  });

  it('actualiza el cliente asociado al folio pendiente con permiso FACTURA', async () => {
    getFolioData.mockResolvedValue({
      header: { ESTATUS: 'PENDIENTE' },
      cliente: { IDC: 1462270003 },
    });
    updateFromFacturacion.mockResolvedValue({
      IDC: 1462270003,
    } as FactClientShpEntity);

    const dto = { RFCRECEPTOR: 'DOSA701224CG3' };
    const result = await service.actualizarClienteFiscal(
      ' om01-20260724-vf-0003 ',
      dto,
      user,
    );

    expect(getFolioData).toHaveBeenCalledWith('OM01-20260724-VF-0003', null);
    expect(updateFromFacturacion).toHaveBeenCalledWith(1462270003, dto, null);
    expect(result).toEqual({ IDC: 1462270003 });
  });

  it('no permite editar cliente de folio que ya no está pendiente', async () => {
    getFolioData.mockResolvedValue({
      header: { ESTATUS: 'FACTURADO' },
      cliente: { IDC: 1462270003 },
    });

    await expect(
      service.actualizarClienteFiscal('OM01-20260724-VF-0003', {}, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(updateFromFacturacion).not.toHaveBeenCalled();
  });

  it('conserva rechazo cuando usuario no tiene permiso de gestión', async () => {
    assertAccess.mockRejectedValue(new ForbiddenException('Sin permisos'));

    await expect(
      service.actualizarClienteFiscal('OM01-20260724-VF-0003', {}, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(getFolioData).not.toHaveBeenCalled();
    expect(updateFromFacturacion).not.toHaveBeenCalled();
  });
});

describe('FacturacionService QUADRUM pendientes: alcance de sucursal', () => {
  const user = {
    username: 'udf01facturacion',
    suc: 'DF01',
    sub: 17,
    roleId: 2,
  } as JwtPayload;

  function setup(scope: { accesoTotal: boolean; sucursales: string[] }, results: unknown[][] = []) {
    const query = jest.fn();
    for (const result of results) query.mockResolvedValueOnce(result);
    const access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({ canRead: true }),
      getUserBranchScope: jest.fn().mockResolvedValue(scope),
    };
    const service = new FacturacionService(
      { query } as unknown as DataSource,
      {} as FacturifyClient,
      {} as ConfigService,
      {} as FactClientShpService,
      access as never,
    );
    const internals = service as unknown as {
      getFacSvrShapColumns: jest.Mock;
      buildPendientesSelectSql: jest.Mock;
    };
    internals.getFacSvrShapColumns = jest.fn().mockResolvedValue(
      new Set(['SUC', 'ESTATUS', 'FCN', 'FCNF', 'IDFOL']),
    );
    internals.buildPendientesSelectSql = jest.fn().mockResolvedValue(
      'SELECT f.IDFOL FROM dbo.FAC_SVR_SHAP f',
    );
    return { service, query, access };
  }

  it.each([
    ['GET pendientes', async (service: FacturacionService) => service.listarPendientes({}, user, 'quadrum')],
    ['POST valida IDFOLs', async (service: FacturacionService) => service.validarIdFolsPendientes(['F-1'], user, 'quadrum')],
    ['POST lista IDFOLs', async (service: FacturacionService) => service.listarPendientesPorIdFols(['F-1'], user, 'quadrum')],
  ])('%s filtra por UMS de FACTURA_QUADRUM', async (_name, invoke) => {
    const { service, query, access } = setup(
      { accesoTotal: false, sucursales: ['DF04'] },
      [[], [{ TOTAL: 0 }]],
    );

    await invoke(service);

    expect(access.getUserBranchScope).toHaveBeenCalledWith(user, 'FACTURA_QUADRUM');
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      user,
      'FACTURA_QUADRUM',
      'cfdi',
      true,
    );
    expect(query).toHaveBeenCalled();
    const calls = query.mock.calls as Array<[string, unknown[]?]>;
    const branchQueries = calls.filter(([sql]) => /SUC.*IN|IN.*SUC/i.test(sql));
    expect(branchQueries.length).toBeGreaterThan(0);
    expect(branchQueries.some(([, params]) => params?.some((param) =>
      param === 'DF04' || param === JSON.stringify(['DF04']),
    ))).toBe(true);
  });

  it('usa sucursal propia si no hay UMS y rechaza SUC 000 sin total explícito', async () => {
    const own = setup({ accesoTotal: false, sucursales: [] });
    const internal = own.service as unknown as {
      invoiceScope(user: JwtPayload, vista?: string): Promise<string[] | null>;
    };
    await expect(internal.invoiceScope(user, 'quadrum')).resolves.toEqual(['DF01']);

    const unassigned = setup({ accesoTotal: false, sucursales: [] });
    await expect(
      (unassigned.service as unknown as typeof internal).invoiceScope(
        { ...user, suc: '000' },
        'quadrum',
      ),
    ).rejects.toThrow('Sin sucursal autorizada');
  });

  it('conserva total solo cuando el resolver lo devuelve explícitamente', async () => {
    const { service, access } = setup({ accesoTotal: true, sucursales: [] });
    const internal = service as unknown as {
      invoiceScope(user: JwtPayload, vista?: string): Promise<string[] | null>;
    };
    await expect(internal.invoiceScope(user, 'quadrum')).resolves.toBeNull();
    expect(access.getUserBranchScope).toHaveBeenCalledWith(user, 'FACTURA_QUADRUM');
  });
});
