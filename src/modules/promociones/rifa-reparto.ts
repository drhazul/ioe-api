/** Distribuye formas entre operaciones por importe, conservando centavos en ambas dimensiones. */
export function repartirFormasProporcional(
  operaciones: { id: string; centavos: number }[],
  formas: { forma: string; centavos: number }[],
): { id: string; forma: string; centavos: number }[] {
  const ops = operaciones.map(x => ({ id: x.id.trim(), restante: x.centavos })).sort((a,b)=>a.id.localeCompare(b.id,'en'));
  const pags = formas.map(x => ({ forma: x.forma.trim().toUpperCase(), centavos: x.centavos })).sort((a,b)=>a.forma.localeCompare(b.forma,'en'));
  const valida = (n:number) => Number.isSafeInteger(n) && n>=0;
  if (ops.some(x=>!x.id||!valida(x.restante)) || pags.some(x=>!x.forma||!valida(x.centavos)) ||
      new Set(ops.map(x=>x.id)).size!==ops.length || new Set(pags.map(x=>x.forma)).size!==pags.length) {
    throw new RangeError('Operaciones o formas inválidas para reparto');
  }
  const totalOps=ops.reduce((n,x)=>n+BigInt(x.restante),0n),totalFormas=pags.reduce((n,x)=>n+BigInt(x.centavos),0n);
  if(totalOps!==totalFormas || totalOps>BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Importes de reparto no concilian');
  const resultado:{id:string;forma:string;centavos:number}[]=[];
  let pendiente=totalOps;
  for(const pago of pags){
    if(pago.centavos===0)continue;
    if(pendiente===0n)throw new RangeError('Reparto excede importe restante');
    const monto=BigInt(pago.centavos);
    const partes=ops.map((op,index)=>{
      const producto=monto*BigInt(op.restante);
      return {index, base:producto/pendiente, residuo:producto%pendiente, id:op.id};
    });
    let faltante=Number(monto-partes.reduce((n,p)=>n+p.base,0n));
    const orden=[...partes].sort((a,b)=>a.residuo===b.residuo ? a.id.localeCompare(b.id,'en') : a.residuo>b.residuo ? -1 : 1);
    for(const parte of orden){if(!faltante)break; if(parte.base<BigInt(ops[parte.index].restante)){parte.base++;faltante--;}}
    if(faltante)throw new RangeError('No se pudieron distribuir centavos');
    for(const p of partes){
      const asignado=Number(p.base);
      ops[p.index].restante-=asignado;
      if(asignado)resultado.push({id:ops[p.index].id,forma:pago.forma,centavos:asignado});
    }
    pendiente-=monto;
  }
  if(ops.some(x=>x.restante!==0))throw new RangeError('Reparto incompleto');
  return resultado;
}
