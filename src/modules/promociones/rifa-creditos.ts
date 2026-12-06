import { totalElegibleConIva } from './rifa-calculo';
import { prepararRifaVenta } from './rifa-venta';
import { consultarRenglonesRifa } from './rifa-elegibilidad';
import { consultarFormasAbonosCredito, RifaHistorialAbonosNoVerificable } from './rifa-abonos';
import { enlazarAbonosHistoricos } from './rifa-abonos-historicos';

type Ejecutor = { query: (sql: string, params?: unknown[]) => Promise<unknown[]> };

/** Identifica primeras liquidaciones confirmadas por el pago, dentro de su transacción. */
export async function consultarCreditosLiquidadosRifa(executor: Ejecutor, idfolPago: string) {
  if (!idfolPago.trim()) throw new RangeError('Folio de pago requerido');
  const rows = await executor.query(`
    SELECT a.IDFOL AS IDFOL_ORIGEN, p.ORIGEN_AUT, p.SUC, p.REQF,
           CONVERT(char(10), a.FECHA_DESPUES, 23) AS FECHA_COMERCIAL,
           CASE WHEN p.FCNPGOCRED = a.FECHA_DESPUES THEN 1 ELSE 0 END AS FECHA_COINCIDE,
           CASE WHEN EXISTS (SELECT 1 FROM dbo.PV_CRED_ABONO_REL r
             WHERE r.IDFOL_PS=a.IDFOL_PS AND r.IDFOL_CREDITO=a.IDFOL
               AND r.CLIENT=a.CLIENT AND r.CTA=a.CTA AND r.ANULADO=0) THEN 1 ELSE 0 END AS ABONO_RELACIONADO,
           (SELECT SUM(CONVERT(decimal(19,4), d.IMPT)) FROM dbo.DAT_CTRL_CTAS d WITH (HOLDLOCK)
             WHERE d.IDFOL=a.IDFOL AND d.CLIENT=a.CLIENT AND d.CTA=a.CTA) AS SALDO
    FROM dbo.PV_CRED_FECHA_AUDIT a WITH (HOLDLOCK)
    LEFT JOIN dbo.PV_CTR_FOL_ASVR p WITH (HOLDLOCK) ON p.IDFOL=a.IDFOL
    WHERE a.IDFOL_PS=@0 AND a.FECHA_ANTES IS NULL AND a.POLITICA_FECHA='MEXICO_CIERRE'
    ORDER BY a.IDFOL`, [idfolPago.trim()]) as Record<string, unknown>[];
  const vistos = new Set<string>();
  return rows.map((row) => {
    const idfolOrigen = String(row.IDFOL_ORIGEN ?? '').trim();
    const tipo = String(row.ORIGEN_AUT ?? '').trim().toUpperCase();
    const suc = String(row.SUC ?? '').trim();
    const fechaComercial = String(row.FECHA_COMERCIAL ?? '').trim();
    if (!idfolOrigen || vistos.has(idfolOrigen.toUpperCase()) || !suc ||
        (tipo !== 'CA' && tipo !== 'VF') || !/^\d{4}-\d{2}-\d{2}$/.test(fechaComercial) ||
        Number(row.FECHA_COINCIDE) !== 1 || Number(row.ABONO_RELACIONADO) !== 1 ||
        row.SALDO == null || Number(row.SALDO) !== 0) {
      throw new RangeError('Liquidación de crédito inconsistente para rifa');
    }
    vistos.add(idfolOrigen.toUpperCase());
    return { idfolOrigen, tipo: tipo as 'CA' | 'VF', suc, fechaComercial, requiereFactura: Number(row.REQF) !== 0 };
  });
}

/** Crédito íntegro, considerando devolución acumulada antes de liquidar. */
export async function prepararRifaLiquidaciones(executor: Ejecutor, idfolPago: string) {
  const creditos = await consultarCreditosLiquidadosRifa(executor, idfolPago);
  const emisiones: { idfolOrigen: string; idProm: number; idEvento: string; repetido: boolean }[] = [];
  const revisiones: { idfolOrigen: string; idProm: number }[] = [];
  for (const credito of creditos) {
    // Sin rifa aplicable no se agregan validaciones fiscales al pago habitual.
    const candidatos = await consultarRenglonesRifa(executor, credito.idfolOrigen, credito.fechaComercial);
    if (!candidatos.length) continue;
    const rows = await executor.query(`
      SELECT p.IMPT, s.IVA_INTEGRADO,
        (SELECT ROUND(SUM(ISNULL(t.CTD,0)*ISNULL(t.PVTA,0)),2) FROM dbo.PV_TICKET_LOG t WHERE t.IDFOL=p.IDFOL) AS BASE,
        (SELECT ROUND(SUM((ISNULL(t.CTD,0)-ISNULL(t.CTDDF,0))*ISNULL(t.PVTA,0)),2) FROM dbo.PV_TICKET_LOG t WHERE t.IDFOL=p.IDFOL) AS BASE_RESTANTE,
        (SELECT COUNT(*) FROM dbo.PV_TICKET_LOG t WHERE t.IDFOL=p.IDFOL AND (ISNULL(t.CTDDF,0)<0 OR ISNULL(t.CTDDF,0)>ISNULL(t.CTD,0))) AS DEVOLUCIONES_INVALIDAS,
        (SELECT SUM(CONVERT(decimal(19,2), ISNULL(f.IMPP,0)-ISNULL(f.IMPC,0))) FROM dbo.PV_CTR_FOL_FORM f WHERE f.IDFOL=p.IDFOL AND UPPER(LTRIM(RTRIM(f.FORM)))='CREDITO') AS CREDITO,
        (SELECT COUNT(*) FROM dbo.PV_CTR_FOL_FORM f WHERE f.IDFOL=p.IDFOL AND UPPER(LTRIM(RTRIM(ISNULL(f.FORM,''))))<>'CREDITO' AND ISNULL(f.IMPP,0)<>0) AS OTRAS_FORMAS
      FROM dbo.PV_CTR_FOL_ASVR p JOIN dbo.DAT_SUC s ON s.SUC=p.SUC WHERE p.IDFOL=@0`, [credito.idfolOrigen]) as Record<string, unknown>[];
    if (rows.length !== 1) throw new RangeError('Contexto fiscal de crédito no disponible');
    const row = rows[0];
    const dinero = (v: unknown) => {
      if (v == null || !Number.isFinite(Number(v))) throw new RangeError('Importe de crédito inválido');
      const cents = Math.round(Number(v) * 100);
      if (!Number.isSafeInteger(cents) || cents < 0 || Math.abs(Number(v)*100-cents)>0.00001) throw new RangeError('Importe de crédito inválido');
      return cents;
    };
    const base = dinero(row.BASE), total = dinero(row.IMPT), importeCredito = dinero(row.CREDITO), baseRestante=dinero(row.BASE_RESTANTE);
    const iva = row.IVA_INTEGRADO == null ? null : Number(row.IVA_INTEGRADO);
    if (Number(row.DEVOLUCIONES_INVALIDAS) !== 0 || Number(row.OTRAS_FORMAS) !== 0 || importeCredito !== total || baseRestante>base ||
        totalElegibleConIva({baseCentavos:base,tipo:credito.tipo,ivaIntegrado:iva,requiereFactura:credito.requiereFactura}) !== total) {
      throw new RangeError('Crédito o IVA histórico requiere conciliación para rifa');
    }
    const totalRestante=totalElegibleConIva({baseCentavos:baseRestante,tipo:credito.tipo,ivaIntegrado:iva,requiereFactura:credito.requiereFactura});
    let formas: Awaited<ReturnType<typeof consultarFormasAbonosCredito>>;
    try {
      await enlazarAbonosHistoricos(executor, credito.idfolOrigen);
      formas = await consultarFormasAbonosCredito(executor,credito.idfolOrigen,totalRestante);
    } catch (error) {
      if (!(error instanceof RifaHistorialAbonosNoVerificable)) throw error;
      const promociones = [...new Set((candidatos as Record<string, unknown>[]).map(r => Number(r.ID_PROM)))];
      if (promociones.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new RangeError('Promoción de rifa inválida');
      for (const idProm of promociones) {
        await executor.query(`
          IF NOT EXISTS (SELECT 1 FROM dbo.PROMO_RIFA_REVISION WITH (UPDLOCK,HOLDLOCK)
            WHERE ID_PROM=@0 AND IDFOL_ORIGEN=@1 AND IDFOL_EVENTO=@2)
          INSERT dbo.PROMO_RIFA_REVISION(ID_PROM,IDFOL_ORIGEN,IDFOL_EVENTO,MOTIVO,IMPORTE_RESTANTE)
          VALUES (@0,@1,@2,'HISTORIAL_ABONOS_NO_VERIFICABLE',@3)`,
          [idProm, credito.idfolOrigen, idfolPago, totalRestante / 100]);
        revisiones.push({ idfolOrigen: credito.idfolOrigen, idProm });
      }
      continue;
    }
    const result = await prepararRifaVenta(executor, {
      idfolFinal: credito.idfolOrigen, fechaComercial: credito.fechaComercial,
      tipo: credito.tipo, ivaIntegrado: iva, requiereFactura: credito.requiereFactura,
      totalCentavos: totalRestante,
      formas,
      liquidacion: { idfolPago },
    });
    emisiones.push(...result.map((evento) => ({ idfolOrigen: credito.idfolOrigen, ...evento })));
  }
  return { emisiones, revisiones };
}
