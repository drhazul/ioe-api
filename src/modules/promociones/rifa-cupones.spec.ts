import { obtenerCuponesEmitidos } from './rifa-cupones';
describe('cupones de eventos emitidos', () => {
 const evento={idProm:5,idEvento:'9',repetido:false};
 const row={CANTIDAD:2,IDFOL_ORIGEN:'VF-1',FECHA:'2026-12-01',DESC_PROMO:'Rifa',DETALLE_PROMO:'Detalle',SUC:'01'};
 it('entrega detalle y folios como cadenas sin perder precisión', async () => {
  const query=jest.fn().mockResolvedValue([{...row,FOLIO:'9007199254740993'},{...row,FOLIO:'9007199254740994'}]);
  expect(await obtenerCuponesEmitidos({query},[evento])).toEqual([{idPromocion:5,promocion:'Rifa',descripcion:'Detalle',sucursal:'01',fechaComercial:'2026-12-01',idfol:'VF-1',folios:['9007199254740993','9007199254740994']}]);
 });
 it('no genera salida para retry ni emisión sin folios',async()=>{
  const query=jest.fn().mockResolvedValue([{...row,CANTIDAD:0,FOLIO:null}]);
  expect(await obtenerCuponesEmitidos({query},[{...evento,repetido:true},evento])).toEqual([]);
  expect(query).toHaveBeenCalledTimes(1);
 });
 it('rechaza cantidad o folios inconsistentes',async()=>{
  const query=jest.fn().mockResolvedValue([{...row,FOLIO:'1'}]);
  await expect(obtenerCuponesEmitidos({query},[evento])).rejects.toThrow('inconsistentes');
 });
});
