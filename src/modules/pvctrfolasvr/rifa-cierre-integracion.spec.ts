import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PvCotizacionesCierreService } from './pv-cotizaciones-cierre.service';
import { prepararRifaVenta } from '../promociones/rifa-venta';

jest.mock('../promociones/rifa-venta', () => ({
  prepararRifaVenta: jest.fn().mockResolvedValue([]),
}));

describe('cierre de cotización con rifa protegida', () => {
  const user = { sub: 1, username: 'OP', roleId: 1, suc: '01' } as any;
  const dto = { tipotran: 'CA', suc: '01', formas: [{ form: 'EFECTIVO', impp: 100 }] } as any;
  const resultado = { idfol: 'CA-1', tipotran: 'CA', rqfac: false,
    totales: { total: 100, ivaIntegrado: 1 }, sumPagos: 100, cambio: 0 };
  function setup(enabled: boolean) {
    const events: string[] = [];
    const runner: any = { isTransactionActive: false,
      connect: jest.fn(), release: jest.fn(),
      startTransaction: jest.fn(async () => { runner.isTransactionActive = true; events.push('inicio'); }),
      commitTransaction: jest.fn(async () => { runner.isTransactionActive = false; events.push('commit'); }),
      rollbackTransaction: jest.fn(async () => { runner.isTransactionActive = false; events.push('rollback'); }),
      query: jest.fn().mockResolvedValue([{ BASE_DATOS: 'IOEDESARROLLO' }]) };
    const service: any = new PvCotizacionesCierreService(
      { createQueryRunner: () => runner } as unknown as DataSource,
      { get: (key: string) => ({DB_HOST:'172.16.100.40',DB_PORT:1434,DB_NAME:'IOEDESARROLLO',NODE_ENV:'development',IOE_RIFA_VENTA_HABILITADA:enabled} as Record<string,unknown>)[key] } as unknown as ConfigService,
      {getEffectiveCrudPermissions: async () => ({canRead:true, canUpdate:true}), getUserBranchScope: async () => ({accesoTotal:false,sucursales:[]})} as never,
    );
    service.resolveContext = jest.fn().mockResolvedValue({ idfol: 'CP-1', suc: '01', clien: 2, totalBase: 100, ivaIntegrado: 1 });
    service.assertTipoTranAllowed = jest.fn();
    service.procedureExists = jest.fn().mockResolvedValue(true);
    service.executeCloseWithStoredProcedure = jest.fn(async () => { events.push('cierre'); return resultado; });
    service.aplicarRifaVenta = jest.fn(async () => { events.push('rifa'); return []; });
    service.executeMb51Transmission = jest.fn(async () => { events.push('mb51'); return {}; });
    return { service, runner, events };
  }
  it('desactivada conserva cierre sin transacción adicional', async () => {
    const { service, runner, events } = setup(false);
    await service.close('CP-1', dto, user);
    expect(events).toEqual(['cierre', 'mb51']);
    expect(runner.startTransaction).not.toHaveBeenCalled();
    expect(service.aplicarRifaVenta).not.toHaveBeenCalled();
  });
  it('activa confirma cierre y emisión juntos antes de MB51', async () => {
    const { service, events } = setup(true);
    await service.close('CP-1', dto, user);
    expect(events).toEqual(['inicio', 'cierre', 'rifa', 'commit', 'mb51']);
  });
  it('revierte cierre al fallar rifa y no ejecuta MB51', async () => {
    const { service, events } = setup(true);
    service.aplicarRifaVenta.mockImplementation(async () => { events.push('rifa'); throw new Error('fallo de rifa'); });
    await expect(service.close('CP-1', dto, user)).rejects.toThrow('fallo de rifa');
    expect(events).toEqual(['inicio', 'cierre', 'rifa', 'rollback']);
  });
  it('rechaza otra base antes del cierre', async () => {
    const { service, runner, events } = setup(true);
    runner.query.mockResolvedValue([{ BASE_DATOS: 'IOELOCAL' }]);
    await expect(service.close('CP-1', dto, user)).rejects.toThrow('RIFA_VENTA_BASE_NO_PERMITIDA');
    expect(events).toEqual(['inicio', 'rollback']);
  });
});

describe('preparación de pagos de rifa desde cierre', () => {
  const service: any = new PvCotizacionesCierreService({} as DataSource, {} as never, {getEffectiveCrudPermissions: async () => ({canRead:true, canUpdate:true}), getUserBranchScope: async () => ({accesoTotal:false,sucursales:[]})} as never);
  beforeEach(() => jest.clearAllMocks());

  it('usa folio final, fecha comercial y pagos netos guardados con IVA de cierre', async () => {
    const executor = { query: jest.fn()
      .mockResolvedValueOnce([{ FECHA_COMERCIAL: '2026-12-01' }])
      .mockResolvedValueOnce([{ FORM: 'EFECTIVO', NETO: '116.00' }]) };
    service.resolveFolioFormTable = jest.fn().mockResolvedValue('dbo.PV_CTR_FOL_FORM_SVR');
    await service.aplicarRifaVenta(executor, {
      idfol: 'VF-1', tipotran: 'VF', rqfac: true,
      totales: { total: 116, ivaIntegrado: 0 },
    });
    expect(executor.query.mock.calls[1][0]).toContain('ISNULL(IMPP,0)-ISNULL(IMPC,0)');
    expect(executor.query.mock.calls[1][1]).toEqual(['VF-1']);
    expect(prepararRifaVenta).toHaveBeenCalledWith(executor, {
      idfolFinal: 'VF-1', fechaComercial: '2026-12-01', tipo: 'VF',
      ivaIntegrado: 0, requiereFactura: true, totalCentavos: 11600,
      formas: [{ forma: 'EFECTIVO', importeNetoCentavos: 11600 }],
    });
  });
  it('rechaza pago neto negativo antes de emitir', async () => {
    const executor = { query: jest.fn().mockResolvedValueOnce([{ FECHA_COMERCIAL: '2026-12-01' }])
      .mockResolvedValueOnce([{ FORM: 'EFECTIVO', NETO: '-1' }]) };
    service.resolveFolioFormTable = jest.fn().mockResolvedValue('dbo.PV_CTR_FOL_FORM_SVR');
    await expect(service.aplicarRifaVenta(executor, {
      idfol: 'VF-1', tipotran: 'VF', rqfac: false, totales: { total: 0, ivaIntegrado: 1 },
    })).rejects.toThrow('RIFA_VENTA_FORMA_INVALIDA');
    expect(prepararRifaVenta).not.toHaveBeenCalled();
  });
});

describe('resultado VF con sincronización fiscal previa', () => {
  const service: any = new PvCotizacionesCierreService({} as DataSource, {} as never, {getEffectiveCrudPermissions: async () => ({canRead:true, canUpdate:true}), getUserBranchScope: async () => ({accesoTotal:false,sucursales:[]})} as never);
  const input = { idfol:'CP-1', suc:'01', tipotran:'VF', rqfac:true, opv:'OP', formas:[{form:'EFECTIVO',impp:120,aut:null}] };
  const fiscal = { IDFOL:'VF-1', IMPT:116, REQF:1, ORIGEN_AUT:'VF', IVA_INTEGRADO:0, TOTAL_BASE:100 };
  it('recupera totales y cambio desde datos confirmables en transacción', async () => {
    const query=jest.fn().mockResolvedValueOnce([{ IDFOL:'VF-1', SYNC_APPLIED:1 }]).mockResolvedValueOnce([fiscal]);
    const result=await service.executeCloseWithStoredProcedure({query},input,true);
    expect(result.idfol).toBe('VF-1');
    expect(result.totales.total).toBe(116);
    expect(result.cambio).toBe(4);
  });
  it('rechaza discrepancia fiscal antes del commit', async () => {
    const query=jest.fn().mockResolvedValueOnce([{ IDFOL:'VF-1', SYNC_APPLIED:1 }]).mockResolvedValueOnce([{...fiscal,IMPT:115}]);
    await expect(service.executeCloseWithStoredProcedure({query},input,true)).rejects.toThrow('RIFA_CIERRE_TOTALES_NO_CONCILIAN');
  });
});
