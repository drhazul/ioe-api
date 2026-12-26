# IOE API

## Editor de jerarquías JRQ — desarrollo local

`JrqController` expone `/jrq/exportar`, `/jrq/plantilla`, `/jrq/:tabla`, `POST /jrq/:tabla/preview` y `POST /jrq/:tabla/aplicar`. El módulo protege lectura, descarga y previsualización con R del par `DAT_JAA_CAT`/`jrq`; aplicar requiere R más C para altas o U para cambios según clave. Cada hoja confirma su transacción y auditoría de forma independiente; no elimina filas ausentes ni exige datos de otra hoja. El editor es global: las seis tablas carecen de sucursal. Evidencia y UAT: [plan JRQ](../../docs/jerarquias_jrq/PLAN.md), [seguimiento](../../docs/jerarquias_jrq/SEGUIMIENTO.md), [inventario BD](../../docs/jerarquias_jrq/INVENTARIO_BD.md).

## Mantenimiento de límite de crédito (2026-11-07)

`PATCH /factclientshp/:id` acepta `L_CRED` opcional, nulo o importe no negativo con hasta dos decimales. Solo admin o usuario con módulo front `GES_CRED` puede modificarlo; se conserva validación existente de sucursal y se guarda en la transacción del cliente.

> C01 retirado de master productivo el 2026-11-05; desarrollo preservado en feature/lealtad-c01-preservado-20261105. Fechas comerciales se presentan sin convertir zona del dispositivo.

## C01 lealtad: diagnóstico y reconsulta (2026-10-23)

Consulta de participación conserva errores seguros por etapa y admite aliases privados `USER_API_FEDERADA`/`PASSWORD_API_FEDERADA`. Configuración, pruebas y causa de fecha visual: [C01](docs/modules/punto_venta/LEALTAD_C01_DIAGNOSTICO_20261023.md). Lanzador `scripts/start-c01-dev.cjs` fija IOEDESARROLLO; no arrancar `.env` productivo para UAT.

## Créditos PS en desarrollo — 2026-10-20

Estructura, configuración, cierre SQL y 3,610 fechas integrados exclusivamente en `172.16.100.40,1434/IOEDESARROLLO`. Once sucursales→IOE BUSINESS; regla inicial permite parciales. [Bundle SQL](sql/2026-10-20_creditos_dev/README.md) y [consumidor API/Flutter](docs/modules/punto_venta/CREDITOS_CONFIG_DESARROLLO.md) integrados. Regla titular aplicada: fecha se fija sólo si NULL al liquidar y permanece tras devoluciones parciales/totales o nueva liquidación. Corrección verificada con 21 SQL y 11 de integración; baseline consumidor build/312 unitarias. UAT real pendiente. IOELOCAL y .env intactos; sin despliegue.

## Equivalencias contables Odoo — desarrollo

En `IOEDESARROLLO`, esquema aplicado; 33 equivalencias contables `VALIDADA` con 66 eventos de auditoría. Autorización del titular cubre esas propuestas para 11 combinaciones evento/signo en tres compañías; tres movimientos sin clase `CLSD` y la cuenta fuente `110001020` siguen excluidos. Servicio interno `OdooAccountMapService` resuelve solo mapas aprobados y bloquea hasta validar identidad fiscal y vínculo de sucursal. Las seis cuentas destino ya existen en Odoo; no se escribieron cuentas ni asientos. `DAT_CAT_CTAS.CTA` conserva su clave. [Bundle, validación y reversa](sql/2026-10-23_odoo_map_candidates_dev/README.md), [esquema](sql/2026-10-23_odoo_cuenta_map_dev/README.md), [análisis contable](deploy/odoo/INTEGRACION-IOE.md) y [control universal de cambios](docs/CONTROL_CAMBIOS_DESARROLLO_PRODUCCION.md). Producción y CT105 sin cambios. En el piloto se actualizaron contactos de siete sucursales Odoo y datos de tres sucursales en `DAT_SUC`; quedan pendientes validaciones formales de entidades/vínculos y la UAT transaccional de octubre.

Para el piloto, `VIGENTE_DESDE` registra la transacción más antigua en ocho sucursales; DF02/DF03 no tienen folios históricos. No usar esas fechas como inicio de migración contable: prueba 2026-10-01 a 2026-10-31, corte esperado 2026-11-01. Los 33 mapas son equivalencias cuenta-evento-signo, no asientos completos. Estado, cobertura de procesos y evidencia: [INTEGRACION-IOE.md](deploy/odoo/INTEGRACION-IOE.md).

## Fecha de proceso en punto de venta y facturación — 2026-10-15

Los folios CP/CA/VF y sellos de cierre, devolución/MB51 y control CFDI convierten reloj UTC a hora local de México. Fechas editables o explícitas de negocio se conservan. En `.40:1434/IOELOCAL`, la prevención SQL se aplicó el 2026-10-16 en 11 procedimientos y 4 defaults; otros entornos requieren preflight. El código API está en `074ee21`; la imagen conjunta API/App y UAT siguen sin verificarse. Esta corrección no repara filas históricas.

Caja General/Retiros: `DAT_RET_CTR_SVR.FCNR` conserva UTC y los SP consultan rangos del día operativo de México convertidos a UTC. Las fechas de movimientos `DAT_CTR_DOC.FCND`/`DAT_CTRL_CTAS.FCND` creados por cierre o reversa se generan en hora México. Script guarded: `sql/2026-10-16_retiros_caja_fecha_mexico.sql`; queda pendiente de aplicar en `.40` y no se ejecuta al sincronizar Git ni construir imagen.

## DEV_PROVD / Devoluciones a proveedor (2026-08-28)

- API `/devoluciones-proveedor` para creación, reserva, autorización con movimiento 102, evidencias, rechazo/cancelación, consolidación y salida física.
- La evidencia fotográfica se administra una sola vez por documento; al solicitar autorización se valida su existencia global y se reservan únicamente los renglones activos seleccionados.
- El catálogo de artículos DEV_PROVD acepta búsqueda por `ART/UPC/DES/TODO` y filtros numéricos `DEPA/SUBD/CLAS/SCLA/SCLA2/SPH/CYL/ADIC`.
- Crear DEV_PROVD permite alta manual sin O.C. ni recepción, siempre dentro de una sucursal autorizada. Si se informa origen, debe ser exactamente una O.C. o recepción existente y perteneciente a la sucursal/proveedor; informar ambas se rechaza. La carga de artículos desde un documento origen conserva sus validaciones.
- `PATCH /devoluciones-proveedor/:doc/detalle/:idpd` edita cantidad, motivo, lote y caducidad; `GET /:doc/detalle/:idpd/evidencias` entrega fotografías y `PATCH /:doc/detalle/:idpd/evidencias/:evidenceId` reemplaza una imagen validada.
- `POST /:doc/transito` crea o reutiliza el envío y registra su salida de forma transaccional; `POST /:doc/recibir` cambia únicamente documentos `EN_TRANSITO` a `RECIBIDA`. Migración: `sql/2026-09-03_devoluciones_proveedor_acciones_listado.sql`.
- Los artículos importados sin costo o con costo cero toman `DAT_ART.CTOP`, recalculando el importe del renglón y el resumen del documento. Migración: `sql/2026-09-12_devoluciones_proveedor_costo_cero_fix.sql`.
- Script aplicado: `sql/2026-08-28_devoluciones_proveedor_dev_provd.sql`.
- Diseño y contratos: `docs/modules/inventarios/devoluciones_proveedor_dev_provd.md`.

Backend NestJS + MSSQL que abastece a `ioe_app` para autenticación, catálogos, inventarios, control de cuentas y punto de venta.

> Abre otros README/AGENTS solo si la tarea lo requiere; navega por el índice de módulos.

## Planteamiento funcional
- Inventarios / Recepcion de mercancias (2026-08-11): `RecepcionesModule` expone `/recepciones` para `DAT_REC`, separa recepcion fisica de autorizacion y contabiliza de forma idempotente con movimiento 101; detalle en `docs/modules/inventarios/recepcion_mercancias_dat_rec.md`.
- DAT_REC / Pedidos pendientes: filtros independientes por O.C., proveedor, fecha y sucursal; alcance según `DAT_SUC` (sin `000`) y permisos por usuario. El Encargado de sucursal recibe exclusivamente O.C. `PROCESADO`; Jefe y Analista conservan `PROCESADO/VALIDADO/RECHAZADO`. Al contabilizar una recepción, la O.C. se cierra como `CONTABILIZADO` aun con faltantes y sale de pedidos pendientes. La regularización de O.C. `PARCIAL` exige recepción `CONTABILIZADO`; si existe alguna `PARCIAL` sin esa recepción, la migración aborta.
- DAT_REC / Catálogo de proveedores: endpoint ordenado para dropdown y filtro exacto por ID.
- DAT_REC / Jerarquías y rechazo (2026-08-18): `GET /recepciones/:nped` proyecta la ruta JRQ completa y campos `DEPA/SUBD/CLAS/SCLA/SCLA2/SPH/CYL/ADIC`; una recepción de tipo `RECHAZO` creada por Encargado transiciona con el SP existente a `RECHAZADO`, se excluye de su cola y permanece activa para consulta de Jefe/Analista.
- DAT_REC / Datos documentales (2026-08-18): el contrato existente conserva guía libre y Paquetería en `REC_GUIA_PED`; varios folios se persisten en `FOLIO_DOC` separados por ` | ` dentro del límite de 100 caracteres.
- DAT_REC / Revisión Jefe (2026-08-18): endpoints PATCH de datos documentales y costo operan solo para `IDROL=2` y estado `VALIDADO`; el rechazo administrativo ejecuta `sp_rec_recepcion_devolver_sucursal`, deja recepción `DEVUELTO`, O.C. `PROCESADO` y borrador para sucursal.
- Órdenes de compra: el Jefe de Inventarios puede cancelar una O.C. después de autorizarla mientras permanezca `PROCESADO` y no tenga recepción ni cantidades recibidas.
- Órdenes de compra / Filtro (2026-08-20): `/sugeridos/catalogos/estatus` conserva `PARCIAL`; la restricción visual para Jefe y Analista se aplica en la app.
- Órdenes de compra / Rechazadas (2026-08-21): el rechazo físico sincroniza `REC_CTRL_DOC_REC` y `REC_CAB_PED` en `RECHAZADO`; el Jefe puede ajustar únicamente `CTDPED` o cancelar la O.C. rechazada. Script: `sql/2026-08-21_recepcion_rechazo_sincroniza_oc.sql`.
- Órdenes de compra / Validadas (2026-08-21): la validación física sincroniza la cabecera de O.C. a `VALIDADO`; `/sugeridos/catalogos/estatus` lo expone y la cola administrativa de DAT_REC lo conserva. Script: `sql/2026-08-21_recepcion_validado_sincroniza_oc.sql`.
- Órdenes de compra / Cancelación validada (2026-08-21): `POST /sugeridos/:nped/anular` admite `VALIDADO` únicamente para el Jefe; bloquea documentos contabilizados o con movimientos, deja la recepción `CANCELADO` y la O.C. `ANULADO`. Normalización: `sql/2026-08-21_oc_validada_cancelacion_anulado.sql`.
- Órdenes de compra / Retorno a sucursal (2026-08-21): el endpoint `POST /sugeridos/:nped/devolver-sucursal` devuelve la recepción rechazada como `DEVUELTO`, restablece la O.C. a `PROCESADO` y genera borrador limpio. Script: `sql/2026-08-21_recepcion_rechazada_devolver_sucursal.sql`.
- Contratos HTTP estables para la app IOE.
- Seguridad JWT con refresh y control por módulo/sucursal.
- Regla principal para módulos nuevos: todo módulo nuevo debe nacer con regla legacy de acceso (`admin` acceso total; demás usuarios por sucursal autorizada con `USUARIO.SUC` y/o `USR_MOD_SUC`). El diseño de rutas/endpoints del módulo debe implementar esta regla desde creación.
- Procesos críticos en stored procedures para inventarios y PV.
- Punto de venta / Pago de Servicios (2026-04): la salida operativa de folios pagados utiliza `ESTA='CERRADO_PS'` (manteniendo lectura compatible para históricos en `TRANSMITIR`).
- Punto de venta / Pago de Servicios (2026-05-22): `sp_ps_pago_finalize` corrige persistencia de comprobantes múltiples para guardar `IMPD` por forma (`IMPP-IMPC`) y se añade script de reparación puntual `sql/2026-05-22_ps_fix_comprobantes_duplicados_df01_20260520_vf_0061.sql`.
- Punto de venta / Pago de Servicios (2026-07-24): se corrige despliegue de `sp_ps_pago_finalize` para calcular `IMPD` en variable por comprobante y se repara/resincroniza `DF01-20260723-VF-0022` con `sql/2026-07-24_ps_fix_comprobantes_df01_20260723_vf_0022.sql`.
- Facturación / Cliente fiscal (2026-04-06): la edición de `FACT_CLIENT_SHP` conserva la `SUC` original del registro; no se reasigna por contexto del usuario durante `PATCH /factclientshp/:id`.
- Facturación / Cliente fiscal por folio (2026-07-30): la edición desde validación usa `PATCH /facturacion/:idFol/cliente-fiscal`; exige gestión `FACTURA`, folio `PENDIENTE` y cliente asociado, sin heredar el filtro de sucursales del mantenimiento general.
- Ordenes de trabajo / Asignar (2026-04-21): `GET /ordenes-trabajo/asignar/colaboradores` mantiene `suc` por query; el frontend ahora envía `DAT_LAB.SUC` del laboratorio asignado a la ORD. El catálogo `laboratorios` del panel expone además `labSuc` para distinguirla de la sucursal de acceso.
- Ordenes de trabajo / Consulta estado (2026-04-23): `GET /ordenes-trabajo` agrega `panelMode='estado'` para consulta solo lectura, la respuesta incluye `OPV` resuelto desde `USUARIO.NOMBRE`, `saveDetail` acepta `hrEnt` en formato `HH:MM`, y `ANULAR` queda permitido solo para `admin`/`JEF_TALLER` con trazabilidad en `AUDIT_LOG`.
- Ordenes de trabajo / Consulta estado (2026-06-18): `PV_CTR_ORDS.ID_ENTREGA` relaciona la ORD con `PV_CTR_ORDS_ENTREGA`; el encabezado guarda la firma base64 de entrega una sola vez por folio y el detalle de `ESTSEGU=11` puede imprimir PDF con cabecera, detalle, folio de entrega y firma.
- Ordenes de trabajo / Consulta estado (2026-06-18, 2026-06-25): `PV_CTR_ORDS_ENTREGA` centraliza firma y observaciones del lote; `PV_CTR_ORDS_ENTREGA_DET` controla qué ORDs integran cada folio de entrega y usa clave surrogate para conservar historial si una misma ORD vuelve a entregarse en otro folio.
- Ordenes de trabajo / Incidencia (2026-04-07): `regresar-incidencia` valida `ESTSEGU=8` con colaborador asignado y actualiza a `ESTSEGU=9`; `regresar-tienda` desde `9` deriva a `9.1/9.2` según `TIPOM`.
- Ordenes de trabajo / Cambio material y Merma (2026-04-08): se agrega flujo interno semaforizado por `selCtrlOrd` (`NULL/0/13/14/15/16`) vía `GET/POST /ordenes-trabajo/:iord/cambio-merma/*`, con staging `PV_ORD_CAMBIO_MERMA_TMP`, campo `PV_CTR_ORDS.CTD_C_M` (`1|0.5`) y cálculo homologado `subtotal/iva/total/diferencia`.
- Ordenes de trabajo / Cambio material y Merma (2026-04-09): se corrige cálculo económico para tomar tipo de cotización desde folio (`AUT/ORIGEN_AUT`) y factor fiscal desde `PV_CTR_FOL_ASVR.REQF` (fallback a `RQFAC` cuando exista), evitando depender de `PV_CTR_ORDS.RQFAC` nulo.
- Ordenes de trabajo / Cambio material y Merma (2026-04-19): se refuerza en contexto/API y SPs el uso de fiscalidad de folio (`REQF` con fallback `RQFAC`) para consistencia entre captura y creación de nueva ORD.
- Ordenes de trabajo / Cambio material y Merma (2026-04-19): el contexto de captura reporta si existe staging (`hasStagingRecord`) y la nueva ORD toma precio unitario desde `DAT_ART` por sucursal y artículo; la ORD original sigue leyendo `PVTAT base` del ticket log.
- Ordenes de trabajo / Cambio material y Merma (2026-04-21): `POST /ordenes-trabajo/:iord/cambio-merma/solicitar-autorizacion` deja `selCtrlOrd=14`; `POST /ordenes-trabajo/:iord/cambio-merma/retrabajo` devuelve el caso a `15`; `POST /ordenes-trabajo/:iord/cambio-merma/autorizar` es el cierre final reservado para `admin`, `ANALISTA_INV` e `INVJEF`, creando la nueva ORD y anulando la original.
- Ordenes de trabajo / Cambio material y Merma (2026-04-22): la afectación final usa `DAT_CMOV` y `DAT_CAT_CTAS`: cambio material registra MB51 `204/205`, merma registra MB51 `456/455/457`, `DAT_MB51.CTOT` se calcula como `CTDA * DAT_ART.CTOP`, y la diferencia contable usa `CTA=101001001` con movimientos `801/802` y `NDOC` generado sobre el consecutivo configurado en `DAT_CMOV`.
- Ordenes de trabajo / Panel ORDs (2026-04-21): `ANALISTA_INV` e `INVJEF` atienden revisión de cambio/merma (`selCtrlOrd=14`) y la visibilidad efectiva se toma de `DAT_JAO_ORD_FLUJO_VIS`.
- Ordenes de trabajo / Garantía (2026-04-29): el módulo de entregadas/garantía vuelve a estar activo en Home, la transición de garantía cambia de `11 -> 9.3`, y se agrega `POST /ordenes-trabajo/:iord/aplicar-merma-cambio` para definir `TIPOM(1|2)` + `MOTR` y mover de `9.3` a `9.1/9.2` antes de continuar el flujo estándar de cambio/merma.
- Ordenes de trabajo / Recepción laboratorio externo (2026-05-01): `POST /ordenes-trabajo/recibir/validar|lote` permite a `ANALISTA_ORD/ANALISTA` recibir solo ORDs de laboratorio externo; la recepción de externo avanza `ESTSEGU 5 -> 10` (pendiente entrega cliente) y laboratorio interno conserva `5 -> 7`.
- Ordenes de trabajo / Envío y recepción laboratorio externo (2026-05-03): `POST /ordenes-trabajo/enviar/lote` mueve ORDs con `DAT_LAB.UBILAB='EXTERNO'` a `ESTSEGU=9` (pendiente recibir en analista), manteniendo `3 -> 5` para interno; `POST /ordenes-trabajo/recibir/validar|lote` para `ANALISTA_ORD/ANALISTA` valida flujo `9` en externo y aplica `9 -> 10`.
- Ordenes de trabajo / Matriz persistente de visibilidad (2026-05-03): la API obtiene estatus visibles por rol/panel desde `dbo.DAT_JAO_ORD_FLUJO_VIS` para módulo `DAT_JAO_ORD`; la excepción de analista en flujo `9` queda controlada con `SOLO_EXTERNO=1`.
- Datos Maestros / Visualización por ROLL en ORD (2026-05-03): se agrega CRUD `/ord-flujo-vis` y catálogo `/ord-flujo-vis/catalogos` (`ROL`, `DAT_EST_ORD`) para administrar reglas de `DAT_JAO_ORD_FLUJO_VIS`; `ORDEN` se calcula automáticamente desde `ESTA` (`ESTA*10`).
- Seguridad/maestros (2026-05-03): `ROL` agrega `IDDEPTO` con relación a `DEPARTAMENTO(IDDEPTO)`; `DAT_JAO_ORD_FLUJO_VIS.ROLE_CODE` queda relacionado por FK a `ROL.CODIGO`.
- Datos Maestros / Módulos Front unificado (2026-05-04): el frontend deja de exponer menú directo `/#/masterdata/datmodulos` y concentra operación en `/#/masterdata/access/mod-front`; backend conserva endpoints existentes (`/datmodulos` y `/access/mod-front`) sin cambio de contrato ni script SQL nuevo.
- Datos Maestros / Enrolamiento Front por usuario (2026-05-04): backend incorpora tabla `USR_GRUPMOD_FRONT` y gestión `/access/users/:id/enrolamientos-front`; Home prioriza asignaciones activas por usuario y usa rol (`ROL_GRUPMOD_FRONT`) solo cuando usuario no tiene filas activas.
- Datos Maestros / Enrolamiento Front por usuario (2026-05-04): `GET /access/users` agrega datos de `SUC`/`DEPARTAMENTO` y filtros opcionales `suc` e `idDepto` para filtrar el dropdown de usuarios en UI.
- Datos Maestros / Acceso por sucursal (2026-05-04): `GET /usr-mod-suc` soporta filtros opcionales `sucUsuario` y `depto` para filtrar por sucursal del usuario y por departamento en usuarios/módulos front.
- Datos Maestros / Acceso por sucursal (2026-05-06): el filtro `depto` de `GET /usr-mod-suc` aplica coincidencia por `departamento de usuario OR departamento de módulo front`.
- Datos Maestros / Usuarios y Empresas (2026-06-25): nuevo CRUD `/empresas` administra `dbo.EMPRESA` y sus prefijos de correo; `/users` compone `MAIL` con `USERNAME + EMPRESA.correo`, sincroniza `PV_OPV` para usuarios CAJAS, filtra roles por departamento desde frontend y expone `/users/sugerencias/caja-username` para sugerir consecutivo de cajas según `PV_OPV.IDOPV` en rango `5000-5999`.
- Datos Maestros / Entidades fiscales (2026-10-21; guard vigente): API `/entidades-fiscales` administra contribuyentes y vínculos históricos con `DAT_SUC.SUC`, protegidos por `AdminOnlyGuard` con `isAdminIdentity()` configurable; el rol ADMIN efectivo depende de configuración de entorno y no se infiere de un IDROL fijo. Estado `VALIDADA` exige nombre legal, régimen, CP y referencia de evidencia. Los RFC tomados de desarrollo se conservan como candidatos `PENDIENTE`; ningún flujo contable los consume automáticamente. Ver [contrato y control de promoción](docs/CONTROL_CAMBIOS_DESARROLLO_PRODUCCION.md).
- Ordenes de trabajo / Panel ORDs (2026-05-06): `ANALISTA_INV` e `INVJEF` pueden cargar catálogo de asignados del panel sin error de rol; el script `sql/2026-05-06_ord_flujo_vis_analista_inv_invjef_expand.sql` amplía visibilidad operativa en `DAT_JAO_ORD_FLUJO_VIS`.
- Ordenes de trabajo / Panel ORDs (2026-05-06): se corrige `dbo.sp_ordenes_trabajo_panel` con script `sql/2026-05-06_ordenes_trabajo_panel_analista_inv_selctrl14_fix.sql` para restaurar visibilidad de `ANALISTA_INV/INVJEF` y filtrar su cola por `selCtrlOrd=14`.
- Ordenes de trabajo / Panel ORDs acceso multi-sucursal analista (2026-05-22): `sp_ordenes_trabajo_panel` ya no restringe por `@HOME_SUC` cuando el usuario consulta una `@SUC` explícita permitida; se corrige caso `ANALISTA_ORD` con acceso `DF04/DF14` que solo veía históricos (script `sql/2026-05-22_ordenes_trabajo_panel_home_suc_scope_fix_df14.sql`).
- Ordenes de trabajo / Validación y edición multi-sucursal por IORD (2026-05-29): las operaciones de validación/edición por IORD o código (`detalle/guardar`, `*/validar`, `scan`) respetan `USR_MOD_SUC` completo y dejan de depender de `HOME_SUC` para usuarios con acceso cruzado (`DF04` + `DF14`); la API acepta `suc` opcional para contexto explícito.
- Ordenes de trabajo / Cambio-merma integridad artículo-descripción (2026-05-29): en autorización final, la nueva ORD no hereda `MOTR` y debe persistir `DESCART` consistente con el `ART` seleccionado en UI (`DAT_ART.DES`); se agrega script `sql/2026-05-29_ordenes_trabajo_cambio_merma_descart_motr_fix.sql` con rollback puntual de `DF01132910085`.
- Ordenes de trabajo / Cambio material y Merma (2026-06-17): `Subtotal/IVA/Total` de la ORD original se calculan con `PVTAT` base del ticket log como importe ya totalizado; backend y SPs no usan `PVTA` como respaldo ni vuelven a multiplicar por `CTD`.
- Ordenes de trabajo / Cambio material y Merma (2026-06-17): `CTD_C_M` se valida contra `CTD` original (`1` -> `1|0.5`, `0.5` -> `0.5`) y la diferencia económica usa el total original prorrateado por la fracción afectada frente al total de la nueva ORD.
- Ordenes de trabajo / Cambio material y Merma (2026-07-09): `sp_ordenes_trabajo_registrar_ctrl_ctas_diff` usa lock global y evita reutilizar `DAT_CTR_DOC.DOC` al generar `NDOC` de diferencias contables, corrigiendo PK duplicada al autorizar.
- Ordenes de trabajo / Validación por código multi-sucursal (2026-05-30): cuando el código de ORD incluye prefijo de sucursal (`DFxx`) autorizada al usuario, backend prioriza esa sucursal en el lookup para evitar bloqueos falsos por `suc` de contexto enviada desde UI.
- Ordenes de trabajo / ORDs derivadas cambio-merma (2026-05-22): las ORDs nuevas derivadas de cambio/merma ya no deben caer en remapeo de incidencia al recibir en tienda; `sp_ordenes_trabajo_cambio_material` y `sp_ordenes_trabajo_merma` clonan con `TIPOM=0`, y `sp_ordenes_trabajo_regresar_tienda_lote` envía a flujo `10` cuando detecta relación `REEORD` (script `sql/2026-05-22_ordenes_trabajo_derivadas_flujo_9_fix.sql`).
- Datos Maestros / Compatibilidad puestos con ROL (2026-05-05): endpoint legacy `/puestos` opera sobre `ROL` (`IDROL` como `IDPUESTO`) para mantener compatibilidad cuando la tabla `PUESTO` fue retirada; `USUARIO` continúa sin columna `IDPUESTO`.
- Registro de módulos PV (2026-05-05): `AppModule` vuelve a incluir en `imports` los módulos `PvDevoluciones`, `PagosServicios`, `Retiros`, `FormasPagoCambios`, `CajonEstado`, `CajaGeneral`, `Facturacion` y `CtrlCtas`, corrigiendo `404` de rutas no montadas.
- Datos Maestros / Configuración maestra (2026-05-05): se agrega endpoint `GET/PUT /masterdata/configuracion-maestra` para configuración corporativa y catálogos de `departamentos/cargos`.
- Merma / Claims admin legacy (2026-05-27): `MermasService.resolveUserContext` toma `roleId` desde claims `roleId`, `idRol`, `IDROL`, `rolId` o `role`, preservando identificación admin en sesiones legacy para operaciones de `DAT_JAA_MERM`.
- Cotizaciones / Cierre (2026-04-09): al cerrar cotización (`sp_pv_cotizacion_cerrar`) ahora también sincroniza `PV_CTR_ORDS.RQFAC` con `REQF/RQFAC` del folio transmitido; se agrega script correctivo para históricos transmitidos.
- Cotizaciones / Cierre mixto (2026-05-14): el cierre valida que `CREDITO`/`DEUDOR` no se combinen con otras formas y que cada forma no `EFECTIVO` no exceda el pendiente acumulado; solo `EFECTIVO` puede exceder para cambio.
- Cotizaciones / Rehidratacion de pago pagado (2026-06-18): `GET /pv/cotizaciones/:idfol/cierre/print-preview` se reutiliza para reabrir folios `PAGADO/MB51PROCES` en la UI y exponer formas persistidas con totales/cambio correctos.
- Punto de venta / Devoluciones regla simplificada (2026-05-22): la devolución parcial solo aplica cuando el ticket origen se pagó únicamente con `EFECTIVO`; si el ticket origen tiene forma mixta o forma no-efectivo, el cierre exige devolución total respetando cada forma de pago origen.
- Punto de venta / Devoluciones forma original (2026-07-06): `TARJETA CREDITO` se normaliza como forma válida de origen/devolución y el flujo rechaza cerrar si no puede resolver formas disponibles del ticket origen, evitando fallback a `EFECTIVO`.
- Punto de venta / Gestión de promociones (actualizado 2026-05-13): módulo `promociones` con CRUD/configuración (`PROMO_CAB`, `PROMO_CONFIG`, reglas legacy), catálogos (`/promociones/catalogos/*`) y aplicación por folio/línea. Seguridad de gestión habilitada para `admin`, `JEFOPE/JEFOPER` y supervisor (`SUPERPV/SUPERVISOR/SUPERVP`) con alcance por sucursal desde `USR_MOD_SUC` para módulo `PV_PROMO_GES`. Script base: `sql/2026-05-09_promociones_descuentos_base.sql`.
- Inventarios / Merma (2026-05-15): nuevo módulo backend `mermas` con gestión, auditoría, consulta y reportes (`/mermas/*`), flujo de estados `ABIERTO -> PENDIENTE -> (REVISAR|ANULADO|CONTABILIZADO) -> AUDITADO`, contabilización transaccional con MB51 y stock en `DAT_ART` (permitiendo negativo), y script base `sql/2026-05-15_merma_modulo_base.sql` (catálogos, alter de tablas legacy, índices y SPs `sp_merma_*`).
- Inventarios / Merma (2026-05-18): regla de detalle actualizada en `sp_merma_agregar_articulo`; se permite repetir `ART` dentro del mismo `DOCMER` cuando el `MOT_M` sea distinto. Solo se bloquea duplicado exacto por par (`ART`, `MOT_M`).
- Inventarios / Merma (2026-05-20): el detalle de merma captura área responsable por renglón en `DET_ART_MERMA.AREAM` y evidencia en `DET_ART_MERMA.EVI_M` como imagen (data URL) adjuntada desde PC o móvil para su visualización en la grilla.
- Inventarios / Merma (2026-05-20): `DOC_CTRL_MERMA.AREAM` se ajusta a texto corto (`NVARCHAR(120)`) para captura libre; `create/update` y lectura de detalle usan `AREAM` como cadena (sin catálogo numérico).
- Inventarios / Merma (2026-05-26): en `sp_merma_contabilizar`, los asientos en `DAT_MB51` ahora registran `ALMACEN='001'` (ya no `'MERMA'`) al contabilizar documentos de merma.
- Inventarios / Signo de salidas MB51 (2026-07-23): las transferencias registran la salida `121` y el sobrante/descuento origen `124`, y las mermas registran `DAT_MB51.CTDA/CTOT` negativos, en concordancia con el descuento aplicado a `DAT_ART.STOCK`; la entrada `123` y el reintegro `122` continúan positivos. Se incluye corrección histórica acotada que no vuelve a afectar el stock.
- Inventarios / Merma (2026-05-26): gestión de cabeceras y validación de acceso por documento usan sucursales autorizadas en `USR_MOD_SUC` (módulos merma), con fallback legacy a la sucursal del token cuando no hay asignaciones explícitas.
- Inventarios / Transferencias entre sucursales (2026-06-09): nuevo modulo `transferencias` con endpoints `/transferencias/*`, flujo `BORRADOR -> PENDIENTE -> LIBERADA -> PREPARACION -> TRANSITO -> REVISANDO/INCIDENCIA -> CONTABILIZADO`, soporte SQL `sql/2026-06-09_transferencias_modulo_base.sql` y movimientos `DAT_CMOV` 121/122/123/124 sobre `DAT_ART`.
- Inventarios / Reportes traspaso entre sucursales (2026-06-17): se agregan `/transferencias/reportes` y `/transferencias/reportes/:doc` para `DAT_REP_TRAN`, con filtro libre por estatus de cabecera y marca `hasIncidencia` por detalle.
- Inventarios / Traspasos entre almacenes (2026-12-20): `TraspasosAlmacenesModule` expone `/traspasos-almacenes/*` bajo `DAT_JAA_TRAS`, con CRUD por método y alcance exacto UMS/sucursal primaria. El Front propaga sus máximas banderas a `traspasos-almacenes`, `datart` y `jrq`; se conserva flujo y cálculo de inventario. DEV: seis grants completos en grupos 3/13009; UAT física pendiente. No se cambió producción.
- Inventarios / Planeacion y sugeridos de compra (2026-07-10): nuevo modulo `sugeridos` con endpoints `/sugeridos/*`, calculo por `sp_sugeridos_calcular` sobre `DAT_ART/DAT_MB51/DAT_CMOV` con filtros de linea/categoria/marca/tipo de producto y salida alineada al Excel de compra, creacion de O.C. por `sp_sugeridos_crear_oc` en `REC_CAB_PED/REC_DET_PED` y catalogo `ESTATUS_SUG` para flujo `ABIERTO -> PENDIENTE -> PROCESADO`/`ANULADO`.
- Inventarios / Recepción de mercancías (2026-08-17): `DOCREC` se genera sin colisionar con `DAT_CTR_DOC/DAT_MB51` e `IDREC` usa `REC-{DOCREC}-{fila}`. La recepción y la O.C. `450002277` utilizadas para validar la corrección se eliminaron después y el stock se revirtió de forma transaccional.
- Inventarios / Recepción de mercancías (2026-08-17): las recepciones de prueba `70000288004/70000288005` de la O.C. `450002311` se eliminaron mediante reversiones transaccionales; se retiraron sus siete movimientos 101, se restauró el stock de cinco artículos y la O.C. regresó a `PROCESADO` con `CTDREC=0`, `DREC=NULL` y `RECI=0`.
- Inventarios / Planeacion y sugeridos de compra (2026-07-11): `sp_sugeridos_calcular` se optimiza filtrando articulos antes de agregar movimientos y agregando indice de apoyo `IX_DAT_MB51_SUC_FCND_CLSM_ART` para venta por rango de fecha.
- Inventarios / Planeacion y sugeridos de compra (2026-07-13): `sp_sugeridos_calcular` acepta `@PAGE/@LIMIT`, devuelve `TOTAL_COUNT` y pagina resultados de calculo; se agrega indice `IX_DAT_ART_SUC_DEPA_CLAS_ART_SUGERIDOS`.
- Inventarios / Ordenes de compra (2026-07-16): los endpoints `/sugeridos` tambien sirven al modulo front `DAT_ORD_COMP`; el alcance por sucursal acepta `DAT_JAA_SUG` y `DAT_ORD_COMP`.
- Punto de venta / Gestión de promociones (2026-05-26): la API tolera JWT legacy en configuración (`GET/PUT /promociones/:idProm/configuracion`): acepta `idusuario/userid`, y si falta `sub/idUsuario` resuelve `IDUSUARIO` por `username`; además reconoce admin por `roleId/IDROL/idRol` con default `0,1`, evitando `403 Usuario inválido para resolver sucursales`.
- Punto de venta / Gestión de promociones (2026-05-26): `GET /promociones/catalogos/clientes` toma clientes desde `FACT_CLIENT_SHP` con filtro `SUC=@suc` y `ESTATUS=0`; usa `IDC` como identificador de `CLIENTE`, sin `TOP 200`, y entrega catálogo deduplicado para búsqueda/selección única en frontend.
- Punto de venta / Cotizaciones precio manual vs promoción (2026-05-23): al editar `PVTA` por `PATCH /pvticketlog/:id/precio`, backend conserva precio manual sin reaplicar promoción sobre esa línea y limpia trazabilidad de promo por renglón; para optimizar consulta/evaluación de promociones por línea se agrega script `sql/2026-05-23_pv_promociones_linea_indexes.sql`.
- Punto de venta / Cotizaciones ORD vs precio manual (2026-05-23): al guardar cambios de renglón por `PATCH /pvticketlog/:id` para asignar o liberar `ORD`, backend ya no recalcula promoción de la línea ni revierte `PVTA` manual; la reaplicación promo queda acotada a cambios de `IDFOL/ART/UPC/CTD`.
- Facturación / Timbrado CFDI con Quadrum (2026-09-14 a 2026-10-07): nuevo módulo `CfdiModule` en `/cfdi/*` que timbra, cancela y emite notas de crédito y complementos de pago con Quadrum, con CSD y cuenta del PAC por razón social en `FACT_CSD`. Convive con Facturify sin modificarlo: `FAC_SVR_SHAP.CFDI_PAC` distingue quién timbró cada folio. Detalle en la sección «Facturación CFDI con Quadrum».
- Contabilidad Odoo (2026-10-23): `OdooAccountingModule` exporta resolvedor interno de cuentas; bloquea si entidad fiscal o vínculo sucursal no están validados y solo resuelve equivalencias `VALIDADA`. No publica documentos ni escribe a Odoo.
- Notas de documentación viva: este README se modifica solo por cambios de arquitectura, módulos o rutas principales; los ajustes funcionales se registran en los README/AGENTS del módulo correspondiente.

## Facturación CFDI con Quadrum

Camino de timbrado propio, **independiente de Facturify**. Los dos conviven: la columna `FAC_SVR_SHAP.CFDI_PAC` dice quién timbró cada folio (`QUADRUM`, o nulo para los de Facturify) y de eso depende a quién se le consulta o cancela después. El flujo de Facturify no se modificó.

La diferencia de fondo: Facturify sella del lado del PAC con los certificados que tiene en custodia; **Quadrum no sella**, recibe el XML ya sellado. Por eso este camino necesita los `.cer` y `.key` de cada razón social, y por eso existe `FACT_CSD`.

### Qué hace
- Módulo `src/modules/cfdi/` montado en `/cfdi/*`. Arma, sella y timbra CFDI 4.0 contra los dos servicios SOAP de Quadrum: `/timbrar` (timbrar, consulta, obtener_pdf) y `/cancelar` (cancelar, acuse, estatus SAT).
- Comprobantes soportados: ingreso (`I`), egreso (`E`, notas de crédito) y pago (`P`, complementos con `pago20:Pagos` 2.0).
- Genera la representación impresa (PDF) por su cuenta, con código QR de verificación del SAT. No se le pide al PAC.

### Endpoints
| Ruta | Qué hace | ¿Escribe? |
|---|---|---|
| `POST /cfdi/probar/:idFol` | Simula: arma y sella sin llamar al PAC | No |
| `POST /cfdi/emitir/:idFol` | Timbra el folio y lo marca `CFDI_PAC='QUADRUM'` | Sí |
| `GET /cfdi/xml/:idFol` | XML timbrado (el documento fiscal) | No |
| `GET /cfdi/pdf/:idFol` | Representación impresa; se genera y cachea | Sí (archivo) |
| `POST /cfdi/cancelacion` | Solicita la cancelación ante el SAT | Sí |
| `GET /cfdi/cancelacion/estatus/:uuid` | Consulta al SAT y sincroniza el folio | Sí |
| `GET /cfdi/acuse-cancelacion/:idFol` | Acuse firmado por el SAT | No |
| `GET/POST /cfdi/nota-credito/:idFol/*` | Conceptos disponibles, simular y emitir | Sí al emitir |
| `GET/POST /cfdi/complemento-pago/:idFol/*` | Estado de cuenta, simular y emitir | Sí al emitir |
| `POST/GET /cfdi/csd` | Alta y listado de certificados (alta: solo admin) | Sí |

### Envío de CFDI por correo

Primera versión preparada en código para Gmail API: outbox durable, worker, OAuth backend y panel administrativo en la App. Solo aplica a ventas timbradas por Quadrum; Facturify, notas de crédito y complementos quedan fuera de fase inicial. El DDL se aplicó transaccionalmente en `IOELOCAL` producción el 2026-10-10; el envío automático permanece apagado. Sin OAuth vigente, despliegue y UAT, el flujo no está operativo.

| Ruta | Qué hace |
|---|---|
| `GET/PUT /cfdi/correo/configuracion` | Consulta con R; guardar remitente y activación automática exige R+U de `FACTURA_QUADRUM/cfdi_correo`. |
| `POST /cfdi/correo/oauth/iniciar` | Crea estado protegido y entrega URL para conectar Gmail; exige R+U del Front. |
| `GET /auth/google/callback` | Callback público HTTPS; intercambia código y guarda refresh token cifrado. |
| `POST /cfdi/correo/prueba` | Envía mensaje de prueba sin CFDI; exige R+U del Front. |
| `GET /cfdi/correo/envios` | Historial reciente, correo de destino enmascarado; requiere R. |
| `POST /cfdi/correo/envios/:id/reintentar` | Reintenta estados permitidos luego de validar destinatario/CFDI; exige R+U. |

La API acepta `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` y `GOOGLE_OAUTH_REDIRECT_URI`; también admite los alias existentes `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_REDIRECT_URI`. `CFDI_EMAIL_TOKEN_ENCRYPTION_KEY` es independiente y protege refresh token y destinatarios. Mantener secretos solo en el entorno backend. El refresh token se obtiene en el consentimiento OAuth y se guarda cifrado; no se configura manualmente en `.env`. En modo OAuth Testing, `gmail.send` expira autorización de prueba a los siete días; uso continuo requiere resolver publicación/verificación. `ENVIADO` significa aceptación de Gmail, no entrega/lectura confirmada.

- [Plan de integración y criterios](docs/modules/cfdi/FACTURA_QUADRUM_CORREO_PLAN.md)
- [Seguimiento y decisiones pendientes](docs/modules/cfdi/FACTURA_QUADRUM_CORREO_SEGUIMIENTO.md)

### Certificados y cuentas por razón social
`FACT_CSD` custodia un CSD por RFC emisor. El RFC **no se captura**: se lee del propio `.cer`, así no hay forma de subir el certificado equivocado bajo otro RFC. Régimen fiscal y código postal sí se capturan, porque el certificado no los trae.

Cada renglón guarda además la **cuenta de Quadrum de esa razón social** (`QUADRUM_USUARIO` / `QUADRUM_PASSWORD_CIFRADA`): cada RFC timbra con su propio contrato. Si no se captura, ese RFC cae a la cuenta del `.env`.

Las dos contraseñas —la del `.key` y la del PAC— se cifran con AES-256-GCM. La llave vive en `CSD_CIFRADO_LLAVE` del `.env`, nunca en la base. Agregar una razón social es captura, no código.

### Series y folios
- Facturas: serie = primeras 4 letras del RFC, vía `sp_fact_cfdi_serie_reserve`.
- Notas de crédito: serie `NC` + 2 letras del RFC. Complementos de pago: `PG` + 2 letras. Ambas por `sp_fact_cfdi_rel_reserve`, con consecutivo propio por serie para no abrir huecos en la numeración de facturas.
- Notas y complementos **no crean renglón en `FAC_SVR_SHAP`**: se registran en `FACT_CFDI_FOLIOS_DIARIOS` con `IDFOL` terminado en `-NC` o `-PG`, que es también como se relacionan con su factura.

### Cancelar y volver a facturar
Una factura cancelada deja el folio en `ESTATUS='PENDIENTE'` para poder rehacerla —misma regla que ya usaba Facturify—, con el rastro en `CFDI_STATUS` y `CFDI_CANCEL_STATUS`. El folio se libera en cuanto el SAT acepta la solicitud, sin esperar a que la dé por concluida, porque esa confirmación tarda. Al refacturar se limpian las marcas de cancelación y el control de folios asigna una reemisión nueva.

### Lo que cuesta caro si se olvida
- **Cadena original**: el formato del SAT es `||v1|v2|…|vn||`, con el separador **antes** de cada valor. Un `|` de más al inicio y el PAC rechaza con `CFDI40102`.
- **`/cancelar` lee `cer` y `key` como texto**: van en base64 de **PEM**, no de DER. Con DER responde `'ascii' codec can't decode byte 0x82`.
- **`InformacionGlobal` solo existe en ingresos**. En una nota de crédito a público en general el PAC rechaza con `CFDI40130`.
- **El REP va en ceros**: `SubTotal="0"`, `Total="0"`, `Moneda="XXX"`, sin `FormaPago` ni `MetodoPago`. El importe vive en el complemento, y la representación impresa debe mostrarlo o el documento parece decir que no se pagó nada.
- **Forma de pago `99`** vale en la factura a crédito, nunca al cobrarla en un REP.
- **El ambiente de pruebas valida al receptor contra el padrón real del SAT**: los RFC de prueba fallan con `CFDI40147`. En devws pasa `XAXX010101000`.

### Scripts SQL
- `sql/2026-09-22_fact_csd.sql`: tabla `FACT_CSD`.
- `sql/2026-09-23_fact_cfdi_pac.sql`: columna `CFDI_PAC` en `FAC_SVR_SHAP`.
- `sql/2026-10-01_fact_cfdi_nota_credito.sql` y `sql/2026-10-01_fact_cfdi_relacionados.sql`: folios de notas y complementos.
- `sql/2026-10-07_fact_csd_credenciales_pac.sql`: cuenta de Quadrum por razón social.

### Variables de entorno
`QUADRUM_ENDPOINT`, `QUADRUM_ENDPOINT_CANCELACION`, `QUADRUM_USUARIO`, `QUADRUM_CONTRASENA` (cuenta por omisión), `QUADRUM_TIMEOUT_MS`, `CSD_CIFRADO_LLAVE`, `CFDI_STORAGE_BASE_PATH`, `CFDI_EVIDENCIA_DIR`.


## Arquitectura
- NestJS + TypeORM (`mssql`).
- Capas por módulo en `src/modules/*`.
- SPs y scripts en `sql/`.

## Estructura del proyecto
- `src/app.module.ts`: registro de módulos.
- `src/modules/*`: características por dominio (auth, masterdata, inventarios, PV, PS, devoluciones y órdenes de trabajo).
- `sql/`: scripts de base de datos y SPs.
- `test/`: pruebas.

## Documentación por módulos
- Base de módulos: `docs/modules/base_modulos/README.md` (instrucciones: `docs/modules/base_modulos/AGENTS.md`)
- Core y seguridad: `docs/modules/core_seguridad/README.md` (instrucciones: `docs/modules/core_seguridad/AGENTS.md`)
- Punto de venta: `docs/modules/punto_venta/README.md` (instrucciones: `docs/modules/punto_venta/AGENTS.md`)
- Ordenes de trabajo: `docs/modules/ordenes_trabajo/README.md` (instrucciones: `docs/modules/ordenes_trabajo/AGENTS.md`)
- Inventarios: `docs/modules/inventarios/README.md` (instrucciones: `docs/modules/inventarios/AGENTS.md`)

## Tecnologias
- NestJS, TypeORM (MSSQL), RxJS.

## Ejecucion
- `npm run start:dev`
- `npm run start:dev:safe` (libera `3000/8081` si los ocupa otra instancia de `ioe-api` y luego levanta `nest --watch`)
- `npm test`

## Pruebas obligatorias
- Ejecutar `npm test` antes de entregar cualquier cambio backend.
- Cuando se coordinen cambios con el frontend (`ioe_app`), correr también `flutter analyze` y `flutter test` en ese proyecto.

- Punto de venta / Cambio forma de pago REQF (2026-06-18): `PUT /formas-pago/cambios/:idf` re-sincroniza `FAC_SVR_SHAP/FACT_TICKET_SHP` con `sp_fact_sync_folio_vf` cuando el folio tiene `REQF=1` y `AUT=VF`; si el primer intento no aplica, el backend reintenta con `FORCE=1` antes de fallar; la respuesta incluye `facturacionSync`.

## Documentacion viva
- Mantén este índice y los README/AGENTS de módulo actualizados con cada cambio de contrato o proceso.
- Ordenes de trabajo / Cambio material y Merma (2026-07-24): `PV_ORD_CAMBIO_MERMA_PRECIO` conserva base económica propia por ORD derivada; API sella diferencia prorrateada y fiscal antes de ejecutar SP.


## Preparación productiva Quadrum

[Plan de corrección](docs/modules/cfdi/QUADRUM_PRODUCCION_PLAN.md) y [seguimiento por RFC](docs/modules/cfdi/QUADRUM_PRODUCCION_SEGUIMIENTO.md). Producción requiere endpoints oficiales y habilitación explícita por RFC/flujo; `.env` local no equivale a entorno desplegado.

### Edición de cuenta Quadrum

Administración puede editar usuario/contraseña PAC por RFC desde Certificados (CSD), sin renovar certificado. Endpoint protegido `PATCH /cfdi/csd/:rfc/quadrum`; contraseña actual nunca se devuelve. Guardar cuenta no timbra ni habilita emisores bloqueados. Implementación local del 2026-10-12; ver documentación del módulo para validación y alcance de publicación.


### Corrección de consulta SAT Quadrum (2026-10-13)

API selecciona nombres SOAP de credenciales por ambiente para obtiene_status_sat: producción usuario/contrasena, desarrollo usario/password. Corrección local validada; despliegue y consulta real pendientes. Seguimiento: [expediente independiente](docs/modules/cfdi/QUADRUM_POST_TIMBRADO_CORRECCION_SEGUIMIENTO.md).


## Identidad fiscal sin restricción por sucursal — 2026-10-14

El titular autoriza excepción específica de FACTURA_QUADRUM: sucursal no limita operación ni determina la identidad del emisor. Guard de documentos conserva autenticación, existencia y RFC emisor válido, pero deja de consultar USR_MOD_SUC o comparar SUC del usuario. Simulación/emisión exigen RfcEmisor en cabecera, sin inferirlo de DAT_SUC ni comparar con RFC actual de sucursal. CSD y cuenta propios, habilitación RFC/flujo, restricciones de pruebas y protección contra duplicidad/incertidumbre continúan. Permisos administrativos de CSD/correo y reglas de otros módulos sin cambios. Los criterios anteriores de bloqueo fiscal por sucursal quedan supersedidos sólo para este módulo. Acta de diagnóstico/intento: docs/modules/cfdi/QUADRUM_DF06_VF0007_20261014.md.

## Despliegue conjunto en Coolify — 2026-10-15

La reconstrucción de API + Flutter Web usa `deploy/coolify/production.compose.yaml`, `Dockerfile.production` y `build-production-image.sh`. API apunta explícitamente a IOELOCAL por la red privada Docker (`ioe-sql-standby:1433`, `DB_NAME=IOELOCAL`); FEDERADA permanece en instancia separada. Compose no administra SQL, publicaciones `1433/1434`, el respaldo/log shipping `.40`→`.234` ni SMB de CFDI `.234`. La fuente se prepara localmente y aún requiere commits coordinados, activación en ventana y UAT; ver `deploy/coolify/README.md`.


## Cancelación Quadrum sin listas de emisión (2026-10-29)

Corrección local autorizada: CancelacionService usa assertCancelacionQuadrum, que valida endpoint oficial y RFC sin depender de QUADRUM_PRODUCCION_HABILITADA, QUADRUM_RFC_HABILITADOS o QUADRUM_FLUJOS_HABILITADOS. La función compartida delega CANCELACION y conserva reglas para FACTURA/NC/REP. Siguen documento Quadrum verificable, cuenta/CSD individuales, JWT, motivo/confirmación y control fiscal/concurrencia. No añadir listas alternativas para emisores futuros. Documentación oficial/WSDL revisados; pruebas de contrato y cuentas simulan red/SQL. Notas de soporte retiradas por titular. Fuente local corregida no acredita despliegue ni cancelación real; seguir QCAN-02/QCAN-04 del expediente QUADRUM_CANCELACION_SEGUIMIENTO_20261029.md.

## Contrato horario compartido (2026-11-04)

Integración local SQL/API/Flutter: calendario comercial CDMX sin Z, auditoría UTC, guardia global de escrituras y migración por manifiesto. Reparación FCNC de NC300007708 aplicada en IOELOCAL; activación de código/TZ pendiente de mantenimiento conjunto. [Contrato, validación y secuencia](docs/CONTRATO_FECHAS_CDMX.md).

## Activación productiva CDMX completada (2026-11-05)

Contrato comercial y guardia global activos. CT/SQL/API/App operan CDMX; migración 75/89 aplicada, versiones coordinadas saludables y 34 muestras reales de medianoche correctas. Código experimental de créditos/entidades fiscales permanece desactivado en producción. [Acta, versiones y reversa](docs/ACTIVACION_CDMX_20261105.md).


## Tiempo de espera de sesión — preproducción (2026-12-08)

Tiempo de espera de sesión integrado en fuente local de preproducción: política Global, control de inactividad y sesiones vinculadas a JWT. Requiere esquema SQL correspondiente; paquete SQL incluido está restringido a IOEDESARROLLO. Validación integrada y migración del destino pendientes; no desplegar sin revisión y autorización correspondientes.


## Ventas: acceso y validación local (2026-12-11)

Ventas: todas las rutas requieren JWT y acceso efectivo MOD_VENTAS mediante MeService; AdminOnlyGuard conserva excepciones administrativas. Menú general conserva reglas previas. Alcance no admin, incluidos jefe de ventas y usuario 5001, usa USR_MOD_SUC y, sin asignaciones, USUARIO.SUC; Córdoba requiere DF04, DF14 y DF24 autorizadas. Guardado de proyección exige permisos backend de creación y actualización y sucursal autorizada; no admin no puede guardar configuración global sin sucursal. Pruebas locales con mocks y asignaciones DEV verificadas; UAT y migración pendientes.


## Ventas: permisos de operación (2026-12-11)

Ventas: lectura y exportación requieren módulo Front efectivo y alcance por sucursal. Guardado de proyección inserta o actualiza y exige `canCreate && canUpdate` efectivos para el par Front/Backend `MOD_VENTAS`; los flags se agregan desde grupos activos. `USR_MOD_SUC` controla sucursal por separado. El dato de roles 15011/4002 corresponde a snapshot DEV anterior, no revalidado al 2026-12-13. Tests focales 20/20 y build local pasan; DB actual, HTTP/JWT y UAT pendientes.

## Auth y usuarios — actualización local (2026-12-13)

El `AuditInterceptor` redacta claves sensibles del body case-insensitive antes de guardar metadata de mutaciones; incluye `currentPassword/newPassword`. Prueba unitaria focal y `npm run build` pasaron; persistencia DB no verificada. Alta/edición de usuario conserva la sincronización de cuentas CAJAS con `PV_OPV`; se retiró la cola `SYNC_BIOMETRIA` que consultaba `ATT_TIME_LOG` e insertaba en `COMANDOS_ADMS`. No hubo cambios de DB ni publicación.

## CRUD Front y sucursal — Conteos/Inventarios (2026-12-18)

`conteos`, `datcontctrl` y `datdetsvr` exigen banderas CRUD efectivas asociadas al Front `DAT_JAA_ALM` y validan alcance con `USR_MOD_SUC.DAT_JAA_ALM`; solo el grupo Front `0` explícito concede alcance total. GET requiere R, `upload-items` C, y acciones POST restantes U; `datcontctrl`/`datdetsvr` mapean GET/POST/PATCH/DELETE a R/C/U/D. `datestord` queda fuera de ese mapa: sus cinco rutas directas requieren `AdminOnlyGuard` y `ExplicitFrontTotalGuard`, bajo JWT. No hay caller Flutter local; si otro Front lo consume, crear/usar contrato contextual comprobado, sin relajar la ruta directa. Capturas (`DAT_CONT_CAPTURA`/`capturas`) se configuró aparte en IOEDESARROLLO: 2 permisos Front y 7 vínculos UMS; no se crearon grants de Inventarios. Producción y GitHub sin cambios.

## CRUD por mapa Front → Backend (2026-12-21)

Cada Front debe tener relación canónica en `src/modules/access/front-backend-catalog.ts`. `getEffectiveCrudPermissions` deniega Front sin mapa a usuarios no-total y deniega Backend fuera de su lista; no hay fallback exacto. Grupo Front `0` explícito conserva R/C/U/D total antes de validar el mapa. Para Front mapeados, cada bandera toma el máximo sobre todos sus Backends y grupos efectivos. `USR_MOD_SUC` es gate independiente. Todo Backend debe obedecer esas banderas; reglas de negocio adicionales pueden restringir estado/rol/acción, pero no fijar un techo CRUD por Front. En `datart`, cada ruta admite Front canónico del mapa: lectura exige R; POST/PATCH/DELETE y carga masiva verifican C/U/D según verbo, con sucursal de ese Front. Omitir `front` conserva default legacy `DAT_JAA_CAT`; no limita a ese Front a los consumidores contextuales.

## Administración de formas de pago DAT_FORM (2026-12-22)

`/dat-form/admin*` y las mutaciones legacy exigen identidad Admin o ACCESO_TOTAL y la bandera efectiva del verbo en `ADMIN_DAT_FORM/dat-form`. La API resuelve total y CRUD sobre la misma asignación. GET legacy `/dat-form` y `/dat-form/:idform` se conservan para compatibilidad/lectura histórica; PS/cotizaciones cargan dropdowns por `/dat-form/consulta/PV_CAJAS` con R contextual. Los grants de `PV_CAJAS` no sustituyen permisos del Front administrativo.

## Preproducción: modificación masiva DAT_ART

Corrección de UPC activada en IOEDESARROLLO y API local; UAT pendiente. Ver [contrato, pruebas y límites](docs/modules/inventarios/DAT_ART_MODIFICACION_MASIVA_UPC_20261222.md).
