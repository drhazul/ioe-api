import { consultarRenglonesRifa } from './rifa-elegibilidad';
import { proporcionCentavos, totalElegibleConIva } from './rifa-calculo';

type Ejecutor = {
  query: (sql: string, params?: unknown[]) => Promise<unknown[]>;
};
type Forma = {
  forma: string;
  tipoForma?: string | null;
  importeNetoCentavos: number;
};

/** Debe recibir el QueryRunner de la transacción comercial, antes del commit. */
export async function prepararRifaVenta(
  executor: Ejecutor,
  input: {
    idfolFinal: string;
    fechaComercial: string;
    tipo: 'CA' | 'VF';
    ivaIntegrado: number | null;
    requiereFactura: boolean;
    totalCentavos: number;
    formas: Forma[];
    liquidacion?: { idfolPago: string };
  },
): Promise<{ idProm: number; idEvento: string; repetido: boolean }[]> {
  if (!Number.isSafeInteger(input.totalCentavos) || input.totalCentavos < 0) {
    throw new RangeError('Total comercial inválido');
  }
  let credito = 0;
  let otro = 0;
  for (const pago of input.formas) {
    if (
      !Number.isSafeInteger(pago.importeNetoCentavos) ||
      pago.importeNetoCentavos < 0
    ) {
      throw new RangeError('Forma de pago inválida');
    }
    if (pago.forma.trim().toUpperCase() === 'CREDITO')
      credito += pago.importeNetoCentavos;
    else otro += pago.importeNetoCentavos;
  }
  if (
    !Number.isSafeInteger(credito + otro) ||
    credito + otro !== input.totalCentavos
  ) {
    throw new RangeError('Formas netas no concilian con total comercial');
  }
  // Un crédito puro no genera cupones hasta su liquidación.
  if (credito > 0 && otro === 0) return [];
  const candidatos = (await consultarRenglonesRifa(
    executor,
    input.idfolFinal,
    input.fechaComercial,
  )) as Record<string, unknown>[];
  if (!candidatos.length) return [];
  const bases = new Map<
    number,
    {
      centavos: number;
      filtroPago: string;
      todasFormas: boolean | null;
      lineas: { id: string; cantidad: string; devuelta: string; precio: string; base: number }[];
    }
  >();
  const vistos = new Set<string>();
  for (const row of candidatos) {
    const contrasInvalidos = Number(row.CONTRAS_INVALIDOS ?? 0);
    if (!Number.isSafeInteger(contrasInvalidos) || contrasInvalidos < 0) {
      throw new RangeError('Validación de contramovimientos RIFA inválida');
    }
    if (contrasInvalidos > 0) {
      throw new RangeError('Contramovimiento RIFA sin vínculo compatible');
    }
    const idProm = Number(row.ID_PROM);
    const idLinea = String(row.ID ?? '').trim();
    if (!idLinea || vistos.has(`${idProm}|${idLinea}`))
      throw new RangeError('Renglón elegible duplicado o sin identificador');
    vistos.add(`${idProm}|${idLinea}`);
    const filtroPago = String(row.F_PGO ?? '')
      .trim()
      .toUpperCase();
    const todasFormas = row.TODAS_FORMAS == null ? null : row.TODAS_FORMAS === true || Number(row.TODAS_FORMAS) === 1;
    const importe = Number(row.PVTAT);
    const cantidad = Number(row.CTD);
    const devuelta = input.liquidacion ? Number(row.CTDDF ?? 0) : 0;
    const precio = Number(row.PVTA);
    if (
      !Number.isSafeInteger(idProm) ||
      idProm <= 0 ||
      row.PVTAT == null ||
      !Number.isFinite(importe) ||
      importe < 0 ||
      row.CTD == null ||
      !Number.isFinite(cantidad) ||
      cantidad <= 0 ||
      !Number.isFinite(devuelta) || devuelta < 0 || devuelta > cantidad ||
      Math.abs(devuelta * 10000 - Math.round(devuelta * 10000)) > 0.00001 ||
      Math.abs(cantidad * 10000 - Math.round(cantidad * 10000)) > 0.00001 ||
      row.PVTA == null ||
      !Number.isFinite(precio) ||
      precio < 0 ||
      !Number.isSafeInteger(Math.round(precio * 10000)) ||
      Math.abs(precio * 10000 - Math.round(precio * 10000)) > 0.00001
    ) {
      throw new RangeError('Renglón elegible inválido');
    }
    const restanteExacto = BigInt(Math.round((cantidad-devuelta)*10000)) * BigInt(Math.round(precio*10000));
    const centavos = input.liquidacion ? Number((restanteExacto+500000n)/1000000n) : Math.round(importe * 100);
    if (
      !Number.isSafeInteger(centavos) ||
      (!input.liquidacion && Math.abs(importe * 100 - centavos) > 0.00001)
    ) {
      throw new RangeError('Renglón elegible requiere precisión de centavos');
    }
    const anterior = bases.get(idProm);
    if (anterior && (anterior.filtroPago !== filtroPago || anterior.todasFormas !== todasFormas))
      throw new RangeError('Filtro de pago inconsistente');
    const acumulado = (anterior?.centavos ?? 0) + centavos;
    if (!Number.isSafeInteger(acumulado))
      throw new RangeError('Base elegible excede precisión segura');
    bases.set(idProm, {
      centavos: acumulado,
      filtroPago,
      todasFormas,
      lineas: [
        ...(anterior?.lineas ?? []),
        {
          id: idLinea,
          cantidad: cantidad.toFixed(4),
          devuelta: devuelta.toFixed(4),
          precio: precio.toFixed(4),
          base: centavos,
        },
      ],
    });
  }
  const result: { idProm: number; idEvento: string; repetido: boolean }[] = [];
  for (const [idProm, base] of bases) {
    const total = totalElegibleConIva({
      baseCentavos: base.centavos,
      tipo: input.tipo,
      ivaIntegrado: input.ivaIntegrado,
      requiereFactura: input.requiereFactura,
    });
    if (total > input.totalCentavos)
      throw new RangeError('Base elegible excede total de venta');
    const filtro = base.filtroPago;
    let formasSeleccionadas: Set<string> | null = null;
    if (base.todasFormas === false) {
      if (input.liquidacion && input.formas.some(p => p.forma === 'LIQUIDACION_CREDITO')) {
        throw new RangeError('Formas de liquidación de crédito requieren asignación');
      }
      const rowsFormas = await executor.query(`SELECT f.FORM FROM dbo.PROMO_RIFA_FORMA r WITH (HOLDLOCK)
        JOIN dbo.DAT_FORM f WITH (HOLDLOCK) ON f.IDFORM=r.IDFORM WHERE r.ID_PROM=@0`, [idProm]) as Record<string, unknown>[];
      formasSeleccionadas = new Set(rowsFormas.map(r => String(r.FORM ?? '').trim().toUpperCase()));
      if (!formasSeleccionadas.size || formasSeleccionadas.has('') || formasSeleccionadas.size !== rowsFormas.length) throw new RangeError('Formas configuradas de rifa inválidas');
    }
    let pagoElegible = 0;
    for (const pago of input.formas) {
      if (pago.forma.trim().toUpperCase() === 'CREDITO') continue;
      const tipoForma = String(pago.tipoForma ?? '')
        .trim()
        .toUpperCase();
      if (base.todasFormas === null && filtro && filtro !== 'TODO' && !tipoForma) {
        throw new RangeError('Tipo de forma de pago requerido para rifa');
      }
      if ((formasSeleccionadas && formasSeleccionadas.has(pago.forma.trim().toUpperCase())) ||
          base.todasFormas === true || (base.todasFormas === null && (!filtro || filtro === 'TODO' || tipoForma === filtro)))
        pagoElegible += pago.importeNetoCentavos;
    }
    if (pagoElegible === 0) continue;
    // La forma de pago se distribuye proporcionalmente sobre el importe de artículos participantes.
    const importeAplicable = proporcionCentavos(total,pagoElegible,input.totalCentavos);
    const rows = (await executor.query(
      input.liquidacion
        ? `EXEC dbo.sp_promo_rifa_emitir @ID_PROM=@0,@TIPO='CREDITO',@IDFOL_ORIGEN=@1,@IDFOL_EVENTO=@4,@IMPORTE_ELEGIBLE=@2,@FECHA_COMERCIAL=@3`
        : `EXEC dbo.sp_promo_rifa_emitir @ID_PROM=@0,@TIPO='VENTA',@IDFOL_ORIGEN=@1,@IDFOL_EVENTO=@1,@IMPORTE_ELEGIBLE=@2,@FECHA_COMERCIAL=@3`,
      [
        idProm,
        input.idfolFinal,
        (importeAplicable / 100).toFixed(2),
        `${input.fechaComercial}T00:00:00`,
        ...(input.liquidacion ? [input.liquidacion.idfolPago] : []),
      ],
    )) as Record<string, unknown>[];
    const event = rows?.[0];
    const idEvento = String(event?.ID_EVENTO ?? '');
    if (!/^\d+$/.test(idEvento))
      throw new Error('Emisión de rifa sin identificador');
    if (![true, false, 0, 1].includes(event.REPETIDO as boolean | number))
      throw new Error('Resultado de idempotencia inválido');
    const repetido = event.REPETIDO === true || event.REPETIDO === 1;
    let baseAcumulada = 0;
    let totalAnterior = 0;
    const instantaneas = base.lineas.map((linea) => {
      baseAcumulada += linea.base;
      const totalAcumulado = totalElegibleConIva({
        baseCentavos: baseAcumulada,
        tipo: input.tipo,
        ivaIntegrado: input.ivaIntegrado,
        requiereFactura: input.requiereFactura,
      });
      const totalLinea = totalAcumulado - totalAnterior;
      totalAnterior = totalAcumulado;
      return { ...linea, total: totalLinea };
    });
    if (repetido) {
      const existentes = (await executor.query(
        `SELECT IDLINEA_ORIGEN, CTD_ORIGINAL, CTD_DEVUELTA_EMISION, PRECIO_UNITARIO, BASE_ORIGINAL, TOTAL_ORIGINAL FROM dbo.PROMO_RIFA_LINEA WHERE ID_EVENTO=@0 ORDER BY IDLINEA_ORIGEN`,
        [idEvento],
      )) as Record<string, unknown>[];
      const esperadas = [...instantaneas].sort((a, b) =>
        a.id.localeCompare(b.id),
      );
      const guardadas = [...existentes].sort((a, b) =>
        String(a.IDLINEA_ORIGEN).localeCompare(String(b.IDLINEA_ORIGEN)),
      );
      if (
        guardadas.length !== esperadas.length ||
        esperadas.some((linea, index) => {
          const saved = guardadas[index];
          return (
            String(saved.IDLINEA_ORIGEN).trim() !== linea.id ||
            Number(saved.CTD_ORIGINAL) !== Number(linea.cantidad) ||
            Number(saved.CTD_DEVUELTA_EMISION ?? 0) !== Number(linea.devuelta) ||
            Number(saved.PRECIO_UNITARIO) !== Number(linea.precio) ||
            Math.round(Number(saved.BASE_ORIGINAL) * 100) !== linea.base ||
            Math.round(Number(saved.TOTAL_ORIGINAL) * 100) !== linea.total
          );
        })
      )
        throw new Error('Instantánea de rifa repetida no coincide');
    } else {
      for (const linea of instantaneas) {
        await executor.query(
          `INSERT dbo.PROMO_RIFA_LINEA(ID_EVENTO,ID_PROM,IDLINEA_ORIGEN,CTD_ORIGINAL,PRECIO_UNITARIO,BASE_ORIGINAL,TOTAL_ORIGINAL,CTD_DEVUELTA_EMISION) VALUES(@0,@1,@2,@3,@4,@5,@6,@7)`,
          [
            idEvento,
            idProm,
            linea.id,
            linea.cantidad,
            linea.precio,
            (linea.base / 100).toFixed(2),
            (linea.total / 100).toFixed(2),
            linea.devuelta,
          ],
        );
      }
    }
    result.push({
      idProm,
      idEvento,
      repetido,
    });
  }
  return result;
}
