import { proporcionCentavos, totalElegibleConIva } from './rifa-calculo';

type Ejecutor = {
  query: (sql: string, params?: unknown[]) => Promise<unknown[]>;
};

/** Tras actualizar CTDDF y antes del commit de devolución, en el mismo QueryRunner. */
export async function prepararRifaDevolucion(
  executor: Ejecutor,
  input: {
    idfolOrigen: string;
    idfolDevolucion: string;
    fechaComercial: string;
    tipoOriginal: 'CA' | 'VF';
    ivaIntegradoOriginal: number | null;
    requiereFacturaOriginal: boolean;
  },
): Promise<{ idProm: number; idEvento: string; repetido: boolean }[]> {
  if (
    !input.idfolOrigen.trim() ||
    !input.idfolDevolucion.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.fechaComercial)
  ) {
    throw new RangeError('Folio y fecha de devolución son obligatorios');
  }
  const rows = (await executor.query(
    `
    SELECT e.ID_PROM,e.ID_EVENTO,e.TIPO,e.IMPORTE_ELEGIBLE,
           l.IDLINEA_ORIGEN,l.CTD_ORIGINAL,l.CTD_DEVUELTA_EMISION,l.PRECIO_UNITARIO,l.BASE_ORIGINAL,l.TOTAL_ORIGINAL,
           t.ID AS LINEA_ACTUAL,t.IDFOL AS FOLIO_ACTUAL,t.CTD AS CTD_ACTUAL,t.CTDDF
    FROM dbo.PROMO_RIFA_EVENTO e WITH (UPDLOCK,HOLDLOCK)
    LEFT JOIN dbo.PROMO_RIFA_LINEA l ON l.ID_EVENTO=e.ID_EVENTO AND l.ID_PROM=e.ID_PROM
    LEFT JOIN dbo.PV_TICKET_LOG t ON t.ID=l.IDLINEA_ORIGEN
    WHERE e.IDFOL_ORIGEN=@0 AND e.TIPO IN ('VENTA','CREDITO')
    ORDER BY e.ID_PROM,e.ID_EVENTO,l.IDLINEA_ORIGEN`,
    [input.idfolOrigen],
  )) as Record<string, unknown>[];
  const grupos = new Map<
    number,
    { evento: string; importe: number; lineas: Record<string, unknown>[] }
  >();
  for (const row of rows) {
    const idProm = Number(row.ID_PROM);
    const evento = String(row.ID_EVENTO ?? '');
    if (!Number.isSafeInteger(idProm) || idProm <= 0 || !/^\d+$/.test(evento))
      throw new RangeError('Evento de rifa inválido');
    if (row.TIPO !== 'VENTA' && row.TIPO !== 'CREDITO')
      throw new RangeError('Tipo de emisión de rifa inválido');
    const importe = centavos(row.IMPORTE_ELEGIBLE);
    const grupo = grupos.get(idProm);
    if (grupo && (grupo.evento !== evento || grupo.importe !== importe))
      throw new RangeError(
        'Múltiples emisiones requieren asignación pendiente',
      );
    if (row.IDLINEA_ORIGEN == null || row.LINEA_ACTUAL == null)
      throw new RangeError(
        'Instantánea o línea original de rifa no disponible',
      );
    if (String(row.FOLIO_ACTUAL ?? '').trim().toUpperCase() !== input.idfolOrigen.trim().toUpperCase())
      throw new RangeError('Línea original pertenece a otro folio');
    if (grupo) grupo.lineas.push(row);
    else grupos.set(idProm, { evento, importe, lineas: [row] });
  }
  const salida: { idProm: number; idEvento: string; repetido: boolean }[] = [];
  for (const [idProm, grupo] of grupos) {
    let baseOriginal = 0;
    let totalOriginal = 0;
    let originalExacto = 0n;
    let restanteExacto = 0n;
    const lineas = new Set<string>();
    for (const row of grupo.lineas) {
      const id = String(row.IDLINEA_ORIGEN).trim();
      if (lineas.has(id))
        throw new RangeError('Instantánea de línea duplicada');
      lineas.add(id);
      const cantidad = escala4(row.CTD_ORIGINAL);
      const cantidadActual = escala4(row.CTD_ACTUAL);
      const devuelta = escala4(row.CTDDF ?? 0);
      const devueltaEmision = escala4(row.CTD_DEVUELTA_EMISION ?? 0);
      const precio = escala4(row.PRECIO_UNITARIO);
      if (cantidad <= 0 || cantidadActual !== cantidad || devuelta > cantidad || devuelta < devueltaEmision)
        throw new RangeError('Cantidad original o devuelta inconsistente');
      originalExacto += BigInt(cantidad-devueltaEmision) * BigInt(precio);
      restanteExacto += BigInt(cantidad - devuelta) * BigInt(precio);
      baseOriginal += centavos(row.BASE_ORIGINAL);
      totalOriginal += centavos(row.TOTAL_ORIGINAL);
      if (
        !Number.isSafeInteger(baseOriginal) ||
        !Number.isSafeInteger(totalOriginal)
      )
        throw new RangeError('Importe excede precisión segura');
    }
    const originalReconstruido = redondearCentavos(originalExacto);
    const restante = redondearCentavos(restanteExacto);
    const fiscal = (baseCentavos: number) =>
      totalElegibleConIva({
        baseCentavos,
        tipo: input.tipoOriginal,
        ivaIntegrado: input.ivaIntegradoOriginal,
        requiereFactura: input.requiereFacturaOriginal,
      });
    if (
      originalReconstruido !== baseOriginal ||
      fiscal(baseOriginal) !== totalOriginal ||
      grupo.importe > totalOriginal || totalOriginal <= 0
    ) {
      throw new RangeError(
        'Instantánea fiscal o pago parcial requiere conciliación',
      );
    }
    const restanteFiscal = fiscal(restante);
    if (restanteFiscal>totalOriginal) throw new RangeError('Importe restante excede instantánea fiscal');
    const remaining = proporcionCentavos(restanteFiscal,grupo.importe,totalOriginal);
    const result = (await executor.query(
      `EXEC dbo.sp_promo_rifa_devolucion @ID_PROM=@0,@IDFOL_ORIGEN=@1,@IDFOL_DEVOLUCION=@2,@IMPORTE_RESTANTE=@3,@FECHA_COMERCIAL=@4`,
      [
        idProm,
        input.idfolOrigen,
        input.idfolDevolucion,
        (remaining / 100).toFixed(2),
        `${input.fechaComercial}T00:00:00`,
      ],
    )) as Record<string, unknown>[];
    const event = result[0];
    const idEvento = String(event?.ID_EVENTO ?? '');
    if (
      !/^\d+$/.test(idEvento) ||
      ![true, false, 0, 1].includes(event.REPETIDO as boolean | number)
    )
      throw new Error('Resultado de devolución de rifa inválido');
    salida.push({
      idProm,
      idEvento,
      repetido: event.REPETIDO === true || event.REPETIDO === 1,
    });
  }
  return salida;
}

function escala4(value: unknown): number {
  if (value == null) throw new RangeError('Cantidad o precio ausente');
  const number = Number(value);
  const scaled = Math.round(number * 10000);
  if (
    !Number.isFinite(number) ||
    number < 0 ||
    !Number.isSafeInteger(scaled) ||
    Math.abs(number * 10000 - scaled) > 0.00001
  )
    throw new RangeError('Cantidad o precio inválido');
  return scaled;
}
function centavos(value: unknown): number {
  if (value == null) throw new RangeError('Importe ausente');
  const number = Number(value),
    scaled = Math.round(number * 100);
  if (
    !Number.isFinite(number) ||
    number < 0 ||
    !Number.isSafeInteger(scaled) ||
    Math.abs(number * 100 - scaled) > 0.00001
  )
    throw new RangeError('Importe inválido');
  return scaled;
}
function redondearCentavos(value: bigint): number {
  const rounded = (value + 500000n) / 1000000n;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError('Importe excede precisión segura');
  return Number(rounded);
}
