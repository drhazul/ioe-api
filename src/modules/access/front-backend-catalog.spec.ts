import {
  getFrontBackendCandidates,
  getFrontCandidatesForBackend,
  isInsumosFrontCode,
  unmappedFrontReason,
} from './front-backend-catalog';

describe('relaciones Front/Backend candidatas', () => {
  it('resuelve varios Backend sin permitir claves heredadas ni mutación del catálogo', () => {
    const first = getFrontBackendCandidates(' factura_quadrum ');
    expect(first).toEqual(['cfdi', 'cfdi_correo', 'datcatreg', 'datcatuso']);
    (first as string[]).push('auth');
    expect(getFrontBackendCandidates('FACTURA_QUADRUM')).toEqual([
      'cfdi',
      'cfdi_correo',
      'datcatreg',
      'datcatuso',
    ]);
    expect(getFrontBackendCandidates('toString')).toEqual([]);
    expect(getFrontBackendCandidates('DESCONOCIDO')).toEqual([]);
    expect(getFrontBackendCandidates('DAT_JAA_MB51')).toEqual([
      'datmb51',
      'datart',
      'dat-cmov',
      'jrq',
    ]);
    expect(getFrontBackendCandidates('DAT_JAA_MB52')).toEqual([
      'datmb52',
      'datart',
      'jrq',
    ]);
    expect(getFrontBackendCandidates('DAT_JAA_MERM')).toEqual([
      'mermas',
      'datart',
      'jrq',
    ]);
    expect(getFrontBackendCandidates('PV_CAJAS')).toEqual([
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
    ]);
    expect(getFrontBackendCandidates('DAT_ORD_COMP')).toEqual(['sugeridos']);
    expect(getFrontBackendCandidates('DAT_JAA_SUG')).toEqual([
      'sugeridos',
      'jrq',
    ]);
    expect(getFrontBackendCandidates('DAT_REC')).toEqual([
      'recepciones',
      'jrq',
    ]);
    expect(getFrontBackendCandidates('DAT_JAA_DESC')).toEqual([]);
    expect(getFrontCandidatesForBackend('promociones')).toEqual([
      'PV_PROMO_GES',
    ]);
    expect(getFrontBackendCandidates('DEPARTAMENTOS')).toEqual(['deptos']);
    expect(getFrontBackendCandidates('FACTURA_CSD')).toEqual(['cfdi']);
    expect(getFrontBackendCandidates('FACTURA')).toEqual([
      'facturacion',
      'datcatreg',
      'datcatuso',
    ]);
    expect(getFrontBackendCandidates('FACTURA_MTTOCLIENTE')).toEqual([
      'factclientshp',
      'datcatreg',
      'datcatuso',
    ]);
    expect(getFrontBackendCandidates('GES_CRED')).toEqual([
      'factclientshp',
      'datcatreg',
      'datcatuso',
    ]);
    expect(getFrontBackendCandidates('FACTURA_QUADRUM')).toEqual([
      'cfdi',
      'cfdi_correo',
      'datcatreg',
      'datcatuso',
    ]);
    expect(getFrontBackendCandidates('DAT_JAA_CAT')).toEqual(['jrq', 'datart']);
    expect(getFrontBackendCandidates('DAT_JAA_TRAS')).toEqual([
      'traspasos-almacenes',
      'datart',
      'jrq',
    ]);
    expect(getFrontBackendCandidates('DAT_JAO_INSUMO')).toEqual([
      'traspasos-almacenes',
    ]);
    expect(getFrontBackendCandidates('DAT_JAO_INSUMO_MAQUILADO')).toEqual([
      'traspasos-almacenes',
    ]);
    expect(getFrontBackendCandidates('DAT_JAO_INSUMO_BISELADO')).toEqual([
      'traspasos-almacenes',
    ]);
    for (const front of [
      'DAT_JAO_INSUMO',
      'DAT_JAO_INSUMO_MAQUILADO',
      'DAT_JAO_INSUMO_BISELADO',
    ]) {
      expect(getFrontBackendCandidates(front)).toEqual(['traspasos-almacenes']);
      expect(isInsumosFrontCode(front)).toBe(true);
    }
    expect(getFrontBackendCandidates('DAT_JAO_ORD')).toEqual([
      'ordenes-trabajo',
      'datart',
      'jrq',
    ]);
    expect(getFrontBackendCandidates('SUCURSALES')).toEqual([
      'dat-suc',
      'sucursales',
    ]);
    for (const front of [
      'DAT_JAO_ORD_ENTREGADAS',
      'DAT_JAO_ORD_ENVIAR',
      'DAT_JAO_ORD_ASIGNAR',
      'DAT_JAO_ORD_RECIBIR',
      'DAT_JAO_ORD_REGRESAR_TIENDA',
      'DAT_JAO_ORD_ENTREGAR',
    ]) {
      expect(getFrontBackendCandidates(front)).toEqual(['ordenes-trabajo']);
    }
  });
});

describe('Front sin relación operativa', () => {
  it.each([
    ['DAT_JAA_DESC', 'ALIAS_PROMOCIONES'],
    ['SYS_DAT_MAE', 'MENU_DATOS_MAESTROS'],
    ['DAT_SEG_FAC', 'MENU_FACTURACION'],
    ...[
      'CATALOGOS',
      'DAT_JAA_ETB',
      'DAT_JAA_PROV',
      'DAT_JAA_VTAS',
      'DAT_JAO_CON',
    ].map((code) => [code, 'SIN_RUTA_FRONT']),
    ['NUEVO_SIN_MAPA', 'SIN_RELACION_VERIFICADA'],
  ])('%s informa motivo sin generar permisos', (code, motivoSinMapa) => {
    expect(unmappedFrontReason(code)).toEqual({ motivoSinMapa });
    expect(getFrontBackendCandidates(code)).toEqual([]);
  });
  it('omite el aviso si hay Backend', () => {
    expect(unmappedFrontReason(' PV_PROMO_GES ')).toEqual({});
  });
});
