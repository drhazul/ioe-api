import { RifaHistorialAbonosNoVerificable } from './rifa-abonos';

type Ejecutor = { query: (sql: string, params?: unknown[]) => Promise<unknown[]> };
type Row = Record<string, unknown>;

function centavos(valor: unknown): number {
  const n = Number(valor);
  const c = Math.round(n * 100);
  if (valor == null || !Number.isFinite(n) || n <= 0 || !Number.isSafeInteger(c) || Math.abs(n * 100 - c) > 0.00001) {
    throw new RifaHistorialAbonosNoVerificable('Importe histórico de abono no verificable');
  }
  return c;
}

/** Enlaza solo movimientos históricos cuya referencia, detalle y formas concilian. */
export async function enlazarAbonosHistoricos(executor: Ejecutor, idfolCredito: string): Promise<void> {
  const movimientos = await executor.query(`
    SELECT d.NDOC,d.IDFOL,d.CLIENT,d.CTA,d.IMPT,d.RTXT,r.IDFOL_PS,r.IDFOL_CREDITO
    FROM dbo.DAT_CTRL_CTAS d WITH (UPDLOCK,HOLDLOCK)
    LEFT JOIN dbo.PV_CRED_ABONO_REL r WITH (UPDLOCK,HOLDLOCK) ON r.NDOC=d.NDOC
    WHERE d.IDFOL=@0 AND d.CTA='101001002' AND d.CLSD='601' AND d.IMPT>0`, [idfolCredito]) as Row[];
  const pagos = new Set<string>();
  for (const movimiento of movimientos) {
    if (movimiento.IDFOL_PS != null) {
      if (String(movimiento.IDFOL_CREDITO).trim() !== idfolCredito) throw new RangeError('Relación de abono inconsistente');
      continue;
    }
    const texto = String(movimiento.RTXT ?? '').trim();
    const coincidencia = /^Abono a cliente ticket (.+)$/i.exec(texto);
    if (!coincidencia || !coincidencia[1].trim()) {
      throw new RifaHistorialAbonosNoVerificable('Abono sin referencia verificable de pago');
    }
    pagos.add(coincidencia[1].trim());
  }
  for (const pago of pagos) {
    const cabecera = await executor.query(`
      SELECT IDFOL,CLIEN,ESTA,FCNM FROM dbo.PV_CTR_FOL_ASVR WITH (HOLDLOCK)
      WHERE IDFOL=@0 AND AUT='CR' AND ESTA IN ('PAGADO','CERRADO_PS','MB51PROCES')`, [pago]) as Row[];
    if (cabecera.length !== 1 || !cabecera[0].FCNM || cabecera[0].CLIEN == null) {
      throw new RifaHistorialAbonosNoVerificable('Cabecera histórica de pago no verificable');
    }
    const lineas = await executor.query(`
      SELECT LTRIM(RTRIM(ORD)) IDFOL_CREDITO,
        SUM(CONVERT(decimal(19,4),PVTA)*CONVERT(decimal(19,4),CTD)) IMPORTE
      FROM dbo.PV_TICKET_LOG WITH (HOLDLOCK)
      WHERE IDFOL=@0 AND UPPER(LTRIM(RTRIM(UPC)))='CR' GROUP BY LTRIM(RTRIM(ORD))`, [pago]) as Row[];
    const abonos = await executor.query(`
      SELECT d.NDOC,d.IDFOL,d.CLIENT,d.CTA,d.IMPT,r.IDFOL_PS,r.IDFOL_CREDITO
      FROM dbo.DAT_CTRL_CTAS d WITH (UPDLOCK,HOLDLOCK)
      LEFT JOIN dbo.PV_CRED_ABONO_REL r WITH (UPDLOCK,HOLDLOCK) ON r.NDOC=d.NDOC
      WHERE d.RTXT=N'Abono a cliente ticket '+@0 AND d.CTA='101001002' AND d.CLSD='601' AND d.IMPT>0`, [pago]) as Row[];
    const formas = await executor.query(`SELECT FORM,IMPP,IMPC FROM dbo.PV_CTR_FOL_FORM WITH (HOLDLOCK) WHERE IDFOL=@0`, [pago]) as Row[];
    if (!lineas.length || !abonos.length || !formas.length) {
      throw new RifaHistorialAbonosNoVerificable('Detalle o formas históricas no verificables');
    }
    const porLinea = new Map<string, number>();
    const porAbono = new Map<string, number>();
    for (const linea of lineas) {
      const id = String(linea.IDFOL_CREDITO ?? '').trim();
      if (!id || porLinea.has(id)) throw new RifaHistorialAbonosNoVerificable('Detalle de crédito ambiguo');
      porLinea.set(id, centavos(linea.IMPORTE));
    }
    for (const abono of abonos) {
      const id = String(abono.IDFOL ?? '').trim();
      if (!id || !String(abono.NDOC ?? '').trim() || abono.CLIENT == null || Number(abono.CLIENT) !== Number(cabecera[0].CLIEN)) {
        throw new RifaHistorialAbonosNoVerificable('Movimiento histórico no identificable');
      }
      if (abono.IDFOL_PS != null && (String(abono.IDFOL_PS).trim() !== pago || String(abono.IDFOL_CREDITO).trim() !== id)) {
        throw new RangeError('Relación histórica de abono inconsistente');
      }
      porAbono.set(id, (porAbono.get(id) ?? 0) + centavos(abono.IMPT));
    }
    if (porLinea.size !== porAbono.size || [...porLinea].some(([id, monto]) => porAbono.get(id) !== monto)) {
      throw new RifaHistorialAbonosNoVerificable('Abonos y detalle histórico no concilian');
    }
    for (const abono of abonos.filter(row => row.IDFOL_PS == null)) {
      await executor.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.PV_CRED_ABONO_REL WITH (UPDLOCK,HOLDLOCK) WHERE NDOC=@0)
        INSERT dbo.PV_CRED_ABONO_REL(NDOC,IDFOL_PS,IDFOL_CREDITO,CLIENT,CTA,IMPORTE,FECHA_PAGO)
        SELECT @0,@1,@2,@3,@4,@5,FCNM FROM dbo.PV_CTR_FOL_ASVR WHERE IDFOL=@1 AND FCNM IS NOT NULL`,
        [abono.NDOC, pago, abono.IDFOL, abono.CLIENT, abono.CTA, abono.IMPT]);
    }
  }
}
