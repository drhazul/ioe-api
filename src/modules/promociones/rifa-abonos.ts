import { repartirFormasProporcional } from './rifa-reparto';
type Ejecutor={query:(sql:string,params?:unknown[])=>Promise<unknown[]>};
type Forma={forma:string;importeNetoCentavos:number};

export class RifaHistorialAbonosNoVerificable extends Error {
  constructor(message: string) { super(message); this.name = 'RifaHistorialAbonosNoVerificable'; }
}

function centavos(value:unknown):number{
  if(value==null||!Number.isFinite(Number(value)))throw new RangeError('Importe de abono inválido');
  const n=Number(value),c=Math.round(n*100);
  if(n<0||!Number.isSafeInteger(c)||Math.abs(n*100-c)>0.00001)throw new RangeError('Importe de abono requiere centavos');
  return c;
}

/** Distribuye cada pago entre sus créditos y resto de servicios, y acumula formas del crédito. */
export async function consultarFormasAbonosCredito(executor:Ejecutor,idfolCredito:string,totalRestante:number):Promise<Forma[]>{
  if(!idfolCredito.trim()||!Number.isSafeInteger(totalRestante)||totalRestante<0)throw new RangeError('Crédito o total inválido');
  const pagos=await executor.query(`SELECT DISTINCT IDFOL_PS FROM dbo.PV_CRED_ABONO_REL WITH(HOLDLOCK)
    WHERE IDFOL_CREDITO=@0 AND ANULADO=0 ORDER BY IDFOL_PS`,[idfolCredito]) as Record<string,unknown>[];
  if(!pagos.length&&totalRestante>0)throw new RifaHistorialAbonosNoVerificable('Crédito sin abonos vinculados');
  const acumuladas=new Map<string,number>();
  for(const pago of pagos){
    const idPago=String(pago.IDFOL_PS??'').trim();if(!idPago)throw new RangeError('Pago de crédito inválido');
    const rel=await executor.query(`SELECT IDFOL_CREDITO,SUM(CONVERT(decimal(19,4),IMPORTE)) IMPORTE
      FROM dbo.PV_CRED_ABONO_REL WITH(HOLDLOCK) WHERE IDFOL_PS=@0 AND ANULADO=0 GROUP BY IDFOL_CREDITO`,[idPago]) as Record<string,unknown>[];
    const formaRows=await executor.query(`SELECT UPPER(LTRIM(RTRIM(FORM))) FORMA,
      SUM(CONVERT(decimal(19,4),ISNULL(IMPP,0)-ISNULL(IMPC,0))) IMPORTE
      FROM dbo.PV_CTR_FOL_FORM WITH(HOLDLOCK) WHERE IDFOL=@0 GROUP BY UPPER(LTRIM(RTRIM(FORM)))`,[idPago]) as Record<string,unknown>[];
    if (!formaRows.length) throw new RifaHistorialAbonosNoVerificable('Pago sin formas verificables');
    const ops=rel.map(r=>({id:'C:'+String(r.IDFOL_CREDITO??'').trim(),centavos:centavos(r.IMPORTE)}));
    if(ops.some(o=>o.id==='C:')||!ops.some(o=>o.id==='C:'+idfolCredito))throw new RangeError('Relación de crédito inconsistente');
    const formas=formaRows.map(r=>({forma:String(r.FORMA??'').trim().toUpperCase(),centavos:centavos(r.IMPORTE)}));
    const totalPago=formas.reduce((n,x)=>n+x.centavos,0),totalCreditos=ops.reduce((n,x)=>n+x.centavos,0);
    if(!Number.isSafeInteger(totalPago)||!Number.isSafeInteger(totalCreditos)||totalCreditos>totalPago)throw new RangeError('Abonos exceden el pago');
    if(totalPago>totalCreditos)ops.push({id:'O:OTRAS_OPERACIONES',centavos:totalPago-totalCreditos});
    const reparto=repartirFormasProporcional(ops,formas);
    for(const item of reparto.filter(r=>r.id==='C:'+idfolCredito)){
      const valor=(acumuladas.get(item.forma)??0)+item.centavos;
      if(!Number.isSafeInteger(valor))throw new RangeError('Abonos exceden precisión segura');
      acumuladas.set(item.forma,valor);
    }
  }
  const pagado=[...acumuladas.values()].reduce((n,x)=>n+x,0);
  if(!Number.isSafeInteger(pagado))throw new RangeError('Abonos exceden precisión segura');
  if(pagado<totalRestante)throw new RifaHistorialAbonosNoVerificable('Abonos históricos no concilian con importe restante');
  if(pagado===totalRestante)return [...acumuladas].map(([forma,importeNetoCentavos])=>({forma,importeNetoCentavos}));
  // Si devolución redujo monto, conserva proporción de formas sobre neto restante.
  return repartirFormasProporcional([...acumuladas].map(([id,centavos])=>({id,centavos})),[
    {forma:'PARTICIPA',centavos:totalRestante},{forma:'REDUCCION',centavos:pagado-totalRestante},
  ]).filter(x=>x.forma==='PARTICIPA').map(x=>({forma:x.id,importeNetoCentavos:x.centavos}));
}
