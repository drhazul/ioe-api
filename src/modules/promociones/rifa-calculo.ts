/** Cálculo de folios por promoción, usando importes expresados en centavos. */
export function calcularFoliosRifa(input: {
  importeElegibleCentavos: number;
  minimoCentavos: number;
  importePorFolioCentavos: number;
}): number {
  const { importeElegibleCentavos, minimoCentavos, importePorFolioCentavos } =
    input;
  for (const value of [
    importeElegibleCentavos,
    minimoCentavos,
    importePorFolioCentavos,
  ]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(
        'Los importes deben ser centavos enteros no negativos',
      );
    }
  }
  if (importePorFolioCentavos === 0) {
    throw new RangeError('El importe por folio debe ser mayor a cero');
  }
  if (importeElegibleCentavos < minimoCentavos) return 0;
  return Math.floor(importeElegibleCentavos / importePorFolioCentavos);
}

/**
 * Total comercial de la base elegible usando las mismas ramas actuales de
 * cotización/devolución. No asigna formas de pago ni modifica totales.
 */
export function totalElegibleConIva(input: {
  baseCentavos: number;
  tipo: 'CA' | 'VF';
  ivaIntegrado: number | null;
  requiereFactura: boolean;
}): number {
  if (!Number.isSafeInteger(input.baseCentavos) || input.baseCentavos < 0) {
    throw new RangeError(
      'La base debe expresarse en centavos enteros no negativos',
    );
  }
  if (input.tipo !== 'CA' && input.tipo !== 'VF') {
    throw new RangeError('Tipo de operación inválido');
  }
  if (
    input.tipo === 'CA' ||
    input.ivaIntegrado === -1 ||
    !input.requiereFactura
  ) {
    return input.baseCentavos;
  }
  // ROUND(base * 1.16, 2) para importes positivos, sin error binario.
  const total = (BigInt(input.baseCentavos) * 116n + 50n) / 100n;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('El total excede precisión segura');
  }
  return Number(total);
}

/** Prorratea centavos con redondeo a medio centavo hacia arriba. */
export function proporcionCentavos(importe:number,parte:number,total:number):number {
  if (![importe,parte,total].every(Number.isSafeInteger) || importe<0 || parte<0 || total<=0 || parte>total)
    throw new RangeError('Proporción de rifa inválida');
  const valor=(BigInt(importe)*BigInt(parte)+BigInt(Math.floor(total/2)))/BigInt(total);
  if(valor>BigInt(Number.MAX_SAFE_INTEGER))throw new RangeError('Proporción excede precisión segura');
  return Number(valor);
}

/** Nunca genera folios al registrar una devolución. */
export function calcularAnulacionesRifa(input: {
  importeElegibleOriginalCentavos: number;
  importeDevueltoAcumuladoCentavos: number;
  minimoCentavos: number;
  importePorFolioCentavos: number;
  foliosActivos: number;
}): { foliosObjetivo: number; foliosAAnular: number } {
  if (!Number.isSafeInteger(input.foliosActivos) || input.foliosActivos < 0) {
    throw new RangeError('Los folios activos deben ser enteros no negativos');
  }
  if (
    !Number.isSafeInteger(input.importeElegibleOriginalCentavos) ||
    input.importeElegibleOriginalCentavos < 0 ||
    !Number.isSafeInteger(input.importeDevueltoAcumuladoCentavos) ||
    input.importeDevueltoAcumuladoCentavos < 0 ||
    input.importeDevueltoAcumuladoCentavos >
      input.importeElegibleOriginalCentavos
  ) {
    throw new RangeError('Importe devuelto acumulado inválido');
  }
  const foliosObjetivo = calcularFoliosRifa({
    importeElegibleCentavos:
      input.importeElegibleOriginalCentavos -
      input.importeDevueltoAcumuladoCentavos,
    minimoCentavos: input.minimoCentavos,
    importePorFolioCentavos: input.importePorFolioCentavos,
  });
  return {
    foliosObjetivo,
    foliosAAnular: Math.max(0, input.foliosActivos - foliosObjetivo),
  };
}
