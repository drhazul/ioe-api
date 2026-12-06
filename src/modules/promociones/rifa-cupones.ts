type Ejecutor = { query: (sql: string, params?: unknown[]) => Promise<unknown[]> };
type Emision = { idProm: number; idEvento: string; repetido: boolean };
export type CuponEmitido = {
  idPromocion: number; promocion: string; descripcion: string; sucursal: string;
  fechaComercial: string; idfol: string; folios: string[];
};

/** Se llama dentro de la transacción que creó los folios, solo para emisión nueva. */
export async function obtenerCuponesEmitidos(executor: Ejecutor, emisiones: Emision[]): Promise<CuponEmitido[]> {
  const cupones: CuponEmitido[] = [];
  for (const emision of emisiones) {
    if (emision.repetido) continue;
    if (!Number.isSafeInteger(emision.idProm) || emision.idProm <= 0 || !/^\d+$/.test(emision.idEvento)) throw new RangeError('Identidad de emisión inválida');
    const rows = await executor.query(`
      SELECT e.ID_PROM,e.CANTIDAD,e.IDFOL_ORIGEN,CONVERT(char(10),e.FECHA_COMERCIAL,23) AS FECHA,
             c.DESC_PROMO,c.DETALLE_PROMO,p.SUC,
             CONVERT(varchar(20),f.CONSECUTIVO) AS FOLIO
      FROM dbo.PROMO_RIFA_EVENTO e
      JOIN dbo.PROMO_CAB c ON c.ID_PROM=e.ID_PROM
      JOIN dbo.PV_CTR_FOL_ASVR p ON p.IDFOL=e.IDFOL_ORIGEN
      LEFT JOIN dbo.PROMO_RIFA_FOLIO f ON f.ID_EVENTO_EMISION=e.ID_EVENTO AND f.ESTADO='ACTIVO'
      WHERE e.ID_EVENTO=@0 AND e.ID_PROM=@1 ORDER BY f.CONSECUTIVO`, [emision.idEvento, emision.idProm]) as Record<string, unknown>[];
    if (!rows.length) throw new RangeError('Emisión de rifa no disponible para impresión');
    const first=rows[0], cantidad=Number(first.CANTIDAD);
    const folios=rows.filter(r=>r.FOLIO!=null).map(r=>String(r.FOLIO));
    if (!Number.isSafeInteger(cantidad) || cantidad < 0 || folios.length!==cantidad ||
        folios.some(f=>!/^\d+$/.test(f)||BigInt(f)<=0n) || new Set(folios).size!==folios.length) {
      throw new RangeError('Folios de rifa inconsistentes para impresión');
    }
    if (!cantidad) continue;
    const idfol=String(first.IDFOL_ORIGEN ?? '').trim(), sucursal=String(first.SUC ?? '').trim(), fechaComercial=String(first.FECHA ?? '').trim();
    if (!idfol || !sucursal || !/^\d{4}-\d{2}-\d{2}$/.test(fechaComercial)) throw new RangeError('Datos de cupón incompletos');
    cupones.push({ idPromocion:emision.idProm, promocion:String(first.DESC_PROMO ?? ''), descripcion:String(first.DETALLE_PROMO ?? ''), sucursal, fechaComercial, idfol, folios });
  }
  return cupones;
}
