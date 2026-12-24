// Relaciones comprobadas contra callers Flutter/API; cada Front propaga sus banderas a todos sus Backend.
const relations: Readonly<Record<string, readonly string[]>> = Object.freeze({
  DAT_JAA_CAT: ['jrq', 'datart'],
  DAT_JAA_TRAN: ['transferencias'],
  DAT_REP_TRAN: ['transferencias'],
  DAT_JAA_TRAS: ['traspasos-almacenes', 'datart', 'jrq'],
  DAT_JAO_INSUMO: ['traspasos-almacenes'],
  DAT_JAO_INSUMO_MAQUILADO: ['traspasos-almacenes'],
  DAT_JAO_INSUMO_BISELADO: ['traspasos-almacenes'],
  PV_ENTREGA_CG: ['caja-general'],
  FACTURA: ['facturacion', 'datcatreg', 'datcatuso'],
  FACTURA_VIEW: ['facturacion'],
  REG_SINREQF: ['facturacion'],
  PV_PROMO_GES: ['promociones'],
  FACTURA_MTTOCLIENTE: ['factclientshp', 'datcatreg', 'datcatuso'],
  GES_CRED: ['factclientshp', 'datcatreg', 'datcatuso'],
  PV_CAJAS: [
    'factclientshp',
    'datart',
    'pagos-servicios',
    'dat-form',
    'datcatreg',
    'datcatuso',
    'jrq',
    'pv-devoluciones',
    'formas-pago-cambios',
    'pvctrfolasvr',
    'pvticketlog',
    'pvctrords',
    'pvctrordsdet',
    'pvctrfolform',
    'retiros',
    'refdetalle',
  ],
  FACTURA_QUADRUM: ['cfdi', 'cfdi_correo', 'datcatreg', 'datcatuso'],
  FACTURA_CSD: ['cfdi'],
  DAT_JAO_ORDENES_VENCER: ['ordenes-trabajo'],
  DAT_JAO_ORD_TRABAJO_TERMINADO: ['ordenes-trabajo'],
  DAT_JAO_REP: ['ordenes-trabajo'],
  DAT_JAO_ORD_ESTADO: ['ordenes-trabajo'],
  DAT_JAO_ORD: ['ordenes-trabajo', 'datart', 'jrq'],
  DAT_JAO_ORD_ENTREGADAS: ['ordenes-trabajo'],
  DAT_JAO_ORD_ENVIAR: ['ordenes-trabajo'],
  DAT_JAO_ORD_ASIGNAR: ['ordenes-trabajo'],
  DAT_JAO_ORD_RECIBIR: ['ordenes-trabajo'],
  DAT_JAO_ORD_REGRESAR_TIENDA: ['ordenes-trabajo'],
  DAT_JAO_ORD_ENTREGAR: ['ordenes-trabajo'],
  DAT_JAO_COLABORADOR: ['ordenes-trabajo'],
  DAT_JAO_MERMA_AUTORIZADAS: ['mermas-autorizadas'],
  DAT_CONS_CTAS: ['ctrl-ctas'],
  DAT_JAA_ALM: ['conteos', 'datcontctrl', 'datdetsvr'],
  DAT_CONT_CAPTURA: ['capturas'],
  DAT_AUDIT_MERMA: ['mermas'],
  DAT_CONSU_MERMA: ['mermas'],
  DAT_JAA_MERM: ['mermas', 'datart', 'jrq'],
  DAT_JAA_MB51: ['datmb51', 'datart', 'dat-cmov', 'jrq'],
  DAT_JAA_MB52: ['datmb52', 'datart', 'jrq'],
  DAT_JAA_SUG: ['sugeridos', 'jrq'],
  DAT_ORD_COMP: ['sugeridos'],
  DAT_REC: ['recepciones', 'jrq'],
  DEV_PROVD: ['devoluciones-proveedor'],
  MOD_VENTAS: ['MOD_VENTAS'],
  USUARIOS: ['users'],
  DEPARTAMENTOS: ['deptos'],
  ADMIN_DAT_FORM: ['dat-form'],
  ADMIN_CATALOGOS_FISCALES: ['datcatreg', 'datcatuso'],
  SUCURSALES: ['dat-suc', 'sucursales'],
});

export function getFrontBackendCandidates(
  frontCode: string,
): readonly string[] {
  const key = frontCode.trim().toUpperCase();
  return Object.hasOwn(relations, key) ? [...relations[key]] : [];
}

export function getFrontCandidatesForBackend(
  backendCode: string,
): readonly string[] {
  const key = backendCode.trim().toUpperCase();
  return Object.entries(relations)
    .filter(([, backends]) =>
      backends.some((backend) => backend.toUpperCase() === key),
    )
    .map(([front]) => front)
    .sort();
}

// Navigation and unfinished features must never imply a backend grant.
export function unmappedFrontReason(frontCode: string) {
  const code = frontCode.trim().toUpperCase();
  if (getFrontBackendCandidates(code).length) return {};
  switch (code) {
    case 'CATALOGOS':
    case 'DAT_JAA_ETB':
    case 'DAT_JAA_PROV':
    case 'DAT_JAA_VTAS':
    case 'DAT_JAO_CON':
      return { motivoSinMapa: 'SIN_RUTA_FRONT' };
    case 'DAT_JAA_DESC':
      return { motivoSinMapa: 'ALIAS_PROMOCIONES' };
    case 'DAT_SEG_FAC':
      return { motivoSinMapa: 'MENU_FACTURACION' };
    case 'SYS_DAT_MAE':
      return { motivoSinMapa: 'MENU_DATOS_MAESTROS' };
    default:
      return { motivoSinMapa: 'SIN_RELACION_VERIFICADA' };
  }
}

const insumosFrontCodes = new Set([
  'DAT_JAO_INSUMO',
  'DAT_JAO_INSUMO_MAQUILADO',
  'DAT_JAO_INSUMO_BISELADO',
]);

export function isInsumosFrontCode(frontCode: string): boolean {
  return insumosFrontCodes.has(frontCode.trim().toUpperCase());
}
