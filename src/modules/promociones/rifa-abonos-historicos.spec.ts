import { enlazarAbonosHistoricos } from './rifa-abonos-historicos';
import { RifaHistorialAbonosNoVerificable } from './rifa-abonos';

describe('enlace verificable de abonos anteriores', () => {
  const mov = { NDOC:'N1', IDFOL:'C1', CLIENT:7, CTA:'101001002', IMPT:60, RTXT:'Abono a cliente ticket P1', IDFOL_PS:null };
  it('enlaza todos los créditos de un pago solo si detalle y contabilidad concilian', async () => {
    const query = jest.fn().mockResolvedValueOnce([mov])
      .mockResolvedValueOnce([{ IDFOL:'P1', CLIEN:7, FCNM:'2026-12-05', ESTA:'CERRADO_PS' }])
      .mockResolvedValueOnce([{ IDFOL_CREDITO:'C1', IMPORTE:60 },{ IDFOL_CREDITO:'C2', IMPORTE:30 }])
      .mockResolvedValueOnce([mov,{...mov,NDOC:'N2',IDFOL:'C2',IMPT:30}])
      .mockResolvedValueOnce([{FORM:'EFECTIVO',IMPP:90,IMPC:0}])
      .mockResolvedValue([]);
    await enlazarAbonosHistoricos({query},'C1');
    expect(query).toHaveBeenCalledTimes(7);
    expect(query.mock.calls[5][1]).toEqual(['N1','P1','C1',7,'101001002',60]);
    expect(query.mock.calls[6][1]).toEqual(['N2','P1','C2',7,'101001002',30]);
  });
  it('marca para revisión si falta referencia y no inserta relaciones', async () => {
    const query = jest.fn().mockResolvedValueOnce([{...mov,RTXT:'abono anterior'}]);
    await expect(enlazarAbonosHistoricos({query},'C1')).rejects.toBeInstanceOf(RifaHistorialAbonosNoVerificable);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('marca para revisión si el detalle no concilia con contabilidad', async () => {
    const query = jest.fn().mockResolvedValueOnce([mov])
      .mockResolvedValueOnce([{IDFOL:'P1',CLIEN:7,FCNM:'2026-12-05'}])
      .mockResolvedValueOnce([{IDFOL_CREDITO:'C1',IMPORTE:50}])
      .mockResolvedValueOnce([mov])
      .mockResolvedValueOnce([{FORM:'EFECTIVO',IMPP:60,IMPC:0}]);
    await expect(enlazarAbonosHistoricos({query},'C1')).rejects.toBeInstanceOf(RifaHistorialAbonosNoVerificable);
    expect(query).toHaveBeenCalledTimes(5);
  });
});
