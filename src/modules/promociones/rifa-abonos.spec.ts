import { consultarFormasAbonosCredito } from './rifa-abonos';
describe('formas pagadas en abonos del crédito',()=>{
 it('suma abonos y reparte pago mixto proporcionalmente entre dos créditos y otros servicios',async()=>{
  const query=jest.fn().mockResolvedValueOnce([{IDFOL_PS:'P1'},{IDFOL_PS:'P2'}])
    .mockResolvedValueOnce([{IDFOL_CREDITO:'A',IMPORTE:60},{IDFOL_CREDITO:'B',IMPORTE:30}])
    .mockResolvedValueOnce([{FORMA:'EFECTIVO',IMPORTE:60},{FORMA:'TARJETA',IMPORTE:40}])
    .mockResolvedValueOnce([{IDFOL_CREDITO:'A',IMPORTE:40}])
    .mockResolvedValueOnce([{FORMA:'EFECTIVO',IMPORTE:40}]);
  const out=await consultarFormasAbonosCredito({query},'A',10000);
  expect(Object.fromEntries(out.map(x=>[x.forma,x.importeNetoCentavos]))).toEqual({EFECTIVO:7600,TARJETA:2400});
 });
 it('reduce formas proporcionalmente si hubo devolución',async()=>{
  const query=jest.fn().mockResolvedValueOnce([{IDFOL_PS:'P1'}])
    .mockResolvedValueOnce([{IDFOL_CREDITO:'A',IMPORTE:100}])
    .mockResolvedValueOnce([{FORMA:'EFECTIVO',IMPORTE:60},{FORMA:'TARJETA',IMPORTE:40}]);
  const out=await consultarFormasAbonosCredito({query},'A',5000);
  expect(Object.fromEntries(out.map(x=>[x.forma,x.importeNetoCentavos]))).toEqual({EFECTIVO:3000,TARJETA:2000});
 });
 it('rechaza historial insuficiente y abonos mayores al pago',async()=>{
  const insuf=jest.fn().mockResolvedValueOnce([]);
  await expect(consultarFormasAbonosCredito({query:insuf},'A',100)).rejects.toThrow('sin abonos');
  const exces=jest.fn().mockResolvedValueOnce([{IDFOL_PS:'P1'}]).mockResolvedValueOnce([{IDFOL_CREDITO:'A',IMPORTE:20}]).mockResolvedValueOnce([{FORMA:'EFECTIVO',IMPORTE:10}]);
  await expect(consultarFormasAbonosCredito({query:exces},'A',1000)).rejects.toThrow('exceden');
 });
});
