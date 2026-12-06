type Ejecutor = {
  query: (sql: string, params?: unknown[]) => Promise<unknown[]>;
};

/** Lee identidad de formas existentes; no infiere categorías desde ASPEL. */
export async function consultarFormasRifa(
  executor: Ejecutor,
  nombres: string[],
): Promise<Map<string, { forma: string; aspel: number | null }>> {
  const normalizar = (value: unknown) =>
    String(value ?? '')
      .trim()
      .toUpperCase();
  const solicitadas = new Set(nombres.map(normalizar));
  if (solicitadas.has('')) throw new RangeError('Forma de pago vacía');
  if (!solicitadas.size) return new Map();
  const rows = (await executor.query(
    'SELECT FORM, ASPEL FROM dbo.DAT_FORM',
  )) as Record<string, unknown>[];
  const encontradas = new Map<
    string,
    { forma: string; aspel: number | null }
  >();
  for (const row of rows) {
    const nombre = normalizar(row.FORM);
    if (!solicitadas.has(nombre)) continue;
    if (encontradas.has(nombre))
      throw new RangeError(`Forma de pago duplicada: ${nombre}`);
    const aspel = row.ASPEL == null ? null : Number(row.ASPEL);
    if (aspel !== null && !Number.isSafeInteger(aspel))
      throw new RangeError(`Código de forma inválido: ${nombre}`);
    encontradas.set(nombre, { forma: String(row.FORM).trim(), aspel });
  }
  for (const nombre of solicitadas) {
    if (!encontradas.has(nombre))
      throw new RangeError(`Forma de pago no encontrada: ${nombre}`);
  }
  return encontradas;
}
