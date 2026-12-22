import { ForbiddenException } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { PromocionesService } from './promociones.service';

describe('PromocionesService: permisos CRUD y alcance por sucursal', () => {
  const user = { sub: 5003, roleId: 12008, username: '5001', suc: 'DF01' };
  let access: jest.Mocked<
    Pick<AccessService, 'getEffectiveCrudPermissions' | 'hasExplicitFrontTotal'>
  >;
  let dataSource: { query: jest.Mock };
  let service: PromocionesService;

  beforeEach(() => {
    access = {
      getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
        canRead: true,
        canCreate: false,
        canUpdate: false,
        canDelete: false,
      }),
      hasExplicitFrontTotal: jest.fn().mockResolvedValue(false),
    };
    dataSource = { query: jest.fn() };
    service = new PromocionesService(
      dataSource as any,
      undefined,
      access as unknown as AccessService,
    );
  });

  it('resuelve CRUD con el vínculo exacto Front/backend y niega permiso faltante', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: true,
      canCreate: false,
      canUpdate: true,
      canDelete: false,
    });

    await expect(
      (service as any).assertCrudAccess(user, ['canUpdate']),
    ).resolves.toBeUndefined();
    await expect(
      (service as any).assertCrudAccess(user, ['canCreate']),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledWith(
      { sub: 5003, roleId: 12008 },
      'PV_PROMO_GES',
      'promociones',
      true,
    );
  });

  it('resuelve sucursales solo desde asignaciones del Front oficial de promociones', async () => {
    access.hasExplicitFrontTotal.mockResolvedValue(false);
    access.getEffectiveCrudPermissions.mockImplementation(async (_user, front) => ({
      canRead: front === 'PV_PROMO_GES',
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    }));
    (service as any).resolveAccessUserIdWithFallback = jest
      .fn()
      .mockResolvedValue(5003);
    dataSource.query
      .mockResolvedValueOnce([{ TOTAL: 1 }])
      .mockResolvedValueOnce([{ SUC: 'DF04' }]);

    await expect(
      (service as any).resolvePromoGestionAllowedSucs(user),
    ).resolves.toEqual(['DF04']);
    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(dataSource.query.mock.calls[0][0]).toContain('= @1');
    expect(dataSource.query.mock.calls[0][1]).toEqual([
      5003,
      'PV_PROMO_GES',
    ]);
    expect(dataSource.query.mock.calls[1][1]).toEqual([
      5003,
      'PV_PROMO_GES',
    ]);
  });

  it('no combina lectura de otro Front con creación en PV_PROMO_GES', async () => {
    access.getEffectiveCrudPermissions.mockImplementation(async (_user, front) => ({
      canRead: front === 'DAT_JAA_DESC',
      canCreate: front === 'PV_PROMO_GES',
      canUpdate: false,
      canDelete: false,
    }));

    await expect(
      (service as any).assertCrudAccess(user, ['canRead', 'canCreate']),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.getEffectiveCrudPermissions).toHaveBeenCalledTimes(1);
    expect(access.getEffectiveCrudPermissions.mock.calls[0][1]).toBe('PV_PROMO_GES');
  });

  it('no permite al creador leer promoción que excede sus sucursales asignadas', async () => {
    dataSource.query
      .mockResolvedValueOnce([{ TOTAL: 1 }])
      .mockResolvedValueOnce([{ SUC: 'DF01' }])
      .mockResolvedValueOnce([{ SUC: 'DF01,DF04', CREADO_POR: 5003 }]);

    await expect(
      (service as any).assertPromoScopeAccess(77, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(access.hasExplicitFrontTotal).toHaveBeenCalledWith(5003, 12008);
    expect(dataSource.query).toHaveBeenCalledTimes(3);
  });

  it('permite alcance de fila solo cuando todas sus sucursales están asignadas', async () => {
    dataSource.query
      .mockResolvedValueOnce([{ TOTAL: 2 }])
      .mockResolvedValueOnce([{ SUC: 'DF01' }, { SUC: 'DF04' }])
      .mockResolvedValueOnce([{ SUC: 'DF01,DF04', CREADO_POR: 99 }]);

    await expect(
      (service as any).assertPromoScopeAccess(77, user),
    ).resolves.toBeUndefined();
  });

  it('filtra listados por sucursales asignadas con parámetros y descarta alcance mixto', async () => {
    access.getEffectiveCrudPermissions.mockResolvedValue({
      canRead: true,
      canCreate: false,
      canUpdate: false,
      canDelete: false,
    });
    dataSource.query.mockImplementation(async (query: string) => {
      if (query.includes("OBJECT_ID(@0, 'U')")) return [{ T_EXISTS: 1 }];
      if (query.includes('FROM sys.columns')) {
        return [
          'TIPO_DESC',
          'PRC_DESC',
          'IMP_DESC',
          'PRIORIDAD',
          'COMBINABLE',
          'MAX_APLI_FOLIO',
          'CREADO_POR',
          'FCNR',
          'MOD_POR',
          'FCMOD',
        ].map((COL) => ({ COL }));
      }
      if (query.includes('SELECT COUNT_BIG(*) AS TOTAL')) return [{ TOTAL: 2 }];
      if (query.includes('INNER JOIN dbo.DAT_SUC ds')) {
        return [{ SUC: 'DF01' }, { SUC: 'DF04' }];
      }
      return [
        { ID_PROM: 1, SUC: 'DF01', EST: 1 },
        { ID_PROM: 2, SUC: 'DF01,DF04', EST: 1 },
        { ID_PROM: 3, SUC: 'DF01,DF05', EST: 1 },
      ];
    });

    const rows = await service.findAll({}, user as any);

    expect(rows.map((row) => row.idProm)).toEqual([1, 2]);
    const listing = dataSource.query.mock.calls.at(-1);
    expect(listing[0]).toContain("CHARINDEX(',' + @0 + ','");
    expect(listing[0]).not.toContain("CHARINDEX(',@0,'");
    expect(listing[1]).toEqual(['DF01', 'DF04']);
  });
});
