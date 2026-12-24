# Instrucciones de agente para Inventarios API

## Alcance
- Modulos backend de inventario operativo: `datart`, `datmb51`, `datmb52`, `dat-cmov`, `mermas`, `transferencias` y `sugeridos`.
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

## Catálogo de artículos y lectores compartidos
- Modificación masiva UPC de preproducción: `massive-preview` lee catálogo y exige R+U; `massive-upload` conserva U independiente y revalida dentro del SP contrato 2. Mantener preimagen transaccional, STOCK y protección de promociones; ver `DAT_ART_MODIFICACION_MASIVA_UPC_20261222.md`. SQL y API local activados en desarrollo; UAT pendiente.
- `DAT_JAA_CAT` mapea `datart` y `jrq`; las lecturas de `DAT_ART` requieren R, y cada mutación valida únicamente su bandera C/U/D efectiva más sucursal autorizada. Las banderas CRUD son independientes: no exigir R como requisito implícito de una escritura autorizada por separado. `POST /datart/massive-upload` usa U.
- Lectores MB51/MB52/Merma/Taller/PV/Traspasos consultan artículos bajo su Front propio y solo R; derivar Fronts permitidos desde `getFrontCandidatesForBackend('datart')`, sin duplicar allowlist.
- `GET /datart/gestion*` y `/datart/consulta/:front*` aplican R y scope. `POST /datart/massive-upload` usa U y valida SUC por fila antes de staging; SQL actualiza existentes, no crea artículos.
- `GET /datart` y `GET /datart/:suc/:art/:upc` usan R y UMS por `front` opcional; sin parámetro, Front predeterminado `DAT_JAA_CAT`. Clientes externos pueden conservar default si tienen R en Catálogo; los demás deben pasar su Front autorizado o migrar a `/consulta/:front`. Su inventario sigue pendiente.
- La creación debe rechazar payloads sin origen, con ambos orígenes o con O.C./recepción que no pertenezca a la sucursal y proveedor recibidos.
- Al agregar un artículo DEV_PROVD, costo nulo o cero significa no informado: resolver `DAT_ART.CTOP` dentro del SP y calcular `IMPT=CTDA_DEV*CTOP`; no persistir importes cero por ausencia de costo en Excel.

## Recepción de mercancías
- Módulo API: `src/modules/recepciones`; ruta base `/recepciones`; código front `DAT_REC`.
- Reutilizar `REC_CAB_PED/REC_DET_PED` y `REC_CTRL_DOC_REC/REC_CTO_HIST`; no crear cabeceras o detalles paralelos.
- La recepción física no afecta inventario. Solo `sp_rec_recepcion_autorizar` registra `DAT_CTR_DOC`, movimiento `DAT_MB51` 101 en almacén 002 y actualiza `DAT_ART.STOCK`.
- Los DTO de sucursal omiten costos y tipo/folio documental; la restricción se aplica en backend.
- Mantener idempotencia, `sp_getapplock`, transacción y auditoría `AUDIT_LOG` en acciones críticas.
- El listado pendiente acepta O.C. y proveedor como filtros separados y usa `DAT_SUC` (sin `000`) y permisos por usuario.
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
- Al contabilizar una recepción, `sp_rec_recepcion_autorizar` debe cerrar también `REC_CAB_PED.ESTATUS` como `CONTABILIZADO`, aunque existan cantidades no recibidas; no debe dejar la O.C. en `PARCIAL` ni permitir una recepción posterior.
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
- Aplicar alcance de Sugeridos y órdenes según el apartado de Ola76.

## Merma
- Modulo API: `src/modules/mermas`.
- Ruta base: `/mermas`.
- La evidencia `EVI_M` se recibe como data URL de imagen en JSON; `src/main.ts` mantiene body parser JSON/urlencoded en `1mb`, alineado al limite validado de 700000 caracteres.
- Al contabilizar, `sp_merma_contabilizar` debe guardar `DAT_MB51.CTDA` y `CTOT` negativos porque es una salida de inventario.

## Transferencias entre sucursales
- Modulo API: `src/modules/transferencias`.
- Ruta base: `/transferencias`.
- Codigo front esperado para menu operativo: `DAT_JAA_TRAN`; reportes: `DAT_REP_TRAN`.
- Tablas oficiales: `TRAN_CTR_DOCPRE` y `TRAN_DET_ART`.
- Catalogos soporte: `MOV_TRAN`, `PRIO_TRAN`, `ESTATUS_TRAN`, `TRAN_EVID`, `TRAN_PAQ_ENV`, `TRAN_INCIDN`.
- `GET /transferencias/notificaciones` debe incluir `LIBERADA` para roles de sucursal solo con `SUC_SAL` y `TRANSITO` solo con `SUC_ENT`.
- `GET /transferencias` debe ocultar `TRANSITO` a la sucursal origen; en ese estatus solo se lista para `SUC_ENT`.
- `GET /transferencias` debe mostrar `BORRADOR` solo a `SUC_ENT`.
- `POST /transferencias/:doc/detalle/contabilizar-todo` se limita al Encargado de Sucursal (`IDROL=13008`) con acceso a la sucursal solicitante y documentos `REVISANDO`; actualiza a `CONTABILIZADO` todos los detalles activos en una transacción, sin registrar movimientos.
- Cambiar `ESTATUS_R` a `INCIDENCIA` en un detalle no cambia de inmediato el encabezado `REVISANDO`; `sp_trans_contabilizar` determina `INCIDENCIA` al procesar la contabilización.
- Para el jefe de inventarios, `GET /transferencias` limita cualquier consulta operativa a `PENDIENTE` y `BORRADOR` de sus sucursales autorizadas, permitiendo recuperar capturas interrumpidas; si envia `suc`, debe filtrar por sucursal de entrada o salida.
- DAT_JAA_TRAN y DAT_REP_TRAN resuelven asignaciones independientes. Solo el grupo Front 0 efectivo concede alcance total. Sin asignaciones se usa la sucursal propia distinta de 000. Origen de suministro no concede acceso documental. Al pasar a TRANSITO, origen sin destino recibe solo confirmacion y cierra el detalle.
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

## Traspasos entre almacenes — CRUD y sucursales
- Módulo API `src/modules/traspasos-almacenes`, ruta `/traspasos-almacenes`, Front `DAT_JAA_TRAS`.
- CRUD se evalúa por `DAT_JAA_TRAS` contra Backend `traspasos-almacenes`; los lectores compartidos `datart` y `jrq` heredan la configuración máxima del grupo, pero sus rutas consumidoras solo aceptan R.
- El alcance usa exclusivamente UMS `DAT_JAA_TRAS` cuando hay asignaciones activas; sin ellas, permite la sucursal primaria válida del usuario, excluyendo `000`. El alcance total depende solo del grupo Front `0` explícito.
- Filtrar listado e historial al alcance efectivo; validar ambas sucursales al leer documentos, importar fuente y mutar. Mantener reglas de estados, stock, origen/destino y receptor de Taller.
- DEV `MODULO` ID 2041 y seis grants Front CRUD activos: grupos 3/13009 × `datart`, `jrq`, `traspasos-almacenes`, con R/C/U/D. No hay filas `USR_MOD_SUC` para `DAT_JAA_TRAS`; se conserva fallback a SUC primaria válida y grupo Front 0 explícito para total.
- Grupo 13009 no tiene usuarios efectivos por precedencia de asignaciones directas a otro grupo; no agregar membresías ni sucursales por este código. Reversa exacta de los grants está en `sql/2026-12-20_traspasos_front_crud_dev.cjs`; no ejecutar scripts SQL de negocio de otra rama como parte de esta autorización.

## Contrato horario CDMX (2026-11-04)

Fechas comerciales usan adaptación compartida SQL/API/Flutter, sin falsa Z ni conversión por zona del dispositivo; auditoría conserva UTC. MB51 adapta FCND/FCNC y filtros de calendario; PS/conteos comparten contrato central de respuesta. Mantener separado alcance de reparación FCNC de 15 filas NC300007708 y despliegue preventivo pendiente. [Contrato y validación](../../CONTRATO_FECHAS_CDMX.md).

## Permisos CRUD de Conteos (2026-12-18)
- Verificar permiso Front/Backend exacto en cada endpoint y `USR_MOD_SUC` para sucursal de cada registro, no confiar en filtros de UI.
- Mantener separado `apply-adjustment` como contabilización de inventario, incluso cuando la bandera U autorice el endpoint; no relajar sus reglas de estado/idempotencia.
- Capturas tiene módulo UMS separado `DAT_CONT_CAPTURA`. La resincronización necesita permisos de ambos módulos y asignación de la sucursal en ambos.
- No otorgar `DAT_JAA_ALM` a roles o usuarios sin conciliación explícita en IOEDESARROLLO. `datestord` permanece pendiente.


## Ola76 — Sugeridos y órdenes de compra

Cálculo consulta DAT_JAA_SUG. Lista, artículos por proveedor, alta y documentos de compra consultan DAT_ORD_COMP. GET /sugeridos/catalogos/sucursales usa ordenes=1 para el selector de órdenes. La operación del servidor determina el alcance de los datos. Solo grupo Front 0 efectivo concede alcance general. Sin vínculos activos se conserva la sucursal propia válida distinta de 000. Las restricciones de jefatura siguen separadas.

## Recepciones por grupo Front

Las 19 rutas exigen R por DAT_REC / recepciones. Alta y confirmar masiva requieren C adicional, guardar borrador requiere C y U, acciones y ediciones requieren U. Validar masiva es solo lectura. Las restricciones de negocio de encargado, jefe y autorizador siguen vigentes. Grupo 0 efectivo tiene alcance total. Para los demas se usan asignaciones activas de DAT_REC o sucursal propia de USUARIO si no existe asignacion. Se excluye 000. Proveedores sigue siendo catalogo comun. Flutter permite seleccionar entre destinos autorizados al encargado sin desbloquear historial ni indicadores. DEV_PROVD comparte detalle con el grupo 3.

## Alcance de devoluciones y sugeridos

DEV_PROVD exige R en sus 26 rutas y conserva las restricciones de negocio de Jefatura de Inventarios y administradores. Altas requieren C, cambios y acciones U, baja de partida D. Consolidar y reemplazar evidencia documental requieren C y U. Cada documento del envio debe pertenecer al alcance autorizado. El alta y el cambio de origen comprueban lectura, sucursal, proveedor y estado de la orden o recepcion. El borrador comprueba datos previos al modificar la cabecera. Sugeridos y Ordenes tienen 19 rutas con CRUD por grupo. El catalogo de proveedores admite lectura de cualquiera de los dos modulos.

## Acceso a Mermas por vista

Mermas exige lectura por vista y permiso adicional al escribir. DAT_JAA_MERM gestiona altas, cambios y bajas. DAT_CONSU_MERMA consulta y reportes. DAT_AUDIT_MERMA pendientes y auditoria. Catalogo de sucursales usa vista=consulta o vista=auditoria, gestion por defecto. Etiqueta admite vista=gestion para impresion operativa. Grupo 0 efectivo da alcance total. Sin asignaciones activas en la vista se usa la propia distinta de 000. Los permisos de otras vistas no se suman. DELETE de cabecera solo para editable sin partidas activas, anulacion con motivo por accion reservada. La solicitud delega validacion al SP de DEV que admite EVI_M o MERMA_EVIDENCIA.

## Catálogo de almacenes MB51/MB52

- `GET /dat-almacen/consulta/:front` acepta solo `DAT_JAA_MB51` y `DAT_JAA_MB52`; usa `MbBranchAccess.resolve` con `datmb51` o `datmb52` para exigir R y scope UMS del módulo indicado.
- Conservar `GET /dat-almacen` por compatibilidad con clientes externos. Flutter usa la ruta explícita con su Front.
- No agregar relación `dat-almacen` al catálogo Front/Backend ni crear grants de BD. `DAT_ALMACEN` no tiene `SUC`; la consulta conserva todas las filas en orden `ALMACEN`, incluidos estados `ACTIVO` nulos/inactivos.

## Clases de movimiento MB51

- MB51 usa `GET /dat-cmov/consulta/:front`; la única relación actual es `DAT_JAA_MB51`/`dat-cmov`, y API exige R efectiva de ese par antes de consultar `DAT_CMOV`.
- `DAT_CMOV` funciona como catálogo global sin filtro de sucursal; no agregar UMS para esta lectura.
- Conservar `GET /dat-cmov` como ruta legacy con JWT mientras no se inventaríen sus consumidores externos. El Flutter local debe usar la ruta contextual; no retirar ni endurecer la legacy hasta completar esa revisión.

## Insumos de Taller

- Fronts `DAT_JAO_INSUMO`, `DAT_JAO_INSUMO_MAQUILADO` y `DAT_JAO_INSUMO_BISELADO` mapean a `traspasos-almacenes`. Exigir CRUD y alcance del Front llamador; `datart`, `datmb52`, `jrq` y lectura de colaboradores son dependencias R.
- La descarga directa de insumos requiere C y sucursal autorizada. No habilitar U/D a esos Fronts si no hay función que lo requiera.
- Los traspasos a T001 permanecen bajo CRUD de `DAT_JAA_TRAS`; el receptor debe estar activo, en Taller/Biselado y en `SUC_ENT`. No fijar sucursal o IDs de personas en código.
- Al completar T001, registrar en `INSUMO_HIST` solo artículos incluidos de clases 30201/30202; usar la clave DOC+IDPD para evitar duplicados y mantener todo dentro de la transacción de traspaso.
- Inventario real, grants DEV, scripts y recuperación: `INVENTARIO_BD_INSUMOS_PABLO_20261223.md`.
