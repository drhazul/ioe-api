# Inventarios API

## Traspasos entre almacenes (`DAT_JAA_TRAS`)
- Réplica en `IOELOCAL` aplicada el 2026-12-10: `sql/2026-12-10_traspasos_ioelocal.sql` instala el esquema, catálogo final, historial, soporte de existencias MB52, índices y acceso de menú para `ENCARGADO DE SUCURSAL`. No copia documentos ni saldos de `IOEDESARROLLO` ni modifica usuarios.
- `ENCARGADO DE SUCURSAL` (`IDROL=13008`) tiene acceso únicamente en `DF01`, `DF04` y `DF05`; las consultas, historial, creación y operaciones del API quedan restringidas a la sucursal del token. El menú filtra otras sucursales. Configuración idempotente: `sql/2026-12-09_traspasos_encargado_sucursal.sql`.
- `GET/POST /traspasos-almacenes` lista por almacén de entrada y crea cabeceras en `BORRADOR`.
- `GET /traspasos-almacenes/historial` lista eventos paginados; registra solicitudes, cambios en artículos y transiciones de estatus en `TRASPASO_HIST`.
- Las descripciones indican claramente cuándo se creó/liberó la solicitud, se envió el traspaso al destino o se contabilizó y actualizaron las existencias. El historial importa liberaciones y envíos previos desde `AUDIT_LOG` con sus fechas originales.
- Script idempotente de historial: `sql/2026-12-09_traspasos_historial.sql`; también incorpora solicitudes y contabilizaciones históricas disponibles.
- La consulta del detalle preagrupa el stock por documento y ubicación sin hacer escrituras al abrirlo; índices en sucursal/almacén/artículo se crean con `sql/2026-12-09_traspasos_detalle_performance.sql`.
- Usa `TRASPASO_CTRL_DOCPRE`, `TRASPASO_DET_ART` y `TRASPASO_ESTATUS`; DDL en `sql/2026-11-30_traspasos_almacenes.sql`.
- La creación de solicitud no registra movimientos de inventario.
- DAT_JAO_INSUMO usa `dbo.INSUMO_HIST` como historial de descargas. La migración `sql/2026-12-15_insumo_hist.sql` crea la tabla vacía, sin importar traspasos anteriores. Al contabilizar un nuevo traspaso a `T001`, el API persiste en la misma transacción artículos de Taller → Insumos de clases Maquilado/Biselado, sucursal, descripción, cantidad, laboratorio, colaborador y fecha; DOC/IDPD evita duplicados.
- `GET /traspasos-almacenes/insumos-historial` lista por sucursal y filtros de colaborador, artículo y fecha; `/insumos-historial/colaboradores` devuelve solo colaboradores presentes en los resultados para sucursal, artículo y fechas seleccionados; `GET /traspasos-almacenes/insumos-historial/resumen?suc=...` agrega cantidades descargadas por artículo.
- `GET /:doc/articulos` devuelve existencia total (`SUM(DAT_MB51.CTDA)` por sucursal, almacén de salida y artículo) y costo unitario actual (`DAT_ART.CTOP`) como `IMP`; si hay varios UPC para el artículo, usa un costo no nulo/no cero disponible. `TOTAL` se calcula como cantidad por costo actual, también para renglones existentes con total guardado en cero. `POST /:doc/articulos` agrega renglones solo a documentos `BORRADOR`.
- `PATCH /:doc/articulos/:idpd` actualiza cantidad y costo desde `DAT_ART.CTOP`, recalcula total de renglón y encabezado; `DELETE /:doc/articulos/:idpd` elimina el artículo y recalcula el encabezado. Ambos endpoints exigen que el documento permanezca en `BORRADOR`; no generan movimientos de inventario.
- Al crear `002` → `001`, `docFuente` es opcional; si se proporciona, debe ser una recepción `CONTABILIZADO` del almacén `002` de la sucursal del usuario. Se guarda en `DOC_ENT` y se copian los artículos aceptados de `REC_CTO_HIST`. Al crear `001` → `002`, la referencia opcional debe ser un traspaso no cancelado/rechazado de la pestaña Piso de Venta (`ALM_ENT='001'`); se guarda en `DOC_SAL`. Solo si ese documento está `COMPLETADO`, se copian únicamente los artículos incluidos (`INCLUIR=1`) y se exige que la selección esté confirmada; para los demás estatus se conserva la importación de todos sus renglones con cantidad positiva. `GET /documentos-fuente` valida y previsualiza los renglones antes de crear. La creación y copia son transaccionales.
- Cuando el borrador incluye documento fuente, los artículos importados inician sin confirmar (`CONF_ART=0`, `INCLUIR=0`). `PATCH /:doc/articulos/seleccion` confirma únicamente IDs seleccionados y cantidades capturadas; liberar está bloqueado hasta confirmar. `CONF_ART` e `INCLUIR` tienen migración idempotente `sql/2026-12-09_traspasos_seleccion_articulos.sql`; documentos anteriores conservan la selección confirmada por defecto.

## Devoluciones a proveedor DEV_PROVD (2026-08-28)

- Módulo `src/modules/devoluciones-proveedor`, ruta `/devoluciones-proveedor`, exclusivo del Jefe de Inventarios y administradores.
- DEV_PROVD conserva una sola evidencia fotográfica de 500 bytes a 500 KB por documento; la solicitud valida esa evidencia global y procesa únicamente los detalles activos seleccionados.
- El catálogo DEV_PROVD soporta búsqueda específica por ART/UPC/descripción y filtros independientes de jerarquía/graduación para el panel equivalente a Transferencias.
- DEV_PROVD permite editar cantidad, motivo, lote, caducidad y reemplazar fotografías en borrador; los endpoints de evidencias validan que imagen y renglón activo pertenezcan al documento indicado.
- La creación de DEV_PROVD requiere exactamente una orden de compra o recepción de mercancía válida para la sucursal y proveedor; sus artículos se consultan desde `/sugeridos/:nped` o `/recepciones/documentos/:docrec`.
- Las acciones del listado usan los endpoints por documento para autorizar, rechazar, cancelar, enviar a tránsito y recibir; tránsito crea/reutiliza el envío en una transacción y recepción incorpora el estado real `RECIBIDA`.
- Cuando la importación no proporciona costo, el alta obtiene `DAT_ART.CTOP` y recalcula el importe del renglón; el script `sql/2026-09-12_devoluciones_proveedor_costo_cero_fix.sql` corrige registros previos en cero y actualiza el SP.
- Script operativo de acciones: `sql/2026-09-03_devoluciones_proveedor_acciones_listado.sql`.
- Reutiliza `DAT_PROVD`, `DAT_ART`, `DAT_CMOV` 102, `DAT_CTR_DOC`, `DAT_MB51`, `AUDIT_LOG` y el acceso `MOD_FRONT` ya existente.
- La solicitud reserva sin descontar stock; `trg_dat_art_dev_provd_reserva` evita consumo incompatible y la autorización transaccional/idempotente registra la única salida real.
- Consolida solicitudes del mismo proveedor mediante relación normalizada y registra guía, transportista, cajas, RMA y salida física.
- Script: `sql/2026-08-28_devoluciones_proveedor_dev_provd.sql`; diseño completo: `docs/modules/inventarios/devoluciones_proveedor_dev_provd.md`.

## Recepción de mercancías DAT_REC (2026-08-11)

- Nuevo `RecepcionesModule` con ruta `/recepciones`, alcance por `DAT_REC`/`USR_MOD_SUC` y proyecciones financieras restringidas a administración de Inventarios.
- Reutiliza `REC_CAB_PED`, `REC_DET_PED`, `REC_CTRL_DOC_REC`, `REC_CTO_HIST`, movimiento `101`, `DAT_CTR_DOC`, `DAT_MB51`, `DAT_ART` y `AUDIT_LOG`.
- El flujo separa recepción física, solicitud, autorización/contabilización y rechazo. La autorización es transaccional, serializada e idempotente.
- Script: `sql/2026-08-11_recepcion_mercancias_dat_rec.sql`. Diseño y matrices: `docs/modules/inventarios/recepcion_mercancias_dat_rec.md`.
- `GET /recepciones` acepta filtros independientes `oc`, `proveedor`, `from/to` y restringe pedidos pendientes a `DF01/DF04/DF05/DF06`.
- `GET /recepciones/catalogos/proveedores` devuelve `DAT_PROVD` activo ordenado por ID numérico, igual que en Órdenes de compra; `GET /recepciones` acepta `prov` para filtrar por ID.
- `GET /recepciones/historial` acepta `oc`, `prov`, `from/to` y `suc`; la pantalla no expone filtro de estatus.
- `ENCARGADO DE SUCURSAL` (`IDROL=13008`) queda forzado a la sucursal asignada y no tiene acceso a `/recepciones/historial` ni `/recepciones/indicadores`.
- La creación por Encargado transiciona automáticamente de `RECEPCION_FISICA` a `VALIDADO`; desde ese momento deja de aparecer en su listado, pero permanece activo y visible para autorización o rechazo por Jefe/Analista de Inventarios. Script: `sql/2026-08-17_recepcion_validado_encargado.sql`.
- Borradores de captura: `GET/POST /recepciones/:nped/borrador`, tablas `REC_BORRADOR_REC/REC_BORRADOR_REC_DET` y SP `sp_rec_recepcion_borrador_guardar/eliminar`. Script: `sql/2026-08-11_recepcion_mercancias_borrador_sucursal.sql`.
- `GET /recepciones/:nped` devuelve totales calculados y la recepción activa (`docrecActivo`/`estatusRecepcion`) para que el detalle cargue los datos persistidos en lugar de una captura vacía. `GET /recepciones/documentos/:docrec` conserva los campos `DEP/SDEP/CLS/SCLS/SCLS2/SPH/CYL/ADIC` y la ruta jerárquica por renglón para la revisión administrativa filtrable y agrupada.
- El documento administrativo incluye además todos los renglones activos de la O.C.; cuando un artículo no fue capturado físicamente se proyecta con cantidad cero y puede mostrarse como faltante en la tabla `VALIDADO`.
- `PATCH /recepciones/documentos/:docrec/items/:idrec/cantidad-fisica` permite exclusivamente al Jefe de Inventarios ajustar un renglón `VALIDADO`; recalcula cantidad aceptada, importe, faltante/sobrante y auditoría mediante `sp_rec_recepcion_actualizar_cantidad`. Script: `sql/2026-08-17_recepcion_editar_cantidad_jefe.sql`.
- Los nuevos `DOCREC` se calculan contra `REC_CTRL_DOC_REC`, `DAT_CTR_DOC` y `DAT_MB51`; cada renglón usa `IDREC=REC-{DOCREC}-{fila}` para evitar colisiones con movimientos legacy. Script: `sql/2026-08-17_recepcion_identificadores_unicos.sql`. La recepción y la O.C. `450002277` usadas para verificar la corrección fueron eliminadas posteriormente, con reversión transaccional del stock, mediante los scripts `sql/2026-08-17_eliminar_recepcion_prueba_450002277.sql` y `sql/2026-08-17_eliminar_oc_prueba_450002277.sql`.
- El detalle de O.C. proyecta `DEPA/SUBD/CLAS/SCLA/SCLA2`, `SPH/CYL/ADIC` y una ruta jerárquica descriptiva obtenida de `JRQ_DEPA/JRQ_SUBD/JRQ_CLAS/JRQ_SCLA/JRQ_SCLA2`, sin crear tablas nuevas.
- Si el Encargado crea una recepción con `TIPO_RECEPCION=RECHAZO`, el servicio reutiliza `sp_rec_recepcion_fisica` y después `sp_rec_recepcion_rechazar`; el resultado queda `RECHAZADO`, no se lista nuevamente para la sucursal y sigue asociado como documento activo para Jefe/Analista.
- El cierre documental utiliza los campos existentes: `FOLIO_DOC` recibe uno o varios folios separados por ` | `, y `REC_GUIA_PED` conserva `GUIA` como texto libre y `PAQUETERIA`; no requiere migración de base de datos.
- Script `sql/2026-08-18_recepcion_jefe_edicion_devolucion.sql`: agrega edición documental y costo para el Jefe sobre `VALIDADO`; costo sincroniza `REC_DET_PED.CTO`, `REC_CTO_HIST.CTDVTA`, importes de recepción/O.C. y auditoría.
- `sp_rec_recepcion_devolver_sucursal` copia cabecera, guía y renglones a `REC_BORRADOR_REC*`, cambia la recepción a `DEVUELTO` y la O.C. a `PROCESADO` sin afectar stock ni MB51. El endpoint administrativo `rechazar` usa esta devolución; el rechazo de mercancía del Encargado continúa usando `sp_rec_recepcion_rechazar` durante la creación.

## Planeacion y sugeridos de compra (2026-07-10)

- IOELOCAL actualizado el 2026-12-10 con `sql/2026-12-10_recepcion_estatus_oc_recibido.sql`: 388 O.C. con recepción contabilizada y movimiento 101 quedaron `RECIBIDO`; el documento de recepción conserva `CONTABILIZADO`, y ese estatus se desactivó del catálogo de O.C.
- Al contabilizar una recepción, el documento en Recepción de mercancías queda `CONTABILIZADO` y la O.C. queda `RECIBIDO`, incluso cuando queden faltantes; las diferencias permanecen como evidencia histórica y la O.C. no vuelve a Pedidos pendientes.
- El catálogo agrega `RECHAZADO`; `sp_rec_recepcion_rechazar` sincroniza ese estado en `REC_CAB_PED`. El Jefe puede cancelar la O.C. o actualizar únicamente `CTDPED`; se rechazan costo, unidad, altas y bajas mientras permanezca rechazada. Script `sql/2026-08-21_recepcion_rechazo_sincroniza_oc.sql`.
- `POST /sugeridos/:nped/devolver-sucursal` devuelve una recepción `RECHAZADO` mediante motivo obligatorio. `sp_rec_recepcion_devolver_sucursal` la marca `DEVUELTO`, cambia la O.C. a `PROCESADO`, reconstruye el borrador y pone sus cantidades en cero para recaptura; script `sql/2026-08-21_recepcion_rechazada_devolver_sucursal.sql`.
- La transición a `VALIDADO` sincroniza recepción y O.C.; el estado se agrega a `ESTATUS_SUG`, aparece en el filtro de Órdenes de compra y permanece visible para la revisión administrativa de DAT_REC. Script `sql/2026-08-21_recepcion_validado_sincroniza_oc.sql`.
- El Jefe puede cancelar una O.C. `VALIDADO` mediante la acción existente de Órdenes de compra. El API descarta cualquier documento con cantidades recibidas, recepción contabilizada o movimientos y, cuando es seguro, marca `REC_CTRL_DOC_REC` como `CANCELADO` y `REC_CAB_PED` como `ANULADO` atómicamente; el filtro existente permite volver a consultarla.

- Nuevo modulo `SugeridosModule` registrado en `AppModule` con ruta base `/sugeridos` y codigo front `DAT_JAA_SUG`.
- `GET /sugeridos/calculo` ejecuta `sp_sugeridos_calcular`, reemplazando consultas Access encadenadas con CTEs sobre `DAT_ART`, `DAT_MB51` y clases de venta en `DAT_CMOV.RELACION='VTAS'`.
- Desde `2026-09-01`, los artículos `RESURTIBLE` debajo de `STOCK_MIN` aplican la reposición mínima antes del descarte por cobertura (`FAC_REAB <= 0`), evitando que desaparezcan del resultado cuando la sugerencia por demanda es cero. Script `sql/2026-09-01_sugeridos_resurtible_stock_min_fix.sql`.
- `POST /sugeridos` ejecuta `sp_sugeridos_crear_oc` para crear cabecera/detalle en `REC_CAB_PED` y `REC_DET_PED`; el flujo operativo usa `ABIERTO -> PENDIENTE -> PROCESADO` y `ANULADO`.
- `GET /sugeridos` excluye cabeceras legacy huérfanas `ABIERTO` sin detalle activo y con `NART/IMPP` nulos, para no mostrar documentos vacíos ajenos al flujo del módulo.
- Catalogos: `/sugeridos/catalogos/sucursales`, `/sugeridos/catalogos/proveedores` y `/sugeridos/catalogos/estatus`.
- Script operativo: `sql/2026-07-10_sugeridos_compra_modulo_base.sql`.

## Merma (2026-06-12)

- `src/main.ts` configura body parser JSON/urlencoded a `1mb` para que `POST/PATCH /mermas/:docmer/detalle` acepte evidencia `EVI_M` dentro del limite funcional.
- El servicio conserva la validacion de data URL de imagen y maximo de 700000 caracteres para no guardar evidencias sobredimensionadas.
- Desde el ajuste `2026-07-23`, la contabilizacion registra `CTDA/CTOT` negativos en `DAT_MB51`, alineados con la salida aplicada al stock.

## Transferencias entre sucursales (2026-06-09)

- Acceso en `IOELOCAL` (2026-12-03): se replicó para `jefcom`/`Jefe de Compras y Reabasto` el menú `DAT_JAA_TRAN` validado en IOEDESARROLLO; se quitó `DAT_REP_TRAN` y se conservaron los demás módulos del grupo. El usuario y el rol ya existían en IOELOCAL. Script: `sql/2026-12-03_jefe_compras_reabasto_transferencias_ioelocal.sql`.
- Nuevo modulo `TransferenciasModule` registrado en `AppModule`.
- Endpoints principales: `GET/POST/PATCH /transferencias`, detalle `POST/PATCH/DELETE /transferencias/:doc/detalle/:idpd`, acciones `enviar`, `liberar`, `rechazar`, `preparar`, `transito`, `recibir`, `contabilizar`.
- `GET /transferencias` soporta filtros separados `doc`, `usuario`, `from` y `to`; `GET /transferencias/notificaciones` devuelve documentos activos para seguimiento.
- Reportes `DAT_REP_TRAN`: `GET /transferencias/reportes` lista documentos de todos los estatus bajo filtro y `GET /transferencias/reportes/:doc` devuelve detalle de solo lectura; ambos son para jefe de inventarios/admin y exponen `hasIncidencia` por renglones con `ESTATUS_R=INCIDENCIA`.
- `GET /transferencias/catalogos/articulos` soporta filtros `searchBy`, `depa`, `subd`, `clas`, `scla`, `scla2`, `sph`, `cyl` y `adic`.
- `POST /transferencias/:doc/detalle/:idpd/evidencia` guarda evidencia fotografica en `TRAN_EVID`; solo aplica en `PREPARACION` y para la sucursal origen/surtidora.
- `POST /transferencias/:doc/transito` valida que todos los renglones activos tengan evidencia; la imagen recibida debe ser data URL de imagen, mayor a 500 bytes y maximo 500 KB.
- El catalogo de articulos consulta `DAT_ART`; para sucursal origen `DF02` usa el inventario almacenado como `DF01` en `DAT_ART`.
- Para rol `invjef`, el listado fuerza `estatus=PENDIENTE`, pero puede crear solicitudes desde el modulo operativo.
- Para roles `aux` y `enc_sucursal`, el listado se limita a `BORRADOR`, `PREPARACION`, `TRANSITO` y `REVISANDO`; notificaciones agrega `LIBERADA` solo para la sucursal origen/surtidora (`SUC_SAL`) como mercancia por surtir y `TRANSITO` solo para la sucursal solicitante (`SUC_ENT`).
- En listado general, documentos `TRANSITO` solo son visibles para la sucursal solicitante (`SUC_ENT`); la sucursal origen deja de verlos una vez enviados a transito.
- En listado general, documentos `BORRADOR` solo son visibles para la sucursal solicitante (`SUC_ENT`).
- Script operativo: `sql/2026-06-09_transferencias_modulo_base.sql`.
- El flujo oficial es `BORRADOR -> PENDIENTE -> LIBERADA -> PREPARACION -> TRANSITO -> REVISANDO/INCIDENCIA -> CONTABILIZADO`.
- La salida a transito registra `DAT_MB51` con movimiento `121`; la contabilizacion registra destino `123` y diferencias con `122/124`.
- Desde el ajuste `2026-07-23`, la salida `121` y el sobrante/descuento `124` registran `CTDA/CTOT` negativos en origen; el reintegro `122` y la entrada `123` continúan positivos.
- `sql/2026-07-23_mb51_movimientos_historicos_signo_fix.sql` corrige los movimientos históricos oficiales de salida que quedaron positivos, sin modificar nuevamente `DAT_ART.STOCK`.
