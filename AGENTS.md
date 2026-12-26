# Instrucciones de agente para ioe-api

## Editor de jerarquías JRQ
- El editor vive en `src/modules/jrq` y conserva los consumidores históricos `/jrqdepa|jrqsubd|jrqclas|jrqscla|jrqscla2|jrqguia`.
- Las rutas JRQ reciben Front canónico del mapa inverso: `DAT_JAA_CAT`, `DAT_JAA_TRAS`, `PV_CAJAS`, `DAT_JAO_ORD`, `DAT_JAA_MERM`, `DAT_JAA_MB51`, `DAT_JAA_MB52`, `DAT_JAA_SUG` o `DAT_REC`. GET/HEAD/preview/export requieren R; import exige R y C para alta o U para cambio. El editor dedicado usa `DAT_JAA_CAT`; no agregar borrado/edición fila por fila a ese editor. Las rutas legacy conservan CRUD histórico y validan su Front caller.
- Aplicar una hoja por transacción SERIALIZABLE; revalidar permiso y vista previa; auditar en la misma transacción. No borrar claves ausentes ni exigir padres de otras hojas.
- JRQ es catálogo global y carece de `SUC`; no inventar filtros por sucursal ni nuevas FK. `DAT_JAA_TRAS` conserva gate de sucursal como precondición de acceso, sin filtrar jerarquías por SUC. Mantener plan, seguimiento e inventario DEV en `../../docs/jerarquias_jrq/`.

> C01 retirado de master productivo el 2026-11-05; desarrollo preservado en feature/lealtad-c01-preservado-20261105. Fechas comerciales se presentan sin convertir zona del dispositivo.

- C01 lealtad (2026-10-23): conservar error estructurado seguro, consulta por folio/sucursal y aliases privados `USER_API_FEDERADA`/`PASSWORD_API_FEDERADA`; nunca sustituir cuenta HTTP por SQL ni convertir un fallo en no participante. UAT local con `scripts/start-c01-dev.cjs` fijado a IOEDESARROLLO. Contrato: `docs/modules/punto_venta/LEALTAD_C01_DIAGNOSTICO_20261023.md`.

- Punto de venta / fechas de proceso (2026-10-15): folios CP/CA/VF, cierre, staging/transmisión MB51 y sellos de facturación/CFDI usan hora local de México derivada de UTC; fechas recibidas como dato de negocio siguen intactas. Aplicar los scripts SQL actualizados junto con API.
- Caja General/Retiros (2026-10-16): `DAT_RET_CTR_SVR.FCNR` conserva UTC y se filtra con límites semiabiertos UTC derivados de `Central Standard Time (Mexico)`; `DAT_CTR_DOC.FCND` y `DAT_CTRL_CTAS.FCND` generados al cerrar/revertir entrega usan hora México. La migración `sql/2026-10-16_retiros_caja_fecha_mexico.sql` es independiente; no ejecutarla sin autorización específica del destino y ventana.

> Abre otros README/AGENTS solo cuando la tarea lo requiera; usa el índice de módulos.

- DEV_PROVD / Devoluciones a proveedor (2026-08-28): módulo `src/modules/devoluciones-proveedor`, ruta `/devoluciones-proveedor`, exclusivo de Jefe de Inventarios/admin; reserva en `DEV_CTRL_PROVD`, protección global `trg_dat_art_dev_provd_reserva` y salida transaccional/idempotente `DAT_MB51` movimiento 102 solo al autorizar. Diseño: `docs/modules/inventarios/devoluciones_proveedor_dev_provd.md`.
- DEV_PROVD / Evidencia (actualizado 2026-09-14): la evidencia es única por documento; `POST /:doc/evidencia` reemplaza la existente y `sp_dev_provd_solicitar` exige al menos una evidencia global, no una por renglón.
- DEV_PROVD / Catálogo artículos (2026-09-03): `/catalogos/articulos` filtra por `searchBy=ART|UPC|DES|TODO` y criterios numéricos independientes `depa/subd/clas/scla/scla2/sph/cyl/adic`.
- DEV_PROVD / Edición y visor (2026-09-03): conservar `PATCH /:doc/detalle/:idpd` para cantidad, motivo, lote y caducidad; `GET /:doc/detalle/:idpd/evidencias` lista imágenes y `PATCH /:doc/detalle/:idpd/evidencias/:evidenceId` reemplaza una, validando documento, renglón activo y estado borrador.
- DEV_PROVD / Acciones listado (2026-09-03): `POST /:doc/transito` usa `sp_dev_provd_enviar_transito` para crear/reutilizar envío y registrar salida; `POST /:doc/recibir` usa `sp_dev_provd_recibir`, solo desde `EN_TRANSITO`. `RECIBIDA` es estado real de documento y envío. Script: `sql/2026-09-03_devoluciones_proveedor_acciones_listado.sql`.
- DEV_PROVD / Documento origen (2026-12-25): el alta manual permite omitir `docOc` y `docRec`; la sucursal recibida sigue validándose. Si se informa origen, debe ser exactamente uno de `docOc` o `docRec` y el servicio valida existencia, sucursal y proveedor contra `REC_CAB_PED`/`REC_CTRL_DOC_REC` antes de ejecutar `sp_dev_provd_crear`. Informar ambos se rechaza; PATCH conserva su regla de origen.
- DEV_PROVD / Costo importado (2026-09-12): `sp_dev_provd_agregar_articulo` interpreta `@CTOP` nulo o cero como costo no informado y usa `DAT_ART.CTOP`; el servicio normaliza costo cero a nulo para recalcular `IMPT` correctamente.

## Contexto del proyecto
- Inventarios / Recepcion de mercancias (2026-08-11): `RecepcionesModule` usa `/recepciones` y codigo `DAT_REC`; reutiliza `REC_CAB_PED/REC_DET_PED`, `REC_CTRL_DOC_REC/REC_CTO_HIST`, movimiento 101 y almacen 002. La recepcion fisica no actualiza inventario; solo la autorizacion transaccional/idempotente lo hace.
- DAT_REC / Pedidos pendientes: filtrar O.C. y proveedor por parámetros independientes y usar sucursales de `DAT_SUC`, excluyendo el registro general `000`, con alcance por usuario; para Encargado de sucursal aplicar en API estado de O.C. exclusivamente `PROCESADO`; Jefe/Analista conservan `PROCESADO/VALIDADO/RECHAZADO`. Al contabilizar una recepción, cerrar la O.C. como `CONTABILIZADO` incluso con faltantes y excluirla de pedidos pendientes. La regularización de O.C. `PARCIAL` solo procede si ya tienen recepción `CONTABILIZADO`; si existe alguna sin esa recepción, la migración debe abortar.
- DAT_REC / Proveedores: exponer catálogo activo ordenado y filtrar pedidos por `prov` (ID de `DAT_PROVD`).
- DAT_REC / Jerarquías y rechazo (2026-08-18): proyectar ruta descriptiva JRQ y campos numéricos de jerarquía/graduación en el detalle. Para tipo `RECHAZO`, el Encargado usa `sp_rec_recepcion_rechazar`; excluir `RECHAZADO` de su cola y conservarlo como recepción activa visible para Jefe/Analista.
- DAT_REC / Datos documentales (2026-08-18): mantener guía como texto libre de hasta 100 caracteres, Paquetería hasta 120 y `FOLIO_DOC` hasta 100; el front serializa folios múltiples con separador ` | ` sin requerir tabla nueva.
- DAT_REC / Revisión Jefe (2026-08-18): `PATCH documentos/:docrec/datos` y `PATCH documentos/:docrec/items/:idrec/costo` son exclusivos de `IDROL=2` y `VALIDADO`. El rechazo administrativo debe devolver a sucursal mediante `sp_rec_recepcion_devolver_sucursal`, no reutilizar el rechazo definitivo de mercancía.
- Órdenes de compra / Cancelación: permitir al Jefe de Inventarios cancelar desde `PROCESADO` únicamente cuando la O.C. no tenga recepción registrada ni `CTDREC`; mantener `ABIERTO/PENDIENTE` bajo la regla existente.
- Órdenes de compra / Filtro por Inventarios (2026-08-20): el API conserva el catálogo global de estados; Flutter oculta `PARCIAL` solo para Jefe y Analista.
- Órdenes de compra / Rechazo sincronizado (2026-08-21): `sp_rec_recepcion_rechazar` también cambia `REC_CAB_PED.ESTATUS` a `RECHAZADO`; el catálogo incorpora ese estado. Solo el Jefe puede modificar `CTDPED` o cancelar una O.C. rechazada, sin permitir cambios de costo/unidad ni altas/bajas.
- Órdenes de compra / Devolver rechazo (2026-08-21): `POST /sugeridos/:nped/devolver-sucursal` es exclusivo del Jefe y reutiliza `sp_rec_recepcion_devolver_sucursal`; admite `RECHAZADO`, lo deja `DEVUELTO`, cambia la O.C. a `PROCESADO` y reconstruye borrador con cantidades en cero.
- Órdenes de compra / Validado sincronizado (2026-08-21): `sp_rec_recepcion_solicitar` cambia tanto la recepción como `REC_CAB_PED` a `VALIDADO`; el catálogo incorpora el estado y DAT_REC administrativo incluye cabeceras `VALIDADO`, mientras sucursal conserva solo `PROCESADO`.
- Órdenes de compra / Cancelar validada (2026-08-21): solo el Jefe puede cancelar una O.C. `VALIDADO`; antes debe comprobarse ausencia de `CTDREC`, recepción contabilizada y `DAT_MB51`, y la transacción cambia la recepción a `CANCELADO` y la cabecera a `ANULADO`.
- Facturación / Timbrado CFDI con Quadrum (2026-09-14 a 2026-10-07): `CfdiModule` monta `/cfdi/*` y timbra, cancela y emite notas de crédito y complementos de pago con Quadrum, sellando del lado de la API con el CSD de cada razón social (`FACT_CSD`). No sustituye a Facturify ni modifica `src/modules/facturacion/`; `FAC_SVR_SHAP.CFDI_PAC` indica quién timbró cada folio. Reglas de trabajo en la sección «Facturación CFDI con Quadrum».
- Contabilidad Odoo (2026-10-23): `OdooAccountingModule` exporta resolvedor interno de `INT_ODOO_CTA_MAP`; exige entidad fiscal, vínculo sucursal vigente y equivalencia `VALIDADA`. Mantener estados fiscales pendientes hasta validación formal. El módulo no crea documentos ni llama JSON-2; no extender a escritura sin outbox, idempotencia y pruebas contables.
- Backend NestJS (TypeScript) modular por feature (`controller -> service -> dto/entity`).
- Persistencia con TypeORM sobre MSSQL (schema `dbo`), entidades/columnas en mayúsculas.
- Seguridad: JWT, `RolesGuard` global, `AuditInterceptor` global, `ValidationPipe` (`whitelist + transform + forbid`).
- Alcance de cambios: este AGENTS principal solo se actualiza cuando hay alteraciones de arquitectura, rutas base o incorporación/eliminación de módulos; las variaciones funcionales se documentan en los AGENTS/README del módulo afectado.

## Arquitectura y estructura real
- `src/main.ts`: bootstrap, CORS (`CORS_ORIGINS`), Swagger en `/docs`.
- `src/app.module.ts`: registro de módulos de dominio.
- `src/config/database.module.ts`: conexión MSSQL con `TypeOrmModule.forRootAsync`.
- `src/common/`: guards, decorators e interceptors compartidos.
- `src/modules/`: módulos funcionales por dominio.
- `datart` (2026-04): `PATCH /datart/:suc/:art/:upc` permite editar `UPC` y rechaza duplicados de `UPC` asignados a otro `ART` dentro de la misma sucursal.
- Punto de venta / Pago de Servicios (2026-04): la salida operativa de folios pagados usa `ESTA='CERRADO_PS'` (compatibilidad de lectura para históricos en `TRANSMITIR`).
- Punto de venta / Pago de Servicios (2026-05-22): en `sp_ps_pago_finalize`, cada comprobante persiste `IMPD` por forma (`IMPP-IMPC`) y no el total del folio; se agrega script `sql/2026-05-22_ps_fix_comprobantes_duplicados_df01_20260520_vf_0061.sql` para corregir el caso `DF01-20260520-VF-0061`.
- Punto de venta / Pago de Servicios (2026-07-24): el despliegue de `sp_ps_pago_finalize` usa variable `@impd` antes de `sp_executesql`; script `sql/2026-07-24_ps_fix_comprobantes_df01_20260723_vf_0022.sql` actualiza SP, corrige formas y resincroniza entrega.
- Facturación / Cliente fiscal (2026-04-06): en `PATCH /factclientshp/:id` la `SUC` del cliente se mantiene inmutable durante updates; no se sobreescribe por `user.suc` ni por payload de edición fiscal.
- Ordenes de trabajo / Asignar (2026-04-21): `GET /ordenes-trabajo/asignar/colaboradores` mantiene contrato con `suc` por query; la UI debe enviar `DAT_LAB.SUC` del laboratorio asignado a la ORD. El payload `laboratorios` agrega `labSuc` para esa resolución sin alterar `suc` de acceso.
- Ordenes de trabajo / Consulta estado (2026-04-23): `GET /ordenes-trabajo` soporta `panelMode='estado'`; la API resuelve `OPV` con `USUARIO.NOMBRE`, restringe `ANULAR` a `admin`/`JEF_TALLER`, persiste `HR_ENT` (`HH:MM`) en `saveDetail` y mantiene `AUDIT_LOG` para anulaciones exitosas.
- Ordenes de trabajo / Consulta estado (2026-06-18, 2026-06-25): `PV_CTR_ORDS.ID_ENTREGA` enlaza la ORD con `PV_CTR_ORDS_ENTREGA`; el encabezado guarda la firma base64 de entrega una sola vez por folio y el detalle de `ESTSEGU=11` puede generar PDF de evidencia con cabecera, detalle, folio de entrega y firma.
- Ordenes de trabajo / Consulta estado (2026-10-13): el SP aplica el flujo histórico seleccionado y `DAT_JAO_ORD_FLUJO_VIS` (incluido `SOLO_EXTERNO`) antes del conteo y paginación. Desplegar `sql/2026-10-13_ordenes_trabajo_estado_visibilidad_paginacion.sql` después de la migración de historial.
- Consulta Estado y Reportes de Taller: aceptar `deferResults=true` para devolver catálogos sin consultar órdenes al entrar; la UI lo desactiva solo al aplicar al menos un criterio.
- Ordenes de trabajo / Consulta estado (2026-06-18, 2026-06-25): `PV_CTR_ORDS_ENTREGA` concentra firma/observaciones del lote y `PV_CTR_ORDS_ENTREGA_DET` registra la composición del folio de entrega con historial por folio, no solo por `IORD`.
- Ordenes de trabajo / Incidencia (2026-04-07): `POST /ordenes-trabajo/regresar-incidencia/lote` valida `ESTSEGU=8` con colaborador asignado y actualiza a flujo `9`; `regresar-tienda` resuelve `9.1/9.2` según `TIPOM`.
- Ordenes de trabajo / Cambio material y Merma (2026-04-08): se agrega `GET/POST /ordenes-trabajo/:iord/cambio-merma/context|preparar|solicitar-autorizacion|crear`, control por `selCtrlOrd` (`NULL/0/13/14/15/16`), staging `PV_ORD_CAMBIO_MERMA_TMP`, `CTD_C_M` (`1|0.5`) y SPs actualizados para diferencia económica sobre fracción afectada.
- Ordenes de trabajo / Cambio material y Merma (2026-04-09): el cálculo `subtotal/iva/total/diferencia` usa `AUT/ORIGEN_AUT` + `REQF` de `PV_CTR_FOL_ASVR` (con compatibilidad `RQFAC`) y `DAT_SUC.IVA_INTEGRADO`, para no depender de `PV_CTR_ORDS.RQFAC` cuando viene `NULL`.
- Ordenes de trabajo / Cambio material y Merma (2026-04-19): contexto/API y SPs priorizan fiscalidad del folio (`REQF` con fallback `RQFAC`) para mantener cálculo económico consistente al crear la ORD derivada.
- Ordenes de trabajo / Cambio material y Merma (2026-04-19): contexto expone `hasStagingRecord` para ocultar captura hasta crear staging; la nueva ORD toma precio unitario desde `DAT_ART` por sucursal y artículo, mientras la original conserva `PVTAT base`.
- Ordenes de trabajo / Cambio material y Merma (2026-04-21): `solicitar-autorizacion` fija `selCtrlOrd=14`; `POST /ordenes-trabajo/:iord/cambio-merma/retrabajo` devuelve a `15`; `POST /ordenes-trabajo/:iord/cambio-merma/autorizar` es el cierre final exclusivo para `admin`, `ANALISTA_INV` e `INVJEF`, creando la nueva ORD y anulando la original.
- Ordenes de trabajo / Cambio material y Merma (2026-04-22): la afectación de inventario/contable del cierre final se alinea a `DAT_CMOV`/`DAT_CAT_CTAS`; MB51 usa clases `204/205` (cambio) y `456/455/457` (merma), `CTOT = CTDA * DAT_ART.CTOP`, y `DAT_CTRL_CTAS` usa `CTA=101001001` con movimientos `801/802` y `NDOC` consecutivo derivado de `DAT_CMOV`. Para cambio/merma, MB51 concentra todos los renglones bajo `DOCP = IDFOL` original.
- Ordenes de trabajo / Panel ORDs (2026-04-21): los roles `ANALISTA_INV` e `INVJEF` atienden revisión de cambio/merma (`selCtrlOrd=14`) y la visibilidad operativa se controla por matriz `DAT_JAO_ORD_FLUJO_VIS`.
- Ordenes de trabajo / Garantía (2026-04-29): `garantia` cambia transición a `11 -> 9.3`; el panel `entregadas` queda solo para `admin`/`JEF_TALLER` con acción visible `VER_DETALLE`; se agrega `POST /ordenes-trabajo/:iord/aplicar-merma-cambio` para capturar `TIPOM(1|2)` + `MOTR` y enrutar `9.3 -> 9.1|9.2` reutilizando el flujo de cambio/merma existente.
- Ordenes de trabajo / Recepción laboratorio externo (2026-05-01): `POST /ordenes-trabajo/recibir/validar|lote` habilita recepción para `ANALISTA_ORD/ANALISTA` solo cuando la ORD pertenece a laboratorio externo; al recibir, la transición queda `5 -> 10` para externo y `5 -> 7` para laboratorio interno (sin asignación/trabajo terminado en externo).
- Ordenes de trabajo / Envío y recepción laboratorio externo (2026-05-03): `POST /ordenes-trabajo/enviar/lote` ahora enruta ORDs con `DAT_LAB.UBILAB='EXTERNO'` a `ESTSEGU=9` (pendiente recibir en analista), manteniendo `3 -> 5` para laboratorio interno; `POST /ordenes-trabajo/recibir/validar|lote` para `ANALISTA_ORD/ANALISTA` valida flujo `9` en externo y aplica `9 -> 10` (interno mantiene `5 -> 7`).
- Ordenes de trabajo / Matriz persistente de visibilidad (2026-05-03): la visibilidad de flujos por rol/panel se toma desde `dbo.DAT_JAO_ORD_FLUJO_VIS` (`MODULO='DAT_JAO_ORD'`), con soporte de excepción `SOLO_EXTERNO=1` para mostrar flujo `9` solo cuando laboratorio (`DAT_LAB.UBILAB`) es externo.
- Ordenes de trabajo / Matriz persistente de visibilidad (2026-05-04): cuando un usuario opera con rol equivalente (ej. `ANALISTA` -> alias `ANALISTA_ORD`), la API combina reglas por flujo entre rol principal+alias con prioridad al rol exacto; esto evita perder visibilidad de `ESTSEGU=9` externo cuando existe configuración parcial y `SOLO_EXTERNO=1`.
- Datos Maestros / Visualización por ROLL en ORD (2026-05-03): CRUD `GET/POST/PATCH/DELETE /ord-flujo-vis` + `GET /ord-flujo-vis/catalogos` (fuentes `ROL`, `DAT_EST_ORD`) para administrar `dbo.DAT_JAO_ORD_FLUJO_VIS`; `ORDEN` se calcula automático en backend con base en `ESTA`.
- Seguridad/maestros (2026-05-03): tabla `ROL` incorpora `IDDEPTO` (FK a `DEPARTAMENTO.IDDEPTO`) y `DAT_JAO_ORD_FLUJO_VIS.ROLE_CODE` se relaciona por FK con `ROL.CODIGO`.
- Datos Maestros / Módulos Front unificado (2026-05-04): se mantiene un único CRUD funcional sobre `MOD_FRONT` vía `/datmodulos`; frontend mueve acceso operativo a `/#/masterdata/access/mod-front` y no requiere cambios de contrato API ni SP adicional.
- Datos Maestros / Enrolamiento Front por usuario (2026-05-04): se agrega `USR_GRUPMOD_FRONT` y endpoints `/access/users/:id/enrolamientos-front`; política de menú Home: primero asignaciones activas por usuario (`USR_GRUPMOD_FRONT`), si no existen se usa rol (`ROL_GRUPMOD_FRONT`).
- Datos Maestros / Enrolamiento Front por usuario (2026-05-04): `GET /access/users` devuelve `SUC/SUC_DESC` y `IDDEPTO/DEPTO_NOMBRE`, con filtros opcionales `suc` e `idDepto` para selector de usuarios en frontend.
- Datos Maestros / Acceso por sucursal (2026-05-04): `GET /usr-mod-suc` agrega filtros opcionales `sucUsuario` (contra `USUARIO.SUC`) y `depto` para soportar filtros dropdown del CRUD/popup en frontend.
- Datos Maestros / Acceso por sucursal (2026-05-06): el filtro `depto` en `GET /usr-mod-suc` aplica coincidencia por `DEPARTAMENTO de USUARIO OR DEPTO de MOD_FRONT` (ya no intersección estricta).
- Datos Maestros / Colaboradores compartidos por sucursal (2026-06-18): se agrega CRUD `GET/POST/PATCH/DELETE /suc-colab-acceso` sobre `DAT_SUC_COLAB_ACCESO` para parametrizar sucursal destino/origen y habilitar, sin hardcode, el catálogo de colaboradores compartidos usado por ORDs.
- Datos Maestros / Usuarios y Empresas (2026-06-25): se agrega CRUD `GET/POST/PATCH/DELETE /empresas` sobre `dbo.EMPRESA`; `USUARIO.MAIL` se compone como `USERNAME + EMPRESA.correo`; `GET /users/sugerencias/caja-username` sugiere el siguiente usuario de cajas con base en `PV_OPV.IDOPV` rango `5000-5999`, y el alta/update de usuarios CAJAS sincroniza el registro de control en `PV_OPV`.
- Datos Maestros / Entidades fiscales (2026-10-21): `dbo.ENTIDAD_FISCAL` conserva RFC/tipo de persona/datos SAT separados de `dbo.EMPRESA`; `dbo.ENTIDAD_FISCAL_SUCURSAL` conserva vínculos con vigencias; endpoints `/entidades-fiscales` exclusivos de ADMIN ROL 1. Candidatos de `DAT_SUC.RFC` inician `PENDIENTE`; no inferir emisor Quadrum de sucursal ni reemplazar Facturify. Scripts/objetos y estado de promoción: `docs/CONTROL_CAMBIOS_DESARROLLO_PRODUCCION.md`.
- Ordenes de trabajo / Panel ORDs (2026-05-06): `listarColaboradoresAsignar` permite a `ANALISTA_INV` e `INVJEF` consultar catálogo de asignados; se agrega script `sql/2026-05-06_ord_flujo_vis_analista_inv_invjef_expand.sql` para ampliar visibilidad operativa configurada en `DAT_JAO_ORD_FLUJO_VIS`.
- Ordenes de trabajo / Panel ORDs (2026-05-06): se corrige `dbo.sp_ordenes_trabajo_panel` con script `sql/2026-05-06_ordenes_trabajo_panel_analista_inv_selctrl14_fix.sql` para reponer visibilidad de `ANALISTA_INV/INVJEF` y aplicar criterio `selCtrlOrd=14` en la cola de revisión de cambio/merma.
- Ordenes de trabajo / Panel ORDs acceso multi-sucursal analista (2026-05-22): `sp_ordenes_trabajo_panel` omite el recorte por `@HOME_SUC` cuando la consulta trae `@SUC` explícita y permitida en `USR_MOD_SUC`; evita ocultar ORDs recientes de sucursales como `DF14` para usuarios `ANALISTA_ORD` con acceso multi-sucursal (script `sql/2026-05-22_ordenes_trabajo_panel_home_suc_scope_fix_df14.sql`).
- Ordenes de trabajo / Validación y edición multi-sucursal por IORD (2026-05-29): las validaciones/edición por código (`saveDetail`, `*/validar`, `scan`) ya no recortan por `HOME_SUC` cuando la ORD pertenece a otra sucursal autorizada en `USR_MOD_SUC` (caso `UDF04ANALISTATALLER` con `DF04` y `DF14`); se agrega soporte opcional de `suc` en payload para enviar contexto explícito desde frontend.
- Ordenes de trabajo / Cambio-merma integridad artículo-descripción (2026-05-29): en autorización final de cambio/merma, la nueva ORD debe conservar el artículo solicitado desde UI con `DESCART` sincronizada desde `DAT_ART.DES`; no debe heredar `MOTR` en la ORD nueva. Se agrega script `sql/2026-05-29_ordenes_trabajo_cambio_merma_descart_motr_fix.sql` y rollback puntual para corregir `DF01132910085` (`DESCART` alineada a `ART`).
- Ordenes de trabajo / Cambio material y Merma (2026-06-17): el cálculo original se ancla a `PVTAT` base del ticket log como importe ya totalizado; backend y SPs quitan fallback a `PVTA` y no vuelven a multiplicar por `CTD` en `Subtotal/IVA/Total` de la ORD original.
- Ordenes de trabajo / Cambio material y Merma (2026-06-17): `CTD_C_M` depende de `CTD` original (`1` -> `1|0.5`, `0.5` -> `0.5`) y la diferencia económica se calcula con el total original prorrateado por la fracción afectada.
- Ordenes de trabajo / Cambio material y Merma (2026-07-09): el registro de diferencia contable evita colisión de `DAT_CTR_DOC.DOC` con lock global y loop de existencia en `sp_ordenes_trabajo_registrar_ctrl_ctas_diff`; script `sql/2026-07-09_ordenes_trabajo_ctrl_ctas_ndoc_global_fix.sql`.
- Ordenes de trabajo / Validación por código multi-sucursal (2026-05-30): en validaciones `*/validar` y chequeo por código (`IORD/IDFOL`), si el código trae prefijo de sucursal (ej. `DF04...`) y el usuario la tiene autorizada en `USR_MOD_SUC`, la API prioriza esa sucursal para lookup y evita rechazos falsos por `suc` de contexto distinta.
- Ordenes de trabajo / ORDs derivadas cambio-merma (2026-05-22): las ORDs nuevas derivadas ya no deben comportarse como incidencia al `Recibir en tienda`; en `sp_ordenes_trabajo_cambio_material` y `sp_ordenes_trabajo_merma` se fuerza clonación con `TIPOM=0`, y `sp_ordenes_trabajo_regresar_tienda_lote` prioriza `ESTSEGU=10` para ORDs con relación `REEORD` (script `sql/2026-05-22_ordenes_trabajo_derivadas_flujo_9_fix.sql`).
- Datos Maestros / Compatibilidad puestos con ROL (2026-05-05): `/puestos` deja de depender de la tabla `PUESTO` y usa `ROL` como fuente compatible (`IDROL -> IDPUESTO`) para operación legacy en bases donde `PUESTO` ya no existe; `/users` mantiene contrato actual sin `IDPUESTO`.
- AppModule / registro de módulos PV (2026-05-05): se restituye el registro en `imports` para `PvDevoluciones`, `PagosServicios`, `Retiros`, `FormasPagoCambios`, `CajonEstado`, `CajaGeneral`, `Facturacion` y `CtrlCtas` para evitar `404` por módulos no montados.
- Datos Maestros / Configuración maestra (2026-05-05): se habilita `GET/PUT /masterdata/configuracion-maestra` para alinear contrato con frontend en el submódulo de datos maestros.
- Merma / Claims admin legacy (2026-05-27): `MermasService.resolveUserContext` reconoce `roleId` desde claims legacy (`idRol/IDROL/rolId/role`) además de `roleId`, para mantener permisos admin correctos en `DAT_JAA_MERM` con tokens heterogéneos.
- Seguridad / Excel uploads confiables (2026-05-04): `alta-masiva`, `datart` y `conteos` validan fuente de archivo antes de parsear (`extensión`, `MIME`, `firma binaria`, tamaño máximo y límites de hojas/renglones/columnas vía `src/common/security/trusted-excel-upload.ts`); parseo tabular crítico migra a `header:1` para evitar mapear encabezados no confiables a objetos JS.
- Cotizaciones / Cierre (2026-04-09): `sp_pv_cotizacion_cerrar` sincroniza `PV_CTR_ORDS.RQFAC` al mover ORDs a `ESTATUS=2`; script `sql/2026-04-09_pv_cotizacion_cerrar_sync_rqfac_ords.sql` corrige transmitidos históricos.
- Cotizaciones / Cierre mixto (2026-05-14): cierre de cotización valida que `CREDITO`/`DEUDOR` no se mezclen con otras formas y aplica validación secuencial de pendiente por forma (solo `EFECTIVO` puede exceder para cambio); scripts: `sql/sp_pv_cotizacion_cerrar_create.sql` y `sql/2026-04-09_pv_cotizacion_cerrar_sync_rqfac_ords.sql`.
- Cotizaciones / Rehidratacion de pago pagado (2026-06-18): `GET /pv/cotizaciones/:idfol/cierre/print-preview` se reutiliza para reabrir folios `PAGADO/MB51PROCES` en la UI y devolver formas persistidas con totales/cambio correctos.
- Punto de venta / Devoluciones regla simplificada (2026-05-22): en `pv-devoluciones`, la devolución parcial solo se permite cuando el ticket origen tiene una sola forma y es `EFECTIVO`; si origen tiene forma mixta o no-efectivo, debe devolverse el total respetando cada forma de pago origen; script soporte: `sql/2026-05-14_pv_devoluciones_formas_mixtas_prorrata_indexes.sql`.
- Punto de venta / Devoluciones forma original (2026-07-06): `pv-devoluciones` reconoce `TARJETA CREDITO` como forma origen válida y ya no cae a `EFECTIVO` cuando no puede resolver formas disponibles del ticket origen; en ese caso rechaza el cierre para conservar la regla de devolución por forma original.
- Colaboradores / Alta (2026-04-29): `POST /colaboradores` adopta contrato con `horario_id` (sin `turno_id`) y ejecuta `upsert` por `id_empleado`; responde `201` en creación y `200` en actualización, con mensaje claro en fallos SQL Server.
- Punto de venta / Gestión de promociones (2026-05-09): se incorpora módulo backend `promociones` en `AppModule` con endpoints CRUD de cabecera (`PROMO_CAB`), criterios (`PROMO_REGLA_CRITERIO`), beneficios (`PROMO_REGLA_BENEFICIO`) y ejecución por folio (`/promociones/evaluar/:idfol`, `/promociones/aplicar/:idfol`, `/promociones/aplicadas/:idfol`). La administración queda restringida a `admin` y rol `JEFOPE`; operación requiere script `sql/2026-05-09_promociones_descuentos_base.sql`.
- Inventarios / Merma (2026-05-15): nuevo módulo backend `mermas` registrado en `AppModule` con endpoints REST de gestión, detalle, procesos, consulta, auditoría y reportes (`/mermas/*`), validaciones server-side por rol/sucursal, y soporte SQL por `sql/2026-05-15_merma_modulo_base.sql` (catálogos `CLAS_MERMA/MOT_MERMA/ESTATUS_MERMA`, evidencia, alter de `DOC_CTRL_MERMA` y `DET_ART_MERMA`, índices y SPs `sp_merma_crear|agregar_articulo|solicitar_autorizacion|revisar|contabilizar|anular|auditar`).
- Inventarios / Merma (2026-05-18): la regla de duplicidad en detalle permite registrar el mismo `ART` en un `DOCMER` cuando cambia el `MOT_M`; la restricción aplica solo al duplicado exacto (`ART` + `MOT_M`) en renglones activos.
- Inventarios / Merma (2026-05-20): `AREAM` en `DET_ART_MERMA` se usa como área responsable editable por renglón; `EVI_M` en `DET_ART_MERMA` almacena evidencia de imagen (data URL) adjuntada desde PC/móvil para consumo en detalle/consulta.
- Inventarios / Merma (2026-05-20): `AREAM` migra a texto corto (`NVARCHAR(120)`) y se captura libremente; backend deja de tratarlo como entero/catálogo.
- Inventarios / Merma (2026-05-26): contabilización actualiza `DAT_MB51.ALMACEN` a `'001'` para renglones de merma (`sp_merma_contabilizar`), homologando salida de inventario con almacén base.
- Inventarios / Merma (2026-05-26): gestión y acceso por `DOCMER` validan sucursales por `USR_MOD_SUC` (módulos de merma); sin asignaciones explícitas, se conserva compatibilidad usando `SUC` del token.

- Inventarios / Merma (2026-06-12): `src/main.ts` configura body parser JSON/urlencoded a `1mb` para permitir evidencia `EVI_M` validada (hasta 700000 caracteres) sin disparar `request entity too large`.

- Inventarios / Transferencias entre sucursales (2026-06-09): se agrega `TransferenciasModule` con ruta `/transferencias`, tablas oficiales `TRAN_CTR_DOCPRE`/`TRAN_DET_ART`, catalogos `MOV_TRAN`/`PRIO_TRAN`/`ESTATUS_TRAN` y SPs `sp_trans_*`; la contabilizacion usa `DAT_CMOV` 121/122/123/124 y `DAT_ART`.
- Inventarios / Traspasos entre almacenes: `TraspasosAlmacenesModule` usa `/traspasos-almacenes`, Front `DAT_JAA_TRAS` y CRUD por grupo Front en `traspasos-almacenes`, `datart` y `jrq`; el máximo R/C/U/D del Front se propaga a cada Backend. Lecturas compartidas de artículos/JRQ exigen R. `USR_MOD_SUC` exacto controla sucursales; sin filas activas se permite solo `USUARIO.SUC` válida distinta de `000`; alcance total requiere grupo Front `0` explícito. Encabezados requieren origen y destino dentro del alcance. Mantener transiciones, restricciones de Taller y contabilización/stock actuales. En DEV Backend ID2041 y seis grants R/C/U/D activos para grupos 3/13009; UMS=0, sin cambios a membresías. UAT física pendiente; producción sin cambios.
- Inventarios / Signo de salidas MB51 (2026-07-23): `sp_trans_transito` registra el movimiento `121`, `sp_trans_contabilizar` registra el sobrante/descuento origen `124` y `sp_merma_contabilizar` registra la merma con `CTDA/CTOT` negativos; las entradas `123` y reintegraciones `122` permanecen positivas. El script `2026-07-23_mb51_movimientos_historicos_signo_fix.sql` corrige solo los movimientos históricos oficiales con signo positivo, sin modificar `DAT_ART.STOCK`.
- Inventarios / Reportes traspaso entre sucursales (2026-06-17): `TransferenciasModule` expone `/transferencias/reportes` y `/transferencias/reportes/:doc` para `DAT_REP_TRAN`, solo jefe de inventarios/admin, con indicador `hasIncidencia`.
- Inventarios / Planeacion y sugeridos de compra (2026-07-10): se agrega `SugeridosModule` con ruta `/sugeridos`; usa `DAT_JAA_SUG` para alcance por `USR_MOD_SUC`, calcula con `sp_sugeridos_calcular` aceptando filtros de linea/categoria/marca/tipo de producto, devuelve columnas alineadas al Excel de compra y crea O.C. con `sp_sugeridos_crear_oc` reutilizando `REC_CAB_PED/REC_DET_PED`.
- Inventarios / Planeacion y sugeridos de compra (2026-07-11): mantener la version optimizada de `sp_sugeridos_calcular`; primero filtra `DAT_ART`, luego agrega `DAT_MB51` solo por articulos candidatos y usa `IX_DAT_MB51_SUC_FCND_CLSM_ART` para ventas.
- Inventarios / Recepción de mercancías (2026-08-17): generar `DOCREC` contra `REC_CTRL_DOC_REC`, `DAT_CTR_DOC` y `DAT_MB51`, y usar `IDREC=REC-{DOCREC}-{fila}` como identificador idempotente del movimiento 101.
- Inventarios / Planeacion y sugeridos de compra (2026-07-13): el calculo debe responder paginado con `@PAGE/@LIMIT` y `TOTAL_COUNT`; el front debe pedir 100 registros por pagina para no bloquear la pantalla.
- Inventarios / Ordenes de compra (2026-07-16): `SugeridosService` debe permitir alcance de sucursal para `DAT_JAA_SUG` y `DAT_ORD_COMP`, porque `/sugeridos` alimenta calculo y listado de O.C.
- Punto de venta / Gestión de promociones (2026-05-26): para `GET/PUT /promociones/:idProm/configuracion`, la resolución de sucursales autorizadas acepta JWT legacy (`idusuario/userid` y/o sin `sub/idUsuario`) resolviendo `IDUSUARIO` por `username`; además reconoce admin por `roleId/IDROL/idRol` con default `0,1` (evita `403 Usuario inválido para resolver sucursales` en sesiones antiguas).
- Punto de venta / Gestión de promociones (2026-05-26): `GET /promociones/catalogos/clientes` usa `FACT_CLIENT_SHP` con criterio `SUC=@suc AND ESTATUS=0`, toma `IDC` como `CLIENTE`, ya no limita a `TOP 200`, y deduplica por `CLIENTE` (fila `RN=1`) para devolver listado completo por sucursal al selector único del frontend.
- Punto de venta / Cotizaciones precio manual vs promoción (2026-05-23): `PATCH /pvticketlog/:id/precio` deja de recalcular promociones sobre la línea para preservar `PVTA` manual; el proceso limpia trazas/marcadores de promo del renglón. Script recomendado de rendimiento para evaluación por línea: `sql/2026-05-23_pv_promociones_linea_indexes.sql`.
- Punto de venta / Cotizaciones ORD vs precio manual (2026-05-23): `PATCH /pvticketlog/:id` solo reaplica promoción cuando cambian campos de cálculo (`IDFOL/ART/UPC/CTD`); al asignar/quitar `ORD` no recalcula promo ni regresa `PVTA` a catálogo.

## Facturación CFDI con Quadrum

Segundo camino de timbrado, **separado del de Facturify**. Los dos conviven y ninguno sustituye al otro todavía.

### Regla que no se rompe
- **No tocar `src/modules/facturacion/`** salvo que el cambio sea explícitamente para Facturify. Todo lo de Quadrum vive en `src/modules/cfdi/`.
- `FAC_SVR_SHAP.CFDI_PAC` decide a quién se consulta o cancela: `QUADRUM` para los nuestros, nulo para los de Facturify. Antes de operar un folio ajeno, revisar esa columna.
- Un folio con CFDI vigente no se vuelve a timbrar. Solo se permite si el anterior quedó cancelado, y entonces el control de folios da una reemisión nueva.

### Dónde está cada cosa
- `cfdi.controller.ts`: rutas `/cfdi/*`. `JwtAuthGuard` a nivel de controlador; solo el alta de CSD exige admin.
- `timbrado.service.ts`: sella y timbra. `emision.service.ts`: folios reales (reserva, timbra, marca).
- `cancelacion.service.ts`, `nota-credito.service.ts`, `complemento-pago.service.ts`: los tres flujos que cuelgan de una factura.
- `csd.service.ts` / `csd.repositorio.ts` / `cripto.ts`: custodia de certificados y cuentas del PAC.
- `correo/`: envío de XML/PDF posterior a timbrado Quadrum con Gmail API, OAuth en backend, outbox y worker. Configuración/historial usa CRUD Front `FACTURA_QUADRUM` + Backend `cfdi_correo`: R para consulta, R+U para guardar, OAuth, prueba y reintento. El rol 8002 no concede acceso por sí solo. El callback OAuth valida state; guardar client secret y `CFDI_EMAIL_TOKEN_ENCRYPTION_KEY` solo en secretos del servidor.
- DDL `sql/2026-10-10_cfdi_correo.sql` aplicado transaccionalmente en `IOELOCAL` producción el 2026-10-10 después de backup verificado; postflight confirmó tablas/índices y `AUTOMATICO=0`. En otro entorno, confirmar base, hacer preflight y respaldo y obtener autorización antes de DDL. Plan/seguimiento en `docs/modules/cfdi/FACTURA_QUADRUM_CORREO_*.md`.
- `cadena-original.ts`, `cfdi-sellador.ts`, `comprobante.ts`, `recibo-pago.ts`: el motor. `cfdi-lector.ts` lee un CFDI timbrado; `representacion-impresa.service.ts` lo imprime.
- `quadrum.client.ts` y `quadrum-cancelacion.client.ts`: los dos servicios SOAP, con namespace y contrato distintos.

### Al tocar el motor
- La cadena original es `||v1|v2|…|vn||`, separador **antes** de cada valor. Está cubierta por pruebas contra el XSLT del SAT: si una falla, la cadena está mal, no la prueba.
- `NoCertificado` y `Certificado` se ponen **antes** de generar la cadena; `Sello` nunca forma parte de ella.
- El XML se envía en UTF-8 **sin BOM**.
- `InformacionGlobal` solo en ingresos. En egresos a público en general el PAC responde `CFDI40130`.
- El REP (`tipo P`) no se arma con `construirComprobante`: tiene su propio constructor porque va en ceros con moneda `XXX` y el importe vive en el complemento.

### Al tocar credenciales
- El CSD y la cuenta de Quadrum son de la misma razón social y viajan juntos (`CredencialesSellado.cuentaPac`). Sellar con un certificado y timbrar con la cuenta de otro RFC es un error que el PAC rechaza.
- Las contraseñas se cifran con `CSD_CIFRADO_LLAVE`. **Nunca** escribirlas en logs, respuestas HTTP ni archivos de evidencia.
- Sin cuenta propia, el RFC cae a `QUADRUM_USUARIO`/`QUADRUM_CONTRASENA` del `.env`. Ese respaldo se conserva para el certificado de pruebas.

### Resultado incierto
Si el PAC no contesta, el timbre **pudo haberse consumido**. En ese caso el folio NO se libera: liberarlo permitiría reusar la serie y terminar con dos CFDI del mismo ticket. Hay que consultar por UUID antes de reintentar. La bandera es `PacError.resultadoIncierto`.

### Antes de gastar un timbre
Todos los flujos tienen simulación (`probar`): arma y sella sin llamar al PAC ni escribir en la base. Úsala para validar datos del folio antes de timbrar, y pide confirmación al usuario antes de cualquier operación que gaste timbre o cancele.

### Evidencia
Cada timbrado y cada cancelación dejan carpeta en `CFDI_EVIDENCIA_DIR` con el XML enviado, la cadena, el acuse y el timbrado. Esas carpetas están en `.gitignore` y no deben commitearse. El `.cer` y la llave nunca se escriben ahí.

### Pruebas
`npx jest src/modules/cfdi` cubre cadena original, sellado, comprobantes, REP, cancelación y mapeo de ventas. Correrlas antes de entregar cualquier cambio del módulo.

### Compilación en watch
El proyecto vive dentro de OneDrive, donde los avisos de cambio de archivo no son confiables y el compilador incremental llega a servir código viejo. `tsconfig.json` usa `watchOptions` con sondeo. Si un cambio "no se aplica" aunque esté en el código, borrar `dist` y `*.tsbuildinfo` y volver a levantar.


## Documentación por módulos
- Base de módulos: `docs/modules/base_modulos/AGENTS.md` (README: `docs/modules/base_modulos/README.md`)
- Core y seguridad: `docs/modules/core_seguridad/AGENTS.md` (README: `docs/modules/core_seguridad/README.md`)
- Punto de venta: `docs/modules/punto_venta/AGENTS.md` (README: `docs/modules/punto_venta/README.md`)
- Ordenes de trabajo: `docs/modules/ordenes_trabajo/AGENTS.md` (README: `docs/modules/ordenes_trabajo/README.md`)
- Inventarios: `docs/modules/inventarios/AGENTS.md` (README: `docs/modules/inventarios/README.md`)

## Conexiones y consultas (resumen)
- DB MSSQL, `autoLoadEntities=true`, `synchronize=false`, `logging=false`, `trustServerCertificate=true`, `encrypt=false`.
- Variables: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME`, `DB_SCHEMA`.
- Acceso a datos: repos/QueryBuilder para CRUD/catalogos; SQL directo (`dataSource.query`) para reportes/legacy; transacciones con `QueryRunner` en procesos críticos; SPs para flujos de negocio.

## Reglas estrictas
- Regla principal de nuevos módulos: todo módulo nuevo debe implementar compatibilidad legacy de acceso con `admin` en acceso total; resto de usuarios con acceso únicamente por sucursal autorizada, usando `USUARIO.SUC` y/o tabla `USR_MOD_SUC` según corresponda. Todas las rutas y endpoints del módulo deben diseñarse y crearse bajo esta regla.
- No modificar lógica de negocio sin confirmación.
- No cambiar versiones de dependencias ni agregar nuevas sin permiso.
- No eliminar endpoints, entidades ni DTOs sin confirmación explícita.
- No editar `dist/` ni `node_modules/`; no exponer secretos.
- Evitar comandos destructivos.

## Pruebas
- Ejecutar `npm test` antes de entregar.
- Cuando el cambio involucre al frontend `ioe_app`, coordinar y correr también `flutter analyze` y `flutter test`.
- Arranque dev recomendado en Windows: `npm run start:dev:safe` para liberar `3000/8081` cuando otra instancia previa de `ioe-api` quedó activa y evitar `EADDRINUSE`.

## Refactors
- Incrementales y de bajo riesgo.
- No romper contratos HTTP ni modelos de BD.
- Mantener rutas, nombres de propiedades y DTOs existentes; actualizar tests/Swagger si aplica.

## Cambios estructurales
- Mover carpetas o renombrar módulos requiere aprobación previa.
- Seguir patrón controller -> service -> entity/dto.
- Registrar nuevos módulos en `src/app.module.ts`.

## Cambios de dependencias
- Requieren aprobación y justificación técnica.

## Logica critica
- Autenticación, roles, auditoría y configuración de BD.

## Documentacion viva obligatoria
- Cada cambio funcional debe actualizar README/AGENTS principal y los README/AGENTS del módulo afectado (app y API) en el mismo trabajo.
- Punto de venta / Cambio forma de pago REQF (2026-06-18): `PUT /formas-pago/cambios/:idf` debe disparar `sp_fact_sync_folio_vf` cuando el folio tiene `REQF=1` y `AUT=VF` para mantener `FAC_SVR_SHAP/FACT_TICKET_SHP` sincronizadas; la respuesta expone `facturacionSync`.
- Punto de venta / Cambio forma de pago (2026-06-26): el panel admin agrega filtros en cascada `Sucursal` -> `OPV`; backend acepta `suc/opv` en `GET /formas-pago/cambios/today` para admin y permite operar filas de otro OPV solo con contexto admin + `SUPERPV`.
- Punto de venta / Caja General - Entrega OPV (2026-06-18): `sp_cg_sync_entrega_opv_abierta`, `sp_cg_cerrar_entrega_opv` y `sp_cg_reactivar_entrega_opv` se serializan por sucursal/fecha/OPV con `sp_getapplock` y limpian `DAT_FORM_ENTR_OPV_SVR` por `IDE` + contexto antes de reinsertar, para evitar duplicados sobre `PK_DATFORMENTROPVSVR`.
- Ordenes de trabajo / Cambio material y Merma (2026-07-24): cada ORD derivada debe persistir snapshot propio `PVTA_UNITARIO/PVTAT_BASE`; diferencia sellada usa fracción `CTD_C_M`, catálogo actual para nueva ORD e IVA según `DAT_SUC`/folio. Misma ART está permitida.


## Quadrum producción (2026-10-12)

Operación productiva exige `QUADRUM_PRODUCCION_HABILITADA`, RFC y flujos explícitos en `QUADRUM_RFC_HABILITADOS`/`QUADRUM_FLUJOS_HABILITADOS`. CSD/cuenta individual obligatorios; rutas sintéticas bloqueadas en producción. Emisión incierta o persistencia pendiente requiere reconciliación, no reenvío. Plan/seguimiento: `docs/modules/cfdi/QUADRUM_PRODUCCION_{PLAN,SEGUIMIENTO}.md`. No gastar timbres reales sin autorización del documento.

## Edición de cuenta Quadrum por RFC (2026-10-12)

Pantalla CSD incorpora acción Editar Quadrum sobre certificado activo. API `PATCH /cfdi/csd/:rfc/quadrum` exige JWT y AdminOnlyGuard, modifica sólo usuario/contraseña PAC, cifra contraseña y limpia caché del RFC. Contraseña omitida se conserva sólo con mismo usuario; cambiar usuario exige contraseña nueva. No recargar CER/KEY ni activar un RFC al editar cuenta. No registrar secretos en auditoría/respuestas. Desplegado en API 900b625 / App 9a72b96; UAT administrativa de guardado pendiente para cuenta verificada.


## Activación JIFJ y UAT vigente (2026-10-13)

Actualización 2026-10-13: titular autorizó habilitar JIFJ4704238T5 para FACTURA; cuenta admitida y DF05-20261013-VF-0008 timbrado. Tres RFC comerciales habilitados sólo para FACTURA, con un caso timbrado por emisor; NC/REP/cancelación y RFC de pruebas bloqueados. No reenviar documentos con UUID por errores de PDF/correo. Pendientes de representación, entrega, consulta SAT y aceptación funcional; seguir QUADRUM_PRODUCCION_SEGUIMIENTO.md y actas del módulo. Rechazos históricos no describen estado vigente de JIFJ.


## Alcance vigente Quadrum y seguimiento independiente (2026-10-13)

Por decisión del titular, VF0004/CFDI40147 es incidencia de datos del cliente y queda fuera del resultado/bloqueadores de integración. FACTURA acredita tres documentos productivos, uno por RFC. NC/REP/cancelación se revisarán durante operación; restricción actual es de API (lista FACTURA), no ausencia de UI. Endpoints/contrato base contrastados con WSDL; obtiene_status_sat requiere corregir usario/password a usuario/contrasena. Correo, PDF y consulta SAT tienen plan/seguimiento independientes en docs/modules/cfdi/QUADRUM_POST_TIMBRADO_CORRECCION_{PLAN,SEGUIMIENTO}.md. Diagnosticar consumidor de correo desarrollo vs producción y reason Google antes de atribuir 403 a IP. No reenviar al PAC un documento con UUID por problemas auxiliares. Revisión actual documental, sin habilitar flujos ni cambiar entorno/SQL/secretos.


## Consulta SAT Quadrum por ambiente (2026-10-13)

WSDLs difieren: obtiene_status_sat exige usuario/contrasena en ws y usario/password en devws. Corrección local selecciona campos por endpoint validado. Pruebas de contrato y build PASS; despliegue/SAT real pendientes. No unificar nombres de desarrollo con producción ni declarar Vigente sólo por build. No cambiaron otros métodos SOAP.


## Identidad fiscal sin restricción por sucursal — 2026-10-14

El titular autoriza excepción específica de FACTURA_QUADRUM: sucursal no limita operación ni determina la identidad del emisor. Guard de documentos conserva autenticación, existencia y RFC emisor válido, pero deja de consultar USR_MOD_SUC o comparar SUC del usuario. Simulación/emisión exigen RfcEmisor en cabecera, sin inferirlo de DAT_SUC ni comparar con RFC actual de sucursal. CSD y cuenta propios, habilitación RFC/flujo, restricciones de pruebas y protección contra duplicidad/incertidumbre continúan. Permisos administrativos de CSD/correo y reglas de otros módulos sin cambios. Los criterios anteriores de bloqueo fiscal por sucursal quedan supersedidos sólo para este módulo. Acta de diagnóstico/intento: docs/modules/cfdi/QUADRUM_DF06_VF0007_20261014.md.


## Despliegue conjunto con todos los cambios (2026-10-14)

Instrucción del titular: cada pase productivo debe incluir backend y frontend juntos, con commits de todos los cambios de fuente/documentación pendientes en ambos repositorios. Integrar historias locales/remotas/servidor sin descartar modificaciones; preservar secretos/entornos y respaldos fuera de Git. Validar y registrar ambas versiones en imagen/postflight. No hacer un pase sólo de API como sustituto del despliegue conjunto.


## Cancelación Quadrum sin listas de emisión (2026-10-29)

Corrección local autorizada: CancelacionService usa assertCancelacionQuadrum, que valida endpoint oficial y RFC sin depender de QUADRUM_PRODUCCION_HABILITADA, QUADRUM_RFC_HABILITADOS o QUADRUM_FLUJOS_HABILITADOS. La función compartida delega CANCELACION y conserva reglas para FACTURA/NC/REP. Siguen documento Quadrum verificable, cuenta/CSD individuales, JWT, motivo/confirmación y control fiscal/concurrencia. No añadir listas alternativas para emisores futuros. Documentación oficial/WSDL revisados; pruebas de contrato y cuentas simulan red/SQL. Notas de soporte retiradas por titular. Fuente local corregida no acredita despliegue ni cancelación real; seguir QCAN-02/QCAN-04 del expediente QUADRUM_CANCELACION_SEGUIMIENTO_20261029.md.

## Arquitectura de fechas compartida (2026-11-04)

Usar src/common/time y [CONTRATO_FECHAS_CDMX.md](docs/CONTRATO_FECHAS_CDMX.md). Hora comercial SQL sin zona se serializa sin Z; instantes/auditoría conservan UTC. No cambiar globalmente useUTC=false ni crear offsets/parsers locales. Registrar contratos de nuevas rutas en BusinessTimeInterceptor. IOELOCAL exige guardia de reloj CDMX durante OnModuleInit y escrituras HTTP; desplegar con DDL/TZ y App en mantenimiento coordinado. Código local no acredita activación productiva.

## Contrato CDMX activo (2026-11-05)

Prevención desplegada junto con DDL/TZ en IOELOCAL; acta canónica ioe-api/docs/ACTIVACION_CDMX_20261105.md. No volver a aplicar manifiesto BEFORE ni reparación FCNC: estado es AFTER. Funciones experimentales de créditos/entidades fiscales requieren su activación propia; DevelopmentBusinessGuard y Env.developmentBusinessEnabled mantienen aislamiento productivo.


## Tiempo de espera de sesión — preproducción (2026-12-08)

Tiempo de espera de sesión integrado en fuente local de preproducción: política Global, control de inactividad y sesiones vinculadas a JWT. Requiere esquema SQL correspondiente; paquete SQL incluido está restringido a IOEDESARROLLO. Validación integrada y migración del destino pendientes; no desplegar sin revisión y autorización correspondientes.


## Ventas: acceso y validación local (2026-12-11)

Ventas: todas las rutas requieren JWT y acceso efectivo MOD_VENTAS mediante MeService; AdminOnlyGuard conserva excepciones administrativas. Menú general conserva reglas previas. Alcance no admin, incluidos jefe de ventas y usuario 5001, usa USR_MOD_SUC y, sin asignaciones, USUARIO.SUC; Córdoba requiere DF04, DF14 y DF24 autorizadas. Guardado de proyección exige permisos backend de creación y actualización y sucursal autorizada; no admin no puede guardar configuración global sin sucursal. Pruebas locales con mocks y asignaciones DEV verificadas; UAT y migración pendientes.


## Ventas: permisos de operación (2026-12-11)

Ventas: lectura y exportación requieren módulo Front efectivo y alcance por sucursal. Guardado de proyección inserta o actualiza y exige `canCreate && canUpdate` efectivos para el par Front/Backend `MOD_VENTAS`; los flags se agregan desde grupos activos. `USR_MOD_SUC` controla sucursal por separado. El dato de roles 15011/4002 corresponde a snapshot DEV anterior, no revalidado al 2026-12-13. Tests focales 20/20 y build local pasan; DB actual, HTTP/JWT y UAT pendientes.

## Auth y Usuarios — límites vigentes (2026-12-13)

- Mantener `AdminOnlyGuard` para crear, editar y borrar `roles/users`; no conceder CUD genérico por grupo Front ni por sucursal.
- `AuditInterceptor` debe redactar `currentPassword/newPassword` case-insensitive antes de escribir metadata; no persistir credenciales en `AUDIT_LOG`.
- Usuarios de CAJAS conservan sincronización `PV_OPV`; no restaurar la cola biométrica ADMS/ATT al crear/editar cuentas. Las funciones ADMS compartidas de otros módulos requieren análisis por separado.

## CRUD Front por sucursal — Conteos/Inventarios (2026-12-18)
- Mantener separación: `GRUPMOD_FRONT_PERM` concede operación CRUD y `USR_MOD_SUC` limita sucursales. Para `conteos`, `datcontctrl` y `datdetsvr`, pareja Front `DAT_JAA_ALM` más su código Backend exacto; solo grupo Front `0` explícito da alcance total.
- `conteos`: GET=R, carga `upload-items`=C, acciones POST restantes=U. `datcontctrl` y `datdetsvr`: GET/POST/PATCH/DELETE=R/C/U/D. `sync-capturas` requiere además lectura de Capturas y asignación UMS `DAT_CONT_CAPTURA` en la sucursal afectada.
- No restaurar bypass por `roleId=1`, claim `SUC=000` ni fallback a sucursal primaria en estas rutas. Sin vínculo UMS activo, denegar. `datestord` sigue separado: sus cinco rutas directas requieren ADMIN y `ACCESO_TOTAL` explícito; si aparece caller de módulo, definir contrato Front contextual antes de cambiar.
- No crear permisos/grupos de `DAT_JAA_ALM` por inferencia. Reconciliar grupo Front, módulos Backend, usuarios/sucursales y paridad legacy en DEV antes de seed reversible.

## CRUD Front con mapa canónico (2026-12-21)
- Cada Front debe existir en `src/modules/access/front-backend-catalog.ts`; sin clave, usuario no-total recibe R/C/U/D denegado. No restaurar fallback por grant exacto a un Backend no catalogado.
- Mantener acceso total explícito del grupo Front `0` antes de validar mapa. Para Front mapeado, propagar máximo independiente R/C/U/D a todos sus Backends válidos; un Backend ajeno al mapa se deniega.
- CRUD y sucursal son controles separados: conservar UMS y reglas propias de negocio/rol. Todo Backend mapeado debe respetar el máximo R/C/U/D efectivo del Front; no añadir topes CRUD hard-coded por Front.
- En `datart`, cada Front canónico del mapa autoriza el backend `datart` con sus propias flags y UMS. GET exige R; C/U/D valida el bit del verbo, sin exigir R implícitamente. Omitir `front` mantiene compatibilidad con `DAT_JAA_CAT`; los consumidores contextuales deben pasar el Front real. No inferir nuevos mapas por nombre.
- Al integrar Front nuevo, mapear y probar todos los Backends/callers antes de conceder grants; no inferir por alias de ruta o nombre. Auditar consumers externos antes de trasladar deny-by-default a otro ambiente.
