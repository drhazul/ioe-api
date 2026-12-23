# Instrucciones de agente para Inventarios API

## Alcance
- Modulos backend de inventario operativo: `datart`, `datmb51`, `datmb52`, `dat-cmov`, `mermas`, `traspasos-almacenes`, `transferencias` y `sugeridos`.
- Persistencia MSSQL con tablas legacy `DAT_ART`, `DAT_MB51`, `DAT_MB51S`, `DAT_CMOV` y tablas de proceso especificas.

## Devoluciones a proveedor
- Módulo API `src/modules/devoluciones-proveedor`, ruta `/devoluciones-proveedor`, código front `DEV_PROVD`; solo Jefe de Inventarios (`IDROL=2`) y administradores.
- La evidencia es única por documento (imagen entre 500 bytes y 500 KB); el alta/reemplazo elimina la anterior y `sp_dev_provd_solicitar` exige una evidencia global antes de reservar únicamente los detalles activos.
- `/devoluciones-proveedor/catalogos/articulos` acepta `searchBy=ART|UPC|DES|TODO` y filtros independientes `depa/subd/clas/scla/scla2/sph/cyl/adic`; conservarlos alineados con el panel de Transferencias.
- `PATCH /devoluciones-proveedor/:doc/detalle/:idpd` solo opera en borrador; GET de evidencias comprueba documento y renglón activo, y PATCH de evidencia también exige borrador y valida imagen de 500 bytes a 500 KB antes de reemplazarla.
- Acciones DEV_PROVD: autorización/rechazo/cancelación conservan sus SP; tránsito usa `sp_dev_provd_enviar_transito` desde AUTORIZADA/CONSOLIDADA y recepción usa `sp_dev_provd_recibir` exclusivamente desde EN_TRANSITO. Mantener `RECIBIDA` en los checks de documento/envío.
- Reutilizar `DAT_PROVD`, `DAT_ART`, movimiento `DAT_CMOV` 102, `DAT_CTR_DOC`, `DAT_MB51` y `AUDIT_LOG`.
- La reserva vive en `DEV_CTRL_PROVD.CTDA_BLOQ`; no descontar `DAT_ART.STOCK` hasta autorizar. Conservar `trg_dat_art_dev_provd_reserva` para impedir que otros procesos consuman stock reservado.
- Autorización idempotente y transaccional: liberar la reserva dentro de la misma transacción, insertar MB51 102 con cantidades/importes negativos y descontar stock una sola vez.
- No crear `ESTATUS_DEV`, duplicar datos maestros del artículo ni guardar IDs de documentos consolidados separados por comas.
- Contabilidad, notas de crédito, reposiciones, reembolsos y conciliación fiscal quedan fuera de `DEV_PROVD`.
- La creación debe rechazar payloads sin origen, con ambos orígenes o con O.C./recepción que no pertenezca a la sucursal y proveedor recibidos.
- Al agregar un artículo DEV_PROVD, costo nulo o cero significa no informado: resolver `DAT_ART.CTOP` dentro del SP y calcular `IMPT=CTDA_DEV*CTOP`; no persistir importes cero por ausencia de costo en Excel.

## Recepción de mercancías
- Módulo API: `src/modules/recepciones`; ruta base `/recepciones`; código front `DAT_REC`.
- Reutilizar `REC_CAB_PED/REC_DET_PED` y `REC_CTRL_DOC_REC/REC_CTO_HIST`; no crear cabeceras o detalles paralelos.
- La recepción física no afecta inventario. Solo `sp_rec_recepcion_autorizar` registra `DAT_CTR_DOC`, movimiento `DAT_MB51` 101 en almacén 002 y actualiza `DAT_ART.STOCK`.
- Los DTO de sucursal omiten costos y tipo/folio documental; la restricción se aplica en backend.
- Mantener idempotencia, `sp_getapplock`, transacción y auditoría `AUDIT_LOG` en acciones críticas.
- El listado pendiente acepta O.C. y proveedor como filtros separados y queda limitado a `DF01/DF04/DF05/DF06`.
- El selector de proveedor usa `/recepciones/catalogos/proveedores`, ordenado por ID numérico igual que en Órdenes de compra, y filtra por `prov`.
- Histórico filtra en servidor por O.C., proveedor, fecha y sucursal; no debe exponer filtro de estatus en la UI.
- `ENCARGADO DE SUCURSAL` (`IDROL=13008`) solo puede consultar su `USUARIO.SUC`; debe rechazarse su acceso directo a Histórico e Indicadores.
- Las recepciones del Encargado terminan automáticamente en `VALIDADO`; excluirlas de su listado, mantenerlas activas para Jefe/Analista y permitir autorización/rechazo exclusivamente a Inventarios.
- La captura del Encargado se persiste como borrador por NPED mediante los SP de borrador; al crear la recepción física se elimina el borrador obsoleto.
- El detalle de una O.C. debe proyectar totales y la recepción activa; una recepción `VALIDADO` sincroniza también la cabecera de la O.C. a `VALIDADO` hasta la autorización o contabilización.
- Solo `JEFE DE INVENTARIOS` (`IDROL=2`) puede ejecutar el ajuste de Cantidad física en un documento `VALIDADO`; el SP debe actualizar histórico, importe, incidencias y auditoría sin afectar stock antes de contabilizar.
- `DOCREC` debe ser único también frente a `DAT_CTR_DOC.DOC` y `DAT_MB51.DOCP`; `REC_CTO_HIST.IDREC` usa el formato `REC-{DOCREC}-{fila}` y es la clave idempotente de `DAT_MB51.IDPD`.
- `GET /recepciones/:nped` debe exponer campos de jerarquía y la ruta descriptiva completa usando los catálogos JRQ existentes; no duplicar esos catálogos ni persistir resúmenes derivados.
- `GET /recepciones/documentos/:docrec` también debe proyectar `DEP/SDEP/CLS/SCLS/SCLS2/SPH/CYL/ADIC` y la ruta descriptiva completa por renglón para que la revisión `VALIDADO` del Jefe pueda filtrar y agrupar sin otra fuente de datos.
- El detalle de `GET /recepciones/documentos/:docrec` debe combinar `REC_DET_PED` activo con `REC_CTO_HIST`, conservando artículos de la O.C. sin renglón histórico como cantidad física cero para que los faltantes no desaparezcan de `VALIDADO` ni del registro `CONTABILIZADO`. Los renglones en cero no generan movimientos.
- Una creación del Encargado con tipo `RECHAZO` debe ejecutar el SP de rechazo existente, exigir observaciones como motivo desde la UI, quedar activa para consulta administrativa y excluirse del listado operativo del Encargado.
- Conservar el contrato documental existente: `FOLIO_DOC` máximo 100 caracteres, `GUIA` libre máximo 100 y `PAQUETERIA` máximo 120; los folios adicionales se serializan con ` | ` y no justifican crear otra tabla.
- Edición documental y costo en `VALIDADO` son exclusivas del Jefe (`IDROL=2`) y deben ejecutarse mediante los SP versionados con bloqueo, transacción y auditoría.
- Diferenciar rechazo físico del Encargado (`RECHAZADO`) de devolución administrativa (`DEVUELTO`): esta última reconstruye `REC_BORRADOR_REC*`, devuelve la O.C. a `PROCESADO` y no genera ni revierte inventario.

## Planeacion y sugeridos de compra
- Al contabilizar una recepción, `sp_rec_recepcion_autorizar` mantiene `REC_CTRL_DOC_REC.ESTATUS_REC='CONTABILIZADO'` y cierra `REC_CAB_PED.ESTATUS='RECIBIDO'`, aunque existan faltantes; no deja la O.C. en `PARCIAL` ni permite otra recepción. El catálogo `ESTATUS_SUG` no ofrece `CONTABILIZADO`, porque ese estado corresponde al documento de recepción, no a la O.C. Migración: `sql/2026-12-10_recepcion_estatus_oc_recibido.sql`.
- `ESTATUS_SUG` incluye `RECHAZADO`. Al rechazar una recepción, el SP sincroniza la cabecera de O.C.; `PATCH /sugeridos/:nped/detalle/:idped` acepta exclusivamente `ctdped` para ese estado y solo para el Jefe. Cancelar desde `RECHAZADO` conserva las validaciones de recepción/cantidades existentes.
- Para retornar un rechazo, el Jefe usa `POST /sugeridos/:nped/devolver-sucursal` con `obs` obligatorio. El SP admite `RECHAZADO`, verifica ausencia de MB51, pasa la recepción a `DEVUELTO`, la O.C. a `PROCESADO` y reinicia cantidades/estatus del borrador.
- `sp_rec_recepcion_solicitar` debe sincronizar `REC_CTRL_DOC_REC.ESTATUS_REC` y `REC_CAB_PED.ESTATUS` a `VALIDADO`. Jefe/Analista incluyen ese estado en la cola DAT_REC; Encargado no lo lista.
- `ESTATUS_SUG` incluye `VALIDADO` para que el módulo de Órdenes de compra del Jefe pueda filtrar las recepciones pendientes de contabilización.
- La cancelación de una O.C. `VALIDADO` es exclusiva del Jefe. Debe bloquearse si existe `CTDREC`, recepción `CONTABILIZADO` o cualquier `DAT_MB51` ligado al `DOCREC`; sin bloqueos, actualizar recepción a `CANCELADO` y cabecera a `ANULADO` dentro de la misma transacción.
- La cancelación de una O.C. `PROCESADO/RECHAZADO` por el Jefe debe ignorar recepciones históricas `RECHAZADO/CANCELADO/DEVUELTO` como bloqueadores. Si no hay cantidades recibidas ni recepción activa, eliminar el borrador reconstruido y cambiar la cabecera a `ANULADO` en una transacción.
- Modulo API: `src/modules/sugeridos`.
- Ruta base: `/sugeridos`.
- Codigo front esperado: `DAT_JAA_SUG`.
- Tablas oficiales para O.C.: `REC_CAB_PED` y `REC_DET_PED`; no crear tablas duplicadas de pedidos.
- El listado de O.C. debe excluir cabeceras legacy huérfanas `ABIERTO` sin detalle activo y con `NART/IMPP` nulos; las órdenes creadas por el módulo deben inicializar esos totales en cero cuando no tengan artículos.
- El calculo debe usar `DAT_ART`, stock acumulado desde `DAT_MB51` y ventas por movimientos relacionados como `VTAS` en `DAT_CMOV`, sin tablas temporales persistentes.
- Para `RESURTIBLE`, si `STOCK < STOCK_MIN` y la sugerencia por demanda no es positiva, `sp_sugeridos_calcular` debe aplicar la reposición mínima antes de descartar por `FAC_REAB <= 0`; el filtro final conserva únicamente cantidades de compra mayores a cero.
- Validar alcance por sucursal con `USR_MOD_SUC` para `DAT_JAA_SUG`, con fallback a `SUC` del token cuando no existan asignaciones.

## Merma
- Modulo API: `src/modules/mermas`.
- Ruta base: `/mermas`.
- La evidencia `EVI_M` se recibe como data URL de imagen en JSON; `src/main.ts` mantiene body parser JSON/urlencoded en `1mb`, alineado al limite validado de 700000 caracteres.
- Al contabilizar, `sp_merma_contabilizar` debe guardar `DAT_MB51.CTDA` y `CTOT` negativos porque es una salida de inventario.

## Traspasos entre almacenes
- Los módulos `DAT_JAO_INSUMO_MAQUILADO/BISELADO` descargan artículos por clase `30201/30202` desde T001 mediante `POST /traspasos-almacenes/insumos-descargar`; validar existencia y colaborador asignado, registrar salida negativa en `TRASPASO_STOCK_ALMACEN` e historial `INSUMO_HIST` dentro de la misma transacción. Conservar independiente el flujo previo `DAT_JAO_INSUMO`.
- `ENCARGADO DE SUCURSAL` (`IDROL=13008`) solo usa `DAT_JAA_TRAS` en `DF01/DF04/DF05`. Aplicar el alcance en menú y en cada endpoint, validar que origen y destino correspondan a su sucursal y no permitir inspección de historial o documentos de otras sucursales.
- Para transferencias `BODEGA ↔ PISO DE VENTA` creadas con documento fuente, los artículos importados inician pendientes de selección. Persistir la confirmación y las inclusiones con `CONF_ART`/`INCLUIR`; el API debe rechazar liberación antes de confirmar y excluir renglones no seleccionados de importes y contabilización.
- Al usar un traspaso de Piso de Venta como fuente hacia Bodega, aplicar `CONF_ART`/`INCLUIR` solamente cuando el documento fuente tenga estatus `COMPLETADO`; para otros estatus conservar la importación previa de todos los renglones con cantidad positiva.
- Módulo `src/modules/traspasos-almacenes`, ruta `/traspasos-almacenes`.
- El historial usa `TRASPASO_HIST (ID, FCND, ALMACEN, DESCRIPCION)`; registrar creación, alta/edición/eliminación de artículos y transiciones de estatus dentro de la transacción del cambio.
- `GET /traspasos-almacenes/historial` devuelve eventos paginados en orden cronológico descendente. `ALMACEN` describe sucursal y almacenes de origen y destino; `DESCRIPCION` explica en texto claro la acción y el documento.
- Registrar creación, liberación, envío, contabilización, cancelación/rechazo y cambios de artículos con fecha real dentro de la transacción correspondiente. El script idempotente `sql/2026-12-09_traspasos_historial.sql` recupera transiciones históricas de `AUDIT_LOG`; no inventar fechas para acciones sin timestamp.
- La migración `sql/2026-12-15_insumo_hist.sql` crea `dbo.INSUMO_HIST` vacía, sin backfill. En contabilizaciones nuevas `COMPLETADO` con destino `T001`, guardar cada renglón elegible (DEPA 3, SUBD 302, CLAS 30201/30202) con colaborador receptor, laboratorio y fecha de contabilización en la misma transacción. DOC/IDPD y el índice único evitan duplicados.
- `GET /traspasos-almacenes/insumos-historial` lista con filtros de sucursal, colaborador, artículo y fechas; `/insumos-historial/colaboradores` solo muestra colaboradores presentes en los resultados base de esa sucursal y esos filtros de artículo/fecha; `/insumos-historial/resumen` agrupa cantidades por artículo para el inventario de taller.
- El detalle de artículos debe leer el catálogo y preagrupar existencias para los artículos del documento en una sola consulta; evitar actualizar renglones en un GET. Usar índices por sucursal, almacén y artículo para consultar `DAT_MB51`/`TRASPASO_STOCK_ALMACEN`.

## Transferencias entre sucursales
- Modulo API: `src/modules/transferencias`.
- Ruta base: `/transferencias`.
- Codigo front esperado para menu operativo: `DAT_JAA_TRAN`; reportes: `DAT_REP_TRAN`.
- El rol `JEFE DE COMPRAS Y REABASTO` recibe `DAT_JAA_TRAN` en el menu y el mismo alcance operativo que `JEFE DE INVENTARIOS`, incluida la cola `PENDIENTE/BORRADOR`, autorizacion y liberacion. No mostrarle `DAT_REP_TRAN` ni permitirle sus endpoints.
- Solo el usuario `jefcom` con este rol puede consultar y elegir todas las sucursales en `DAT_JAA_TRAN`; la autorizacion se valida por usuario y rol, sin cambiar el alcance de los otros perfiles.
- Tablas oficiales: `TRAN_CTR_DOCPRE` y `TRAN_DET_ART`.
- Catalogos soporte: `MOV_TRAN`, `PRIO_TRAN`, `ESTATUS_TRAN`, `TRAN_EVID`, `TRAN_PAQ_ENV`, `TRAN_INCIDN`.
- `GET /transferencias/notificaciones` debe incluir `LIBERADA` para roles de sucursal solo con `SUC_SAL` y `TRANSITO` solo con `SUC_ENT`.
- `GET /transferencias` debe ocultar `TRANSITO` a la sucursal origen; en ese estatus solo se lista para `SUC_ENT`.
- `GET /transferencias` debe mostrar `BORRADOR` solo a `SUC_ENT`.
- `POST /transferencias/:doc/detalle/contabilizar-todo` se limita al Encargado de Sucursal (`IDROL=13008`) con acceso a la sucursal solicitante y documentos `REVISANDO`; actualiza a `CONTABILIZADO` todos los detalles activos en una transacción, sin registrar movimientos.
- Cambiar `ESTATUS_R` a `INCIDENCIA` en un detalle no cambia de inmediato el encabezado `REVISANDO`; `sp_trans_contabilizar` determina `INCIDENCIA` al procesar la contabilización.
- Para el jefe de inventarios, `GET /transferencias` limita cualquier consulta operativa a `PENDIENTE` y `BORRADOR` de todas las sucursales, permitiendo recuperar capturas interrumpidas; si envia `suc`, debe filtrar por sucursal de entrada o salida.
- La evidencia de surtido se guarda en `TRAN_EVID` desde `POST /transferencias/:doc/detalle/:idpd/evidencia`; validar estado `PREPARACION` y sucursal origen/surtidora.
- Antes de ejecutar `sp_trans_transito`, backend debe bloquear documentos con renglones sin evidencia en `TRAN_EVID`; aceptar solo data URL de imagen mayor a 500 bytes y maximo 500 KB.
- Movimientos oficiales `DAT_CMOV`: `121` salida origen, `122` faltante reintegracion, `123` entrada destino, `124` sobrante descuento origen.
- Los movimientos `121` y `124` deben guardar `DAT_MB51.CTDA` y `CTOT` negativos en la sucursal origen; `122` permanece positivo como reintegración en origen y `123` positivo como entrada en destino.
- No usar tablas `TRAS_*` ni `DAT_ART_SVR`; el articulo y stock se resuelven con `DAT_ART`.
- `GET /transferencias/reportes` y `GET /transferencias/reportes/:doc` son solo para jefe de inventarios/admin; no aplican limites operativos por estatus, excluyen `INCIDENCIA` como filtro de cabecera y devuelven `hasIncidencia` cuando algun renglon tiene `ESTATUS_R=INCIDENCIA`.

## Reglas
- La contabilizacion y las transiciones criticas se mantienen en SPs idempotentes versionados en `sql/`.
- No inventar codigos de movimiento; consultar `DAT_CMOV`.
- Validar alcance por sucursal con `USR_MOD_SUC` para `DAT_JAA_TRAN`, con fallback a `SUC` del token cuando no existan asignaciones.
