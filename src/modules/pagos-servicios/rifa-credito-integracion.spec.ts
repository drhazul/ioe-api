import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { prepararRifaLiquidaciones } from '../promociones/rifa-creditos';
import { PagosServiciosService } from './pagos-servicios.service';

jest.mock('../promociones/rifa-creditos', () => ({ prepararRifaLiquidaciones: jest.fn() }));
describe('pago de servicios con rifa protegida', () => {
  const user = { sub: 1, username: 'OP', roleId: 1, suc: '01' } as any;
  const dto = { formas: [{ form: 'EFECTIVO', impp: 100 }] } as any;
  function setup(enabled: boolean) {
    const events: string[] = [];
    const runner: any = { isTransactionActive: false, connect: jest.fn(), release: jest.fn(),
      startTransaction: jest.fn(async () => { runner.isTransactionActive=true; events.push('inicio'); }),
      commitTransaction: jest.fn(async () => { runner.isTransactionActive=false; events.push('commit'); }),
      rollbackTransaction: jest.fn(async () => { runner.isTransactionActive=false; events.push('rollback'); }),
      query: jest.fn(async (q: string) => { if(q.includes('DB_NAME')) return [{ BASE_DATOS:'IOEDESARROLLO' }]; events.push('pago'); return [{ IDFOL:'PS-FINAL' }]; }) };
    const ds: any = { createQueryRunner: () => runner, query: jest.fn(async () => { events.push('pago'); return [{ IDFOL:'PS-FINAL' }]; }) };
    const config: Record<string, unknown> = { DB_HOST: '172.16.100.40', DB_PORT: 1434, DB_NAME: 'IOEDESARROLLO', NODE_ENV: 'development', IOE_RIFA_CREDITO_HABILITADA: enabled };
    const svc: any = new PagosServiciosService(ds as DataSource, {} as AuditService, {get:(key: string)=>config[key]} as unknown as ConfigService, {} as any);
    svc.loadFolio=jest.fn().mockResolvedValue({ IDFOL:'PS-INICIAL', IDFOLINICIAL:'PS-INICIAL', SUC:'01' });
    svc.fetchSummary=jest.fn(async () => { events.push('resumen'); return {}; });
    svc.auditMutation=jest.fn().mockResolvedValue(undefined);
    (prepararRifaLiquidaciones as jest.Mock).mockImplementation(async () => {events.push('rifa'); return {emisiones:[],revisiones:[]};});
    return {svc,runner,events};
  }
  beforeEach(() => jest.clearAllMocks());
  it('desactivada mantiene pago sin transacción externa', async () => {
    const {svc,runner,events}=setup(false);
    await svc.finalizarPago('PS-INICIAL',dto,user,null);
    expect(events).toEqual(['pago','resumen']);
    expect(runner.startTransaction).not.toHaveBeenCalled();
  });
  it('confirma pago y rifa antes de consultar resumen', async () => {
    const {svc,runner,events}=setup(true);
    await svc.finalizarPago('PS-INICIAL',dto,user,null);
    expect(events).toEqual(['inicio','pago','rifa','commit','resumen']);
    expect(prepararRifaLiquidaciones).toHaveBeenCalledWith(runner,'PS-FINAL');
  });
  it('revierte pago si falla cálculo de rifa', async () => {
    const {svc,events}=setup(true);
    (prepararRifaLiquidaciones as jest.Mock).mockImplementation(async()=>{events.push('rifa');throw Error('fallo rifa');});
    await expect(svc.finalizarPago('PS-INICIAL',dto,user,null)).rejects.toThrow();
    expect(events).toEqual(['inicio','pago','rifa','rollback']);
  });
  it('no reporta pago fallido si resumen y auditoría fallan después del commit', async () => {
    const {svc,events}=setup(true);
    svc.fetchSummary.mockRejectedValue(Error('resumen'));
    svc.auditMutation.mockRejectedValue(Error('auditoría'));
    const response=await svc.finalizarPago('PS-INICIAL',dto,user,null);
    expect(response.ok).toBe(true);
    expect(response.advertencias).toEqual(['RESUMEN_PENDIENTE','AUDITORIA_PENDIENTE']);
    expect(events).toEqual(['inicio','pago','rifa','commit']);
  });
});
