# Inventarios API

## Modificación masiva DAT_ART (preproducción, 2026-12-22)

- UPC se resuelve por sucursal y ART único, con previsualización, protección de promociones y auditoría transaccional. La captura masiva acepta hasta 15 caracteres; `DAT_ART.UPC` y el UPC anterior/nuevo de auditoría tienen ancho 18. Contrato y dependencias: [DAT_ART_MODIFICACION_MASIVA_UPC_20261222.md](DAT_ART_MODIFICACION_MASIVA_UPC_20261222.md). Activación de desarrollo documentada; UAT local pendiente.

## Devoluciones a proveedor DEV_PROVD (2026-08-28)

- Módulo `src/modules/devoluciones-proveedor`, ruta `/devoluciones-proveedor`, exclusivo del Jefe de Inventarios y administradores.
- DEV_PROVD conserva una sola evidencia fotográfica de 500 bytes a 500 KB por documento; la solicitud valida esa evidencia global y procesa únicamente los detalles activos seleccionados.
- El catálogo DEV_PROVD soporta búsqueda específica por ART/UPC/descripción y filtros independientes de jerarquía/graduación para el panel equivalente a Transferencias.
- DEV_PROVD permite editar cantidad, motivo, lote, caducidad y reemplazar fotografías en borrador; los endpoints de evidencias validan que imagen y renglón activo pertenezcan al documento indicado.
- El alta manual de DEV_PROVD permite omitir orden de compra y recepción, manteniendo la validación de sucursal autorizada. Si se informa origen, debe ser exactamente una orden de compra o recepción válida para sucursal y proveedor; informar ambas se rechaza. Los artículos de un origen se consultan desde `/sugeridos/:nped` o `/recepciones/documentos/:docrec`.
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
- `GET /recepciones` acepta filtros independientes `oc`, `proveedor`, `from/to` y utiliza sucursales autorizadas de `DAT_SUC`, sin el registro general `000`.
- `GET /recepciones/catalogos/proveedores` devuelve `DAT_PROVD` activo ordenado por ID numérico, igual que en Órdenes de compra; `GET /recepciones` acepta `prov` para filtrar por ID.
- `GET /recepciones/historial` acepta `oc`, `prov`, `from/to` y `suc`; la pantalla no expone filtro de estatus.
- `ENCARGADO DE SUCURSAL` (`IDROL=13008`) puede seleccionar entre sus sucursales autorizadas y no tiene acceso a `/recepciones/historial` ni `/recepciones/indicadores`.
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

- Al contabilizar una recepción se cierra también la O.C. como `CONTABILIZADO`, incluso cuando queden cantidades no recibidas; esas diferencias permanecen como evidencia histórica y la O.C. no vuelve a Pedidos pendientes.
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

- Nuevo modulo `TransferenciasModule` registrado en `AppModule`.
- Endpoints principales: `GET/POST/PATCH /transferencias`, detalle `POST/PATCH/DELETE /transferencias/:doc/detalle/:idpd`, acciones `enviar`, `liberar`, `rechazar`, `preparar`, `transito`, `recibir`, `contabilizar`.
- `GET /transferencias` soporta filtros separados `doc`, `usuario`, `from` y `to`; `GET /transferencias/notificaciones` devuelve documentos activos para seguimiento.
- Operacion `DAT_JAA_TRAN` y reportes `DAT_REP_TRAN` usan asignaciones independientes en Acceso por sucursal. Sin asignaciones activas se conserva la sucursal propia distinta de 000. El grupo Front 0 efectivo concede alcance total. En BORRADOR, TRANSITO y REVISANDO solo el destino ve el documento. Tras enviar a TRANSITO, un origen sin acceso al destino recibe confirmacion minima.
- Reportes `DAT_REP_TRAN` requiere lectura efectiva y perfil jefe de inventarios/admin o acceso total explícito. Aplica también al selector de sucursales de reportes. `GET /transferencias/reportes` lista documentos de todos los estatus bajo filtro y `GET /transferencias/reportes/:doc` devuelve detalle de solo lectura. Ambos exponen `hasIncidencia` por renglones con `ESTATUS_R=INCIDENCIA`.
- `GET /transferencias/catalogos/articulos` soporta filtros `searchBy`, `depa`, `subd`, `clas`, `scla`, `scla2`, `sph`, `cyl` y `adic`.
- `POST /transferencias/:doc/detalle/:idpd/evidencia` guarda evidencia fotografica en `TRAN_EVID`; solo aplica en `PREPARACION` y para la sucursal origen/surtidora.
- `POST /transferencias/:doc/transito` valida que todos los renglones activos tengan evidencia; la imagen recibida debe ser data URL de imagen, mayor a 500 bytes y maximo 500 KB.
- El catalogo de articulos consulta `DAT_ART`; DF02 comparte inventario con DF01 y no es un origen seleccionable. La equivalencia de inventario no concede acceso documental.
- Para rol `invjef`, el listado fuerza `estatus=PENDIENTE`, pero puede crear solicitudes desde el modulo operativo.
- Para roles `aux` y `enc_sucursal`, el listado se limita a `BORRADOR`, `PREPARACION`, `TRANSITO` y `REVISANDO`; notificaciones agrega `LIBERADA` solo para la sucursal origen/surtidora (`SUC_SAL`) como mercancia por surtir y `TRANSITO` solo para la sucursal solicitante (`SUC_ENT`).
- En listado general, documentos `TRANSITO` solo son visibles para la sucursal solicitante (`SUC_ENT`); la sucursal origen deja de verlos una vez enviados a transito.
- En listado general, documentos `BORRADOR` solo son visibles para la sucursal solicitante (`SUC_ENT`).
- Script operativo: `sql/2026-06-09_transferencias_modulo_base.sql`.
- El flujo oficial es `BORRADOR -> PENDIENTE -> LIBERADA -> PREPARACION -> TRANSITO -> REVISANDO/INCIDENCIA -> CONTABILIZADO`.
- La salida a transito registra `DAT_MB51` con movimiento `121`; la contabilizacion registra destino `123` y diferencias con `122/124`.
- Desde el ajuste `2026-07-23`, la salida `121` y el sobrante/descuento `124` registran `CTDA/CTOT` negativos en origen; el reintegro `122` y la entrada `123` continúan positivos.
- `sql/2026-07-23_mb51_movimientos_historicos_signo_fix.sql` corrige los movimientos históricos oficiales de salida que quedaron positivos, sin modificar nuevamente `DAT_ART.STOCK`.

## Contrato horario CDMX (2026-11-04)

Fechas comerciales usan adaptación compartida SQL/API/Flutter, sin falsa Z ni conversión por zona del dispositivo; auditoría conserva UTC. MB51 adapta FCND/FCNC y filtros de calendario; PS/conteos comparten contrato central de respuesta. Mantener separado alcance de reparación FCNC de 15 filas NC300007708 y despliegue preventivo pendiente. [Contrato y validación](../../CONTRATO_FECHAS_CDMX.md).

## Autorización CRUD de conteos (2026-12-18)

Fuente local: `GET /conteos` requiere R; `POST /conteos/:cont/upload-items` requiere C; demás POST operativos requieren U. `POST apply-adjustment` sigue acción de negocio con efecto en stock y debe conservar sus controles específicos. `/datcontctrl` y `/datdetsvr` usan CRUD R/C/U/D por pareja Front `DAT_JAA_ALM` + Backend (`datcontctrl`/`datdetsvr`) y alcance UMS `DAT_JAA_ALM`; grupo Front `0` explícito es acceso total. `sync-capturas` requiere R en `DAT_CONT_CAPTURA` y asignación de esa misma sucursal. `datestord` no quedó integrado. DEV tiene tres permisos activos del grupo 3 para DAT_JAA_ALM (backend 10, 12 y 13). Verificar asignaciones individuales antes de UAT.


## Ola76 — Sugeridos y órdenes de compra

Cálculo consulta DAT_JAA_SUG. Lista, artículos por proveedor, alta y documentos de compra consultan DAT_ORD_COMP. GET /sugeridos/catalogos/sucursales usa ordenes=1 para el selector de órdenes. La operación del servidor determina el alcance de los datos. Solo grupo Front 0 efectivo concede alcance general. Sin vínculos activos se conserva la sucursal propia válida distinta de 000. Las restricciones de jefatura siguen separadas.

## Recepciones por grupo Front

Las 19 rutas exigen R por DAT_REC / recepciones. Alta y confirmar masiva requieren C adicional, guardar borrador requiere C y U, acciones y ediciones requieren U. Validar masiva es solo lectura. Las restricciones de negocio de encargado, jefe y autorizador siguen vigentes. Grupo 0 efectivo tiene alcance total. Para los demas se usan asignaciones activas de DAT_REC o sucursal propia de USUARIO si no existe asignacion. Se excluye 000. Proveedores sigue siendo catalogo comun. Flutter permite seleccionar entre destinos autorizados al encargado sin desbloquear historial ni indicadores. DEV_PROVD comparte detalle con el grupo 3.

## Alcance de devoluciones y sugeridos

DEV_PROVD exige R en sus 26 rutas y conserva las restricciones de negocio de Jefatura de Inventarios y administradores. Altas requieren C, cambios y acciones U, baja de partida D. Consolidar y reemplazar evidencia documental requieren C y U. Cada documento del envio debe pertenecer al alcance autorizado. El alta y el cambio de origen comprueban lectura, sucursal, proveedor y estado de la orden o recepcion. El borrador comprueba datos previos al modificar la cabecera. Sugeridos y Ordenes tienen 19 rutas con CRUD por grupo. El catalogo de proveedores admite lectura de cualquiera de los dos modulos.

## Acceso a Mermas por vista

Mermas exige lectura por vista y permiso adicional al escribir. DAT_JAA_MERM gestiona altas, cambios y bajas. DAT_CONSU_MERMA consulta y reportes. DAT_AUDIT_MERMA pendientes y auditoria. Catalogo de sucursales usa vista=consulta o vista=auditoria, gestion por defecto. Etiqueta admite vista=gestion para impresion operativa. Grupo 0 efectivo da alcance total. Sin asignaciones activas en la vista se usa la propia distinta de 000. Los permisos de otras vistas no se suman. DELETE de cabecera solo para editable sin partidas activas, anulacion con motivo por accion reservada. La solicitud delega validacion al SP de DEV que admite EVI_M o MERMA_EVIDENCIA.

## Traspasos entre almacenes — CRUD por grupo Front

- Módulo API `src/modules/traspasos-almacenes`, ruta `/traspasos-almacenes`; Front `DAT_JAA_TRAS` se relaciona con Backends `traspasos-almacenes`, `datart` y `jrq`.
- La API requiere R/C/U/D por verbo en las rutas del módulo. `GET /traspasos-almacenes/catalogos/sucursales` devuelve solo sucursales permitidas con claves `{suc,nombre}`.
- Lectura de artículos usa `/datart/consulta/DAT_JAA_TRAS` y solo acepta R. Catálogos JRQ usan `GET /jrq/:tabla?front=DAT_JAA_TRAS`, solo con R y alcance de sucursal válido; rutas JRQ históricas conservan su contrato.
- Para datos del módulo, UMS activa `DAT_JAA_TRAS` es fuente exacta; sin asignaciones se usa `USUARIO.SUC` válida y diferente de `000`. Grupo Front `0` explícito da alcance total. Origen y destino deben estar autorizados en documentos.
- Se conservaron estados y lógica de existencias. Para el flujo T001, receptor se valida activo y de Taller/Biselado en `SUC_ENT`; las escrituras de traspasos conservan CRUD de `DAT_JAA_TRAS`. Esta integración no cambió grants de ese Front ni creó filas UMS.

## Insumos de Taller — integración selectiva (2026-12-23)

- Fronts `DAT_JAO_INSUMO`, `DAT_JAO_INSUMO_MAQUILADO` y `DAT_JAO_INSUMO_BISELADO` tienen una relación cada uno con Backend `traspasos-almacenes` (DEV `IDMODULO=2041`). Lecturas compartidas `datart`, `datmb52`, `jrq` y colaboradores se mantienen R.
- `GET /traspasos-almacenes/insumos-historial*` valida R y sucursal del Front enviado. `POST /traspasos-almacenes/insumos-descargar` exige C; U/D no se asignaron. `GET /ordenes-trabajo/taller-colaboradores?front=...&suc=...` valida R del Front y limita la lista a la sucursal solicitada.
- Descarga directa mueve existencias de T001 e inserta historial dentro de transacción. Completar traspaso a T001 agrega historial de artículos incluidos de clases 30201/30202, único por DOC+IDPD. Ambos flujos validan alcance y longitudes de columnas reales.
- En IOEDESARROLLO ya existían tabla, índices y relaciones de grupo. Se insertaron tres grants CRUD en DEV; no se ejecutó DDL ni se alteró historial. Detalle de claves, restricciones y reversa: `INVENTARIO_BD_INSUMOS_PABLO_20261223.md`.
