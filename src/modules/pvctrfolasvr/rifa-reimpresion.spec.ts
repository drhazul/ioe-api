import { ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PvCotizacionesCierreService } from './pv-cotizaciones-cierre.service';
import { PvCotizacionesCierreController } from './pv-cotizaciones-cierre.controller';
import { CajonEstadoSupervisorGuard } from '../cajon-estado/guards/cajon-estado-supervisor.guard';
import { GUARDS_METADATA } from '@nestjs/common/constants';

describe('reimpresión de folios activos de rifa', () => {
  it('exige guardia de autorización de supervisor en endpoint', () => {
    const guards=Reflect.getMetadata(GUARDS_METADATA, PvCotizacionesCierreController.prototype.reimpresionRifa);
    expect(guards).toContain(CajonEstadoSupervisorGuard);
  });
  it('agrupa folios como texto por emisión sin generar registros', async () => {
    const row={ID_EVENTO:'9',ID_PROM:7,IDFOL_ORIGEN:'VF-1',FECHA:'2026-12-01',DESC_PROMO:'Rifa',DETALLE_PROMO:'Detalle',SUC:'01'};
    const query=jest.fn().mockResolvedValueOnce([{IDFOL:'PS-1',SUC:'01'}])
      .mockResolvedValueOnce([{...row,FOLIO:'2'},{...row,FOLIO:'4'}]);
    const service=new PvCotizacionesCierreService({query} as unknown as DataSource, {} as never, {getEffectiveCrudPermissions: async () => ({canRead:true, canUpdate:true}), getUserBranchScope: async () => ({accesoTotal:false,sucursales:[]})} as never);
    const out=await service.getRifaReimpresion('PS-1',{sub:1,username:'OP',roleId:1,suc:'01'} as any);
    expect(out.cuponesRifa[0].folios).toEqual(['2','4']);
    expect(query.mock.calls[1][0]).toContain("f.ESTADO='ACTIVO'");
    expect(query.mock.calls[1][0]).not.toMatch(/INSERT|UPDATE|DELETE/i);
  });
  it('rechaza sucursal ajena antes de consultar folios', async () => {
    const query=jest.fn().mockResolvedValue([{IDFOL:'PS-1',SUC:'02'}]);
    const service=new PvCotizacionesCierreService({query} as unknown as DataSource, {} as never, {getEffectiveCrudPermissions: async () => ({canRead:true, canUpdate:true}), getUserBranchScope: async () => ({accesoTotal:false,sucursales:[]})} as never);
    await expect(service.getRifaReimpresion('PS-1',{sub:1,username:'OP',roleId:2,suc:'01'} as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
