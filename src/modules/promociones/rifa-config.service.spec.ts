import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { PromocionesService } from './promociones.service';

describe('configuración de rifa: acceso y transacción', () => {
  const user = { sub: 1 } as any;
  const payload = { MONTO_MINIMO: 2000, IMPORTE_POR_FOLIO: 500 };
  const allowCrud = () => ({
    getEffectiveCrudPermissions: jest.fn().mockResolvedValue({
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }),
  });
  let runner: any;
  let dataSource: any;
  let service: PromocionesService;
  const devConfig = (overrides: Record<string, unknown> = {}) => {
    const values: Record<string, unknown> = {
      DB_HOST: '172.16.100.40',
      DB_PORT: 1434,
      DB_NAME: 'IOEDESARROLLO',
      NODE_ENV: 'development',
      IOE_RIFA_VENTA_HABILITADA: true,
      IOE_RIFA_CREDITO_HABILITADA: true,
      IOE_RIFA_DEVOLUCION_HABILITADA: true,
      ...overrides,
    };
    return { get: (key: string) => values[key] };
  };

  beforeEach(() => {
    runner = {
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest
        .fn()
        .mockResolvedValueOnce([{ T_PROM: 'RIFA' }])
        .mockResolvedValue([]),
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    };
    dataSource = { createQueryRunner: jest.fn().mockReturnValue(runner) };
    service = new PromocionesService(dataSource, undefined, allowCrud() as any);
    jest
      .spyOn(service as any, 'assertPromoScopeAccess')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'ensurePromoExists')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'ensureTableExists')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service, 'getRifaConfig')
      .mockResolvedValue({ ID_PROM: 7, HABILITADA: false });
  });

  it('rechaza sucursal no autorizada antes de iniciar escritura', async () => {
    (service as any).assertPromoScopeAccess.mockRejectedValue(
      new ForbiddenException(),
    );
    await expect(
      service.saveRifaConfig('7', payload, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });

  it('inserta con bloqueo transaccional sin habilitar emisión', async () => {
    await service.saveRifaConfig('7', payload, user);
    expect(runner.query.mock.calls[1][0]).toContain('UPDLOCK, HOLDLOCK');
    expect(runner.query.mock.calls[2][0]).toContain(
      'INSERT INTO dbo.PROMO_RIFA_CONFIG',
    );
    expect(runner.query.mock.calls[2][0]).not.toContain('HABILITADA');
    expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('revierte y libera conexión si falla el guardado', async () => {
    runner.query
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('SQL'));
    await expect(service.saveRifaConfig('7', payload, user)).rejects.toThrow(
      'SQL',
    );
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('no configura rifa en una promoción de descuento', async () => {
    runner.query.mockReset().mockResolvedValueOnce([{ T_PROM: 'DESCUENTO' }]);
    await expect(service.saveRifaConfig('7', payload, user)).rejects.toThrow(
      'tipo RIFA',
    );
    expect(runner.query).toHaveBeenCalledTimes(1);
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  });

  it('rechaza selección vacía si no participan todas', async () => {
    await expect(
      service.saveRifaConfig(
        '7',
        { ...payload, TODAS_FORMAS: false, FORMAS: [] },
        user,
      ),
    ).rejects.toThrow('seleccione');
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });
  it('guarda selección validando cada identificador activo', async () => {
    runner.query
      .mockReset()
      .mockResolvedValueOnce([{ T_PROM: 'RIFA' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ IDFORM: 4 }])
      .mockResolvedValue([]);
    await service.saveRifaConfig(
      '7',
      { ...payload, TODAS_FORMAS: false, FORMAS: [4] },
      user,
    );
    const calls = runner.query.mock.calls.map(([statement]) =>
      String(statement),
    );
    expect(
      calls.some((statement) =>
        statement.includes('DAT_FORM WITH (UPDLOCK,HOLDLOCK)'),
      ),
    ).toBe(true);
    expect(
      calls.some((statement) =>
        statement.includes('INSERT dbo.PROMO_RIFA_FORMA'),
      ),
    ).toBe(true);
  });
  it('no habilita rifa sin los tres flujos de desarrollo', async () => {
    await expect(
      service.saveRifaConfig(
        '7',
        { ...payload, TODAS_FORMAS: true, FORMAS: [], HABILITADA: true },
        user,
      ),
    ).rejects.toThrow('flujos habilitados');
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });
  it('habilita solo en desarrollo cuando existe criterio activo', async () => {
    service = new PromocionesService(
      dataSource,
      devConfig() as any,
      allowCrud() as any,
    );
    jest
      .spyOn(service as any, 'assertPromoScopeAccess')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'ensurePromoExists')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'ensureTableExists')
      .mockResolvedValue(undefined);
    jest
      .spyOn(service, 'getRifaConfig')
      .mockResolvedValue({ ID_PROM: 7, HABILITADA: true } as any);
    runner.query.mockReset().mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT T_PROM')) return [{ T_PROM: 'RIFA' }];
      if (sql.includes('DB_NAME()')) return [{ BASE_DATOS: 'IOEDESARROLLO' }];
      if (sql.includes('SELECT TOP 1 ID_CRITERIO')) return [{ ID_CRITERIO: 1 }];
      return [];
    });
    await service.saveRifaConfig(
      '7',
      { ...payload, TODAS_FORMAS: true, FORMAS: [], HABILITADA: true },
      user,
    );
    expect(
      runner.query.mock.calls.some(([sql]: [string]) =>
        sql.includes('SET HABILITADA=@1'),
      ),
    ).toBe(true);
    expect(runner.commitTransaction).toHaveBeenCalled();
  });
  it.each([
    {
      db: 'IOELOCAL',
      criterio: true,
      mensaje: 'no disponible en este destino',
    },
    { db: 'IOEDESARROLLO', criterio: false, mensaje: 'criterios' },
  ])(
    'rechaza activación fuera de condiciones: %p',
    async ({ db, criterio, mensaje }) => {
      service = new PromocionesService(
        dataSource,
        devConfig() as any,
        allowCrud() as any,
      );
      jest
        .spyOn(service as any, 'assertPromoScopeAccess')
        .mockResolvedValue(undefined);
      jest
        .spyOn(service as any, 'ensurePromoExists')
        .mockResolvedValue(undefined);
      jest
        .spyOn(service as any, 'ensureTableExists')
        .mockResolvedValue(undefined);
      runner.query.mockReset().mockImplementation(async (sql: string) => {
        if (sql.includes('SELECT T_PROM')) return [{ T_PROM: 'RIFA' }];
        if (sql.includes('DB_NAME()')) return [{ BASE_DATOS: db }];
        if (sql.includes('SELECT TOP 1 ID_CRITERIO'))
          return criterio ? [{ ID_CRITERIO: 1 }] : [];
        return [];
      });
      await expect(
        service.saveRifaConfig(
          '7',
          { ...payload, TODAS_FORMAS: true, FORMAS: [], HABILITADA: true },
          user,
        ),
      ).rejects.toThrow(mensaje);
      expect(runner.rollbackTransaction).toHaveBeenCalled();
      expect(runner.commitTransaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    { label: 'destino desarrollo', config: devConfig(), enabled: true },
    {
      label: 'servidor distinto',
      config: devConfig({ DB_HOST: '172.16.100.41' }),
      enabled: false,
    },
    {
      label: 'producción',
      config: devConfig({ NODE_ENV: 'production' }),
      enabled: false,
    },
    {
      label: 'flujo de venta apagado',
      config: devConfig({ IOE_RIFA_VENTA_HABILITADA: false }),
      enabled: false,
    },
  ])('restringe banderas RIFA por destino: $label', ({ config, enabled }) => {
    service = new PromocionesService(dataSource, config as any);
    expect((service as any).rifaFlujosHabilitados()).toBe(enabled);
  });
});
