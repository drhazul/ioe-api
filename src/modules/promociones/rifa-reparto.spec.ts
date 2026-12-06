import { repartirFormasProporcional } from './rifa-reparto';
describe('reparto proporcional de pagos',()=>{
 it('concilia operación, forma y total para pago mixto',()=>{
  const r=repartirFormasProporcional([{id:'A',centavos:20000},{id:'B',centavos:10000}], [{forma:'EFECTIVO',centavos:15000},{forma:'TARJETA',centavos:15000}]);
  expect(r).toEqual([{id:'A',forma:'EFECTIVO',centavos:10000},{id:'B',forma:'EFECTIVO',centavos:5000},{id:'A',forma:'TARJETA',centavos:10000},{id:'B',forma:'TARJETA',centavos:5000}]);
 });
 it('distribuye centavos residuales determinísticamente',()=>{
  const ops=[{id:'B',centavos:1},{id:'A',centavos:1},{id:'C',centavos:1}],formas=[{forma:'TARJETA',centavos:2},{forma:'EFECTIVO',centavos:1}];
  const r=repartirFormasProporcional(ops,formas);
  expect(r).toEqual([{id:'A',forma:'EFECTIVO',centavos:1},{id:'B',forma:'TARJETA',centavos:1},{id:'C',forma:'TARJETA',centavos:1}]);
  expect(repartirFormasProporcional([...ops].reverse(),[...formas].reverse())).toEqual(r);
 });
 it('rechaza totales distintos, identificadores duplicados y valores inválidos',()=>{
  expect(()=>repartirFormasProporcional([{id:'A',centavos:2}],[{forma:'EFECTIVO',centavos:1}])).toThrow('no concilian');
  expect(()=>repartirFormasProporcional([{id:'A',centavos:1},{id:'A',centavos:1}],[{forma:'EFECTIVO',centavos:2}])).toThrow('inválidas');
  expect(()=>repartirFormasProporcional([{id:'A',centavos:-1}],[{forma:'EFECTIVO',centavos:0}])).toThrow('inválidas');
 });
 it('conserva ambas dimensiones para todos los repartos pequeños de tres operaciones',()=>{
  for(let a=0;a<=5;a++)for(let b=0;b<=5;b++)for(let c=0;c<=5;c++){
   const total=a+b+c;
   for(let cash=0;cash<=total;cash++){
    const r=repartirFormasProporcional([{id:'A',centavos:a},{id:'B',centavos:b},{id:'C',centavos:c}],
      [{forma:'EFECTIVO',centavos:cash},{forma:'TARJETA',centavos:total-cash}]);
    for(const [id,expected] of [['A',a],['B',b],['C',c]] as const)expect(r.filter(x=>x.id===id).reduce((n,x)=>n+x.centavos,0)).toBe(expected);
    expect(r.filter(x=>x.forma==='EFECTIVO').reduce((n,x)=>n+x.centavos,0)).toBe(cash);
    expect(r.filter(x=>x.forma==='TARJETA').reduce((n,x)=>n+x.centavos,0)).toBe(total-cash);
   }
  }
 });
});
