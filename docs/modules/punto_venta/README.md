# Punto de venta (API)

Retiro parcial usa PV_CAJAS → retiros. Consulta y catálogo requieren R, alta R+C, edición de detalles, efectivo, cancelación y finalización R+U, quitar detalle R+D. La API valida la sede del operador frente al alcance efectivo y conserva OPV en los procedimientos. DAT_RET_CTR_SVR no almacena SUC, por lo que no certifica la sede histórica del retiro. Las 15 rutas de tablas datretctrsvr, datretdetsvr y datretdetefecsvr exigen ACCESO_TOTAL explícito. El mapa fuente de PV_CAJAS tiene 16 Backends; el snapshot SELECT-only DEV Ola259 confirma R/C/U/D en los grupos 2003, 4003 y 6003 para los 16. Se conservan las restricciones operativas y la consulta contextual de artículos.

> C01 retirado de master productivo el 2026-11-05; desarrollo preservado en feature/lealtad-c01-preservado-20261105. Fechas comerciales se presentan sin convertir zona del dispositivo.

- C01 corrección y UAT (2026-10-23): [contrato de conexión, aliases y errores seguros](LEALTAD_C01_DIAGNOSTICO_20261023.md). Reconsulta es GET sobre folio existente; cero movimientos. `RECOMPENSAS_API_URL` usa base HTTPS; admite sufijo `/api` sin duplicarlo.

## Créditos PS: integración SQL de desarrollo (2026-10-20)

`IOEDESARROLLO` contiene FCNPGOCRED, configuración empresa/sucursal y cierre con saldo exacto, regla de parcialidades y relación NDOC. **Fecha se fija sólo si NULL y queda permanente**, incluidas devoluciones parciales/totales y nueva liquidación. Histórico: 3,610 fechas, movimientos intactos. [SQL](../../../sql/2026-10-20_creditos_dev/README.md) y [consumidor API/Flutter](CREDITOS_CONFIG_DESARROLLO.md) integrados. Última corrección validada con 21 SQL y 11 de integración; baseline consumidor: build y 60 suites/312 unitarias. Retirada reconciliación para borrar/reemplazar fecha; UAT real pendiente, sin aplicar en IOELOCAL.

## Fecha de proceso de folios, MB51 y CFDI (2026-10-15)

La API genera fecha de folio CP/CA/VF y timestamps de cierre, staging/transmisión MB51 y control CFDI convirtiendo UTC a hora local de México. Las escrituras de relación ORD-ticket también convierten `PV_CTR_ORDS.FCNMOD` y `PV_TICKET_LOG.updated_at`. Conserva fechas explícitas/editables de negocio. Los scripts SQL deben aplicarse junto con la API; las filas históricas requieren whitelist y guardas propias.

Navega a otros README/AGENTS solo cuando la tarea lo requiera.

Enlaces relacionados:
- README principal de la API: `README.md`
- AGENTS de este módulo: `docs/modules/punto_venta/AGENTS.md`
- Otros módulos: `docs/modules/base_modulos/README.md`, `docs/modules/core_seguridad/README.md`, `docs/modules/ordenes_trabajo/README.md`

## Facturación: edición fiscal de cliente (2026-04-06)
- Endpoint involucrado: `PATCH /factclientshp/:id`.
- Regla backend: la edición fiscal conserva la `SUC` original de `FACT_CLIENT_SHP` (no se reasigna por contexto JWT).
- Corrección por folio (2026-07-30): la pantalla de validación usa `PATCH /facturacion/:idFol/cliente-fiscal`, autorizado por gestión `FACTURA` y limitado al cliente asociado a un folio `PENDIENTE`; mantenimiento general mantiene su filtro propio.

## Gestión de promociones y descuentos (2026-05-09)
- Módulo NestJS:
- `src/modules/promociones/promociones.module.ts`
- `src/modules/promociones/promociones.controller.ts`
- `src/modules/promociones/promociones.service.ts`
- `src/modules/promociones/dto/*`
- Endpoints:
- `GET /promociones`
- `GET /promociones/:idProm`
- `POST /promociones`
- `PATCH /promociones/:idProm`
- `DELETE /promociones/:idProm` (inactivación lógica por `EST=0`)
- `GET /promociones/:idProm/criterios`
- `POST /promociones/:idProm/criterios`
- `PATCH /promociones/criterios/:idCriterio`
- `DELETE /promociones/criterios/:idCriterio`
- `GET /promociones/:idProm/beneficios`
- `POST /promociones/:idProm/beneficios`
- `PATCH /promociones/beneficios/:idBeneficio`
- `DELETE /promociones/beneficios/:idBeneficio`
- `POST /promociones/evaluar/:idfol`
- `POST /promociones/aplicar/:idfol`
- `GET /promociones/aplicadas/:idfol`

Las tres rutas por folio admiten Caja (`PV_CAJAS → pvctrfolasvr`) o Gestión de Promociones (`PV_PROMO_GES → promociones`). Para evaluar o consultar se requiere R. Para aplicar se requiere R y U. Al menos uno de los dos módulos debe aportar todos los permisos requeridos y el acceso a la sucursal del folio real, incluso al consultar por folio inicial. Caja conserva su contrato de folios y no obtiene permisos para administrar reglas promocionales.

- Script SQL obligatorio:
- `sql/2026-05-09_promociones_descuentos_base.sql`
- alcance SQL:
- amplía `PROMO_CAB` con columnas de motor de descuentos (`TIPO_DESC`, `PRC_DESC`, `IMP_DESC`, `PRIORIDAD`, `COMBINABLE`, etc.).
- crea `PROMO_REGLA_CRITERIO`, `PROMO_REGLA_BENEFICIO`, `PROMO_TICKET_DESC_APLI`, `PROMO_TICKET_GRATIS_REL` y `PROMO_TICKET_GRATIS_DET`.
- crea `sp_promo_evaluar_folio` y `sp_promo_desc_aplicadas_folio`.
- regla de seguridad:
- Estado Ola99 (2026-12-19): CRUD de gestión usa `GRUPMOD_FRONT_PERM` mediante `AccessService.getEffectiveCrudPermissions(PV_PROMO_GES, promociones)`, con banderas por grupo Front y módulo Backend; no concede CRUD por allowlist de rol.
- Alcance por sucursal: asignaciones activas exactas `USR_MOD_SUC.MODULO=PV_PROMO_GES`; si no hay asignaciones, se permite solo la sucursal primaria validada en `DAT_SUC`. Acceso total requiere grupo Front 0 explícito. No existe bypass por creador; una fila multi-sucursal requiere autorización de todas sus sucursales.
- Borrado físico `/promociones/:idProm/hard` mantiene protección adicional AdminOnly. Evaluación/aplicación por folio e histórico quedan fuera de esta migración CRUD y requieren validar caller, actor y sucursal real.
- compatibilidad JWT (2026-05-26):
- `GET/PUT /promociones/:idProm/configuracion` tolera tokens legacy (`idusuario/userid`), y cuando falta `sub/idUsuario` resuelve `IDUSUARIO` por `username`.
- el acceso administrativo comparte `isAdminIdentity` con `AdminOnlyGuard` solo para borrado físico; el total de sucursales requiere grupo Front 0 explícito. La allowlist histórica `GESTION_ROLE_CODES` fue retirada de la gestión CRUD en Ola99; mantener gates de negocio/RIFA separados.
- evita `403 Usuario inválido para resolver sucursales`.
- catálogo clientes (2026-05-26):
- `GET /promociones/catalogos/clientes` entrega lista completa por sucursal consultando `FACT_CLIENT_SHP` con filtro `SUC=@suc` y `ESTATUS=0`; usa `IDC` como `CLIENTE` y deduplica por `CLIENTE` para evitar duplicados en selección de cliente del módulo.
- operación de aplicación actualiza `PV_TICKET_LOG.PVTAT` con importe neto tras descuento y deja trazabilidad por línea en `PROMO_TICKET_DESC_APLI`.

## Pago de Servicios PS (nuevo flujo 2026-03)

- Modulo NestJS:
- `src/modules/pagos-servicios/pagos-servicios.module.ts`
- `src/modules/pagos-servicios/pagos-servicios.controller.ts`
- `src/modules/pagos-servicios/pagos-servicios.service.ts`
- `src/modules/pagos-servicios/dto/*`
- Script SQL:
- `sql/sp_ps_module_create.sql` (crea/siembra `PV_DAT_PS`, `DAT_REF_GTO` y SPs `sp_ps_*`).
- `sql/2026-04-03_ps_cerrado_ps_estado.sql` (habilita estado `CERRADO_PS` para cierre operativo PS y migra folios legacy `TRANSMITIR` del módulo).
- Endpoints:
- `GET /ps/folios?suc&esta&search`
- `POST /ps/folios`
- `GET /ps/folios/:idFol`
- `PUT /ps/folios/:idFol/cliente`
- `POST /ps/folios/:idFol/ticket/service`
- `GET /ps/clientes/:client/adeudos`
- `GET /ps/clientes/:client/adeudos/:idFol/detalle`
- `POST /ps/folios/:idFol/ticket/reference/folio`
- `POST /ps/folios/:idFol/ticket/reference/gasto`
- `PUT /ps/folios/:idFol/ticket/pvta`
- `DELETE /ps/folios/:idFol/ticket/line`
- `POST /ps/folios/:idFol/procesar`
- `POST /ps/folios/:idFol/formas-pago`
- `DELETE /ps/folios/:idFol/formas-pago/:idF`
- `GET /ps/folios/:idFol/formas-pago/summary`
- `POST /ps/folios/:idFol/finalizar`
- `PATCH /pvctrfolasvr/:idfol` (consumido por UI PS para cambio de estado/salida del folio)
- Reglas de negocio relevantes:
- el ticket PS se inserta con `PVTA` nulo y su captura se realiza después de asignar referencia.
- el cliente del folio PS se cambia por `PUT /ps/folios/:idFol/cliente` y se bloquea cuando el ticket (`PV_TICKET_LOG`) ya tiene líneas.
- en detalle PS, el modal `Seleccione Cliente` usa `GET /factclientshp` + filtro por `SUC`; para admin multi-sucursal, backend debe exponer catálogo completo (sin forzar `user.suc`) para permitir selección en la sucursal activa del folio.
- edición de PVTA valida referencia (`ORD`) y límite de adeudo usando la misma fuente de adeudos de cliente (`DAT_CTRL_CTAS` + relación de `DAT_CAT_CTAS`), considerando el saldo disponible de la referencia en el ticket.
- `sp_ps_adeudos_cliente` resume adeudos de `DAT_CTRL_CTAS` agrupados por `CLIENT, IDFOL` con filtro `SUM(IMPT) <> 0` (alineado al query operativo de Access).
- al procesar tipo `DG/DC`, el folio guarda `IMPT` negativo pero no inserta formas de pago automáticas.
- todas las mutaciones del módulo registran `AUDIT_LOG` (`MODULO='pago-servicios'`).
- trazabilidad UI (app, 2026-03): en `/ps/:idFol/pago` el alta/eliminación de formas se mantiene en appstate local; no hay inserción DB hasta `POST /ps/folios/:idFol/finalizar`.
- trazabilidad UI (app, 2026-03): el modal PS de formas excluye `CREDITO` y `DEUDOR`; para formas no `EFECTIVO`, el valor `aut` se asigna reutilizando `ref_detalle_page.dart` de cotizaciones y queda en campo de solo lectura.
- trazabilidad UI (app, 2026-03): una forma distinta de `EFECTIVO` no puede superar el restante por pagar (`total - pagado`) antes de finalizar.
- trazabilidad UI (app, 2026-03): en detalle PS, `Procesar servicio` se movió al AppBar.
- trazabilidad UI (app, 2026-03): en detalle PS, servicios AD/AP/CR requieren cliente seleccionado (CLIEN != 1) y, si ESTA IN ('PAGADO','CERRADO_PS','TRANSMITIR'), el body queda bloqueado y solo queda disponible la navegación de salida.
- trazabilidad API (2026-03): `sp_ps_ticket_add_service` y capa Nest validan `AD/AP/CR` con cliente (`CLIEN > 1`) y devuelven `Seleccione Cliente` si no se cumple.
- trazabilidad API/UI (2026-03): `GET /ps/clientes/:client/adeudos/:idFol/detalle` devuelve todos los registros `DAT_CTRL_CTAS` del folio para mostrarlos en popup tabular desde detalle PS.
- trazabilidad UI (app, 2026-03): en pago PS, AppBar usa flecha mientras `ESTA != PAGADO`; en `PAGADO` cambia a candado para salida a `CERRADO_PS`. En panel PS, filas `PAGADO` navegan directo a `/ps/:idFol/pago`.
- compatibilidad PS (2026-04): backend/UI aceptan `TRANSMITIR` como estado cerrado legacy para folios históricos, pero el cierre operativo vigente de PS usa `CERRADO_PS`.
- trazabilidad UI (app, 2026-03): en impresión de ticket PS, si existen formas no `EFECTIVO`, la app agrega al final voucher `SOPORTE RECEPCION PAGO` por cada forma no efectivo usando datos de `FORMAS_JSON`, totales y contexto del folio.
- trazabilidad backend (2026-05-22): `sp_ps_pago_finalize` persiste `IMPD` por forma (`IMPP-IMPC`) en `PV_CTR_FOL_FORM(_SVR)`; evita duplicidad de importes cuando el pago PS usa múltiples comprobantes no-efectivo.
- trazabilidad operación/soporte (2026-05-22): script `sql/2026-05-22_ps_fix_comprobantes_duplicados_df01_20260520_vf_0061.sql` repara caso `DF01-20260520-VF-0061` y re-sincroniza resumen de entrega OPV.
- trazabilidad backend/BD (2026-07-24): `sp_ps_pago_finalize` calcula `IMPD` en variable por comprobante antes de insertar; `sql/2026-07-24_ps_fix_comprobantes_df01_20260723_vf_0022.sql` corrigió las dos formas de `DF01-20260723-VF-0022` y dejó entrega CHEQUE sin diferencia.
- trazabilidad UI (app, 2026-03): el voucher PS incluye espacio en blanco para firma y renglón `Firma cliente` después de `FCN`.
- trazabilidad UI (app, 2026-03): en PS, el voucher se imprime en un segundo PDF; al cerrar la vista previa del ticket principal, la app solicita confirmación y luego abre la vista previa del voucher.
- trazabilidad UI (app, 2026-03): se agrega línea de recorte entre `RESUMEN DE ORDS` y `ORDS`; `GRACIAS POR SU CONFIANZA` se imprime después de `RESUMEN DE ORDS` y antes del recorte hacia `ORDS`.
- trazabilidad UI (app, 2026-03): el ticket PS se homologó al formato de cotizaciones con bloques `DETALLE`, `TOTALES`, `FORMAS`, `TRANSACCION`, `RESUMEN DE ORDS`, `ORDS` (barcode `CODE39` + tabla `JOB/ESF/CIL/EJE`) y vouchers por forma no `EFECTIVO`.
- `sp_ps_pago_finalize`: toma lote JSON de formas, inserta `PV_CTR_FOL_FORM` (`IMPP/IMPC/IMPD/AUT`), registra movimientos por línea en `DAT_CTRL_CTAS` y actualiza `PV_CTR_FOL_ASVR.ESTA='PAGADO'`.
- política de fecha de finalización PS (2026-03): el cierre usa una fecha de proceso actual para `PV_CTR_FOL_FORM.FCN`, `PV_CTR_FOL_ASVR.FCNM` y fechas de movimientos en `DAT_CTRL_CTAS`.
- `sp_ps_pago_finalize`: `DAT_CTRL_CTAS.CLSD` se resuelve con `DAT_CMOV.CMOV` filtrando `RELACION=<UPC servicio>` y `TIPO='ABONO'` (si no existe mapeo, devuelve error y revierte transacción).
- el script PS crea/siembra `PV_TIPO_ESTA` (incluye `RELACION` para AD/AP/CR/DC/DG) para evitar error `Invalid object name 'dbo.PV_TIPO_ESTA'.`
- `sp_ps_adeudos_cliente` usa `@CLIENT BIGINT` y compara `TRY_CONVERT(BIGINT, CLIENT)` para IDs grandes de cliente.
- `sp_ps_adeudos_cliente` prioriza `DAT_CTRL_CTAS` agregando por `SUC/CLIENT/CTA/IDFOL` (alineado al query histórico de Access); `adeudosRes` se deriva de ese conjunto con `ADEUDO < 0`.
- Referencia de error corregido (2026-03-03): `POST /ps/folios/:idFol/ticket/reference/folio` devolvía `400` con `No existe DAT_CTRL_CTAS_RES para validar referencia de folio`; `sp_ps_ticket_set_reference_folio` se depuró para tomar/validar la referencia desde `DAT_CTRL_CTAS` del cliente seleccionado.
- Regla vigente (2026-03-03): `POST /ps/folios/:idFol/ticket/reference/folio` bloquea referencias duplicadas en el mismo ticket (`La referencia ya fue asignada a otra linea del ticket`).
- Regla origen PS (2026-03-21): la primera referencia ligada define `ORIGEN_AUT` del folio (`CA`/`VF`); si aún no hay referencias ligadas (`ORD`), se permite adoptar el origen del primer vínculo. Si ya existen referencias, se conserva el origen y se rechaza mezcla `CA`/`VF`.
- Corrección de cálculo (2026-03-30): `sp_ps_ticket_set_reference_folio` y `sp_ps_ticket_update_pvta` consolidan adeudo por `IDFOL/NDOC + RELACION`, sumando todas las filas del mismo concepto antes de validar; así se evita falso `400 La referencia seleccionada no tiene adeudo pendiente` cuando un folio reparte la misma relación en varias filas (por ejemplo, diferencias de taller). Cuando la relación es `CA` y se paga con cualquier forma distinta de `EFECTIVO`, el cierre ahora cambia el folio visible final a `VF` para reflejar la forma de pago usada; los orígenes `VF` ya existentes mantienen su folio correspondiente.
- Regla AD/AP/CR (2026-03-03): en `sp_ps_ticket_update_pvta`, para servicios de adeudo (`AD`,`AP`,`CR`) el `PVTA` por línea no puede exceder la deuda del folio referenciado y además se valida saldo acumulado por `ORD` considerando las tres claves (`AD/AP/CR`) del mismo ticket.
- Referencia de integración (2026-03-03): el cierre PS dejó de depender de `PV_CTR_FOL_FORMTMP`; el flujo definitivo persiste en `PV_CTR_FOL_FORM` al finalizar.
- Tabla ticket oficial PS: `PV_TICKET_LOG` (no `PV_TICKET_LOG_SVR`).
- Referencia de error corregido (2026-03-03): `GET /ps/folios/:idFol` devolvía `400` con `Invalid object name 'dbo.PV_TICKET_LOG_SVR'.`; se normalizó SQL/SPs/auditoría para usar exclusivamente `dbo.PV_TICKET_LOG`.

### CRUD y sucursales (Ola116, 2026-12-20)

- Todas las rutas `/ps` exigen R y su bandera operativa del Front `PV_CAJAS`/Backend `pagos-servicios`: C crea folio; U edita/procesa/finaliza/anula/cierra; D quita línea de borrador y borra forma persistida. Las reglas de estado y sucursal siguen activas.
- `getUserBranchScope('PV_CAJAS')` aplica sucursales asignadas; solo si no hay asignaciones permite SUC propia válida. Consultas y vínculos AD/AP/CR validan también sucursal de origen; referencias ausentes/ambiguas se deniegan.
- El `POST /pvctrfolasvr` compartido con cotizaciones rechaza AUT PS. Crear folio PS debe usar `POST /ps/folios` para no evadir CRUD o sucursal. Cotizaciones CA por ruta genérica permanecen permitidas.
- El snapshot SELECT-only DEV Ola259 confirma R/C/U/D para los 16 Backends mapeados de `PV_CAJAS` en los grupos 2003/4003/6003. Cada ruta conserva su operación exigida, restricciones de negocio y scope UMS/sucursal; rutas directas separadas siguen total-only. Reimpresión consume lectura PS para sucursal/resumen y conserva dependencia de R.

## Retiros parciales (nuevo flujo 2026-03)

- Modulo NestJS:
- `src/modules/retiros/retiros.module.ts`
- `src/modules/retiros/retiros.controller.ts`
- `src/modules/retiros/retiros-catalogos.controller.ts`
- `src/modules/retiros/retiros.service.ts`
- `src/modules/retiros/dto/*`
- Script SQL:
- `sql/sp_retiros_module_create.sql`
- Entidades/tablas de negocio:
- `DAT_RET_CTR_SVR` (cabecera: `IDRET`, `TER`, `OPV`, `FCNR`, `IMPR`, `ESTA`)
- `DAT_RET_DET_SVR` (detalle de formas: `ID`, `IDRET`, `FORMA`, `IMPF`)
- `DAT_RET_DET_EFEC_SVR` (denominaciones efectivo: `ID`, `IDFOR`, `DENO`, `CTDA`, `TOTAL`)
- View de formas:
- `VW_PV_FORM_TIPOTRAN_DISTINCT` (deduplica `PV_FORM_TIPOTRAN` usando `MIN(BLOQ)` por `FORM+TIPOTRAN`)
- Endpoints:
- `POST /retiros` (crea retiro con `ESTA='ABIERTO'`, `OPV`/`TER` de sesión)
- `GET /retiros/today` (lista retiros del día por `OPV`)
- `GET /retiros/:idret` (cabecera + detalles + efectivo consolidado)
- `POST /retiros/:idret/detalles` (agrega forma; `EFECTIVO` inicializa denominaciones)
- `PUT /retiros/detalles/:idfor/efectivo` (actualiza denominaciones single o batch)
- `DELETE /retiros/detalles/:idfor` (elimina detalle; efectivo asociado por cascade)
- `POST /retiros/:idret/finalize` (valida detalles/importe y fija `ESTA='FINALIZADO'`)
- `POST /retiros/:idret/cancel` (cancelación lógica solo en estado `ABIERTO`)
- `GET /catalogos/formas-retiro` (catálogo de formas para UI)
- Reglas de negocio:
- solo puede existir 1 retiro `ABIERTO` por día para la combinación `OPV+TER`.
- formas no `EFECTIVO` exigen `IMPF > 0`.
- en `EFECTIVO`, `IMPF` se recalcula como `SUM(TOTAL)` de denominaciones.
- no se permite finalizar sin detalles ni con total `<= 0`.
- auditoría explícita de mutaciones (`POST/PUT/DELETE`) en `AUDIT_LOG` con `MODULO='retiros'`.

## Fecha de negocio de retiros y entrega OPV (2026-10-16)

- `DAT_RET_CTR_SVR.FCNR` permanece como UTC. Listado, unicidad diaria, resumen, efectivo, cierre y reportes Caja convierten los límites del día `Central Standard Time (Mexico)` a UTC y filtran con `FCNR >= inicioUtc AND FCNR < finUtc`.
- Al generar movimientos de ajuste/reversa en `DAT_CTR_DOC.FCND` y `DAT_CTRL_CTAS.FCND`, `sp_cg_cerrar_entrega_opv` y `sp_cg_reactivar_entrega_opv` usan hora local de México derivada de UTC.
- Los rangos de ventas (`PV_CTR_FOL_ASVR.FCNM`) permanecen en hora local. Esta corrección no reescribe timestamps ni importes históricos.
- Migración SQL guarded: `sql/2026-10-16_retiros_caja_fecha_mexico.sql`; fuente integrada, aplicación en `.40` pendiente de autorización específica. Al resincronizar una entrega abierta, conservarla `ABIERTA` para conciliar cualquier diferencia antes del cierre.

## Estado de Cajón OPV (nuevo flujo 2026-03)

- Módulo NestJS:
  - `src/modules/cajon-estado/cajon-estado.module.ts`
  - `src/modules/cajon-estado/cajon-estado.controller.ts`
  - `src/modules/cajon-estado/cajon-estado.service.ts`
  - `src/modules/cajon-estado/cajon-estado-session.store.ts`
  - `src/modules/cajon-estado/guards/cajon-estado-supervisor.guard.ts`
- Endpoints:
  - `POST /cajon-estado/autorizar`
  - `GET /cajon-estado/resumen?fecha=YYYY-MM-DD`
- Reglas de negocio:
  - `IMPT` suma `PV_CTR_FOL_FORM.IMPD` por forma con `JOIN` a `PV_CTR_FOL_ASVR`, filtrando `OPVM` del usuario y rango diario de `FCNM` (`>= fecha` y `< fecha+1`), sin filtro de estatus.
  - `IMPR` suma `DAT_RET_DET_SVR.IMPF` por forma con cabecera `DAT_RET_CTR_SVR.ESTA='FINALIZADO'` y rango diario de `FCNR`.
  - `IMPE` se devuelve `NULL`.
  - `DIFD = IMPT - IMPR`.
  - la autorización de supervisor no usa vencimiento por tiempo en API; la app exige reautorización al reingresar a la pantalla.
- SQL:
  - `sql/sp_cajon_estado_resumen.sql` crea/actualiza `dbo.sp_cajon_estado_resumen` e índices de soporte.

## Alta de cotizacion desde panel (integracion app)

- Flujo frontend: confirmacion de alta y luego modal de busqueda/seleccion de cliente por sucursal del usuario.
- Endpoints usados por la app:
- `GET /factclientshp?suc=<SUC>` (listado de clientes de la sucursal activa del panel).
- compat admin multi-sucursal (2026-03-21): `FactClientShpService.isAdmin` reconoce `username='ADMIN'` y/o `ADMIN_ROLE_IDS`/`ADMIN_NIVELES`; evita limitar `GET /factclientshp` a `user.suc` cuando admin selecciona otra sucursal en paneles PV.
- `POST /pvctrfolasvr/auto` (creacion de folio `CP`; admite `SUC/OPV` opcionales para admin y valida que no-admin no creen fuera de su contexto JWT).
- `PATCH /pvctrfolasvr/:idfol` (asignacion de `CLIEN` al folio creado).
- Correccion backend (2026-02): `PV_CTR_FOL_ASVR.CLIEN` se mapea como `float` en TypeORM para evitar `500 EPARAM` cuando el cliente excede el rango `int32`.
- Compatibilidad facturación (2026-03): `FAC_SVR_SHAP.CLIEN` se ajusta a `FLOAT` para alinearlo con `PV_CTR_FOL_ASVR.CLIEN` y permitir IDs grandes (ej. `10460540001`) sin truncamiento/overflow.
- Ajuste de contrato backward-compatible: `POST /pvctrfolasvr/auto` mantiene el payload anterior y agrega `SUC/OPV` opcionales.

## Recompensas C01: participación de cliente en cotizaciones

- Después de crear el folio y asignar `CLIEN`, IOE consulta `GET /pv/cotizaciones/:idfol/lealtad/participacion`.
- La API resuelve `CLIEN` y `SUC` desde `PV_CTR_FOL_ASVR`, valida permiso de sucursal y que el cliente pertenezca a `FACT_CLIENT_SHP` de esa sucursal; no confía en un IDC enviado directamente por Flutter.
- IOE llama desde backend `GET /api/mercader/fidelidad/cliente/:idc` del sistema de recompensas. FEDERADA se consulta sólo dentro de ese sistema.
- El login externo actual entrega JWT de 8 horas en JSON si recibe `X-Client-Platform: android`; el adaptador lo solicita con `/api/auth/login`, lo conserva en memoria con margen de renovación y reintenta una vez si recibe 401. No comparte JWT ni secretos de IOE.
- Variables privadas del backend: `RECOMPENSAS_API_URL` (base del servicio, sin sufijo `/api`), `RECOMPENSAS_API_USERNAME` y `RECOMPENSAS_API_PASSWORD`. Requieren cuenta técnica autorizada del sistema de recompensas; no se agregan al frontend ni a `.env` de fuente.
- C01 devuelve únicamente participa/no participa. No expone saldo, autoriza gasto ni genera movimientos. C02 ampliará la misma respuesta API para mostrar saldo.
- Si URL, cuenta o API no están disponibles, Flutter informa estado sin confirmar y conserva la cotización creada; fallo nunca se interpreta como no participante.
- El código fuente del contrato existe, pero HTTP/autenticación real requieren credenciales y UAT del ambiente de recompensas. No se modificó `Pagina-Web` ni FEDERADA.

## Edicion de precio PV en detalle de cotizacion

- Endpoint:
- `PATCH /pvticketlog/:id/precio`
- `POST /pvticketlog/precio/authorize`
- Payload:
- `PVTA` (requerido), `AUTH_PASSWORD` (requerido solo si solicitante no es `SUPERPV`).
- Reglas:
- usuario con rol `SUPERPV` puede autorizar su propio cambio de precio.
- usuario sin rol `SUPERPV` debe proveer contraseña valida de un usuario activo `SUPERPV`.
- Compatibilidad frontend (2026-03): el cliente puede intentar `PATCH /pvticketlog/:id/precio` sin `AUTH_PASSWORD`; si el solicitante no es `SUPERPV`, backend responde `403` para solicitar autorización y reintentar con `AUTH_PASSWORD`.
- Si la contraseña no coincide con un `SUPERPV` activo, backend rechaza la autorización y no se aplica el cambio de precio.
- Seguridad:
- `PATCH /pvticketlog/:id` no acepta cambios de `PVTA`; cualquier cambio de precio debe pasar por `PATCH /pvticketlog/:id/precio`.
- Actualizaciones:
- `PV_TICKET_LOG.PVTA` = nuevo precio
- `PV_TICKET_LOG.PVTAT` = `CTD * PVTA` recalculado
- `PV_TICKET_LOG.updated_at` = fecha actual
- Cotizaciones precio manual vs promoción (2026-05-23):
- al actualizar por `PATCH /pvticketlog/:id/precio`, backend conserva `PVTA` manual y limpia trazabilidad/marcadores de promoción de la línea (sin relanzar cálculo promo sobre ese renglón).
- optimización SQL recomendada para evaluación por línea: `sql/2026-05-23_pv_promociones_linea_indexes.sql`.
- Cotizaciones ORD vs precio manual (2026-05-23):
- al persistir asignación/liberación de `ORD` mediante `PATCH /pvticketlog/:id`, backend no reaplica promoción de la línea ni revierte `PVTA` manual; solo se reaplica promo cuando cambian `IDFOL/ART/UPC/CTD`.
- Auditoria:
- inserta registro especifico en `AUDIT_LOG` con `ACTION='PVTA_OVERRIDE'`, entidad `PV_TICKET_LOG`, id renglón y metadata de antes/despues + autorizador.
- `AUDIT_LOG.IDUSUARIO` se guarda con el `IDUSUARIO` del `SUPERPV` que validó la contraseña (o el propio supervisor cuando aplica autorización directa).

## Cierre de cotizacion PV (nuevo flujo)

- Endpoint principal:
- `POST /pv/cotizaciones/:idfol/cierre`
- Endpoints auxiliares:
- `GET /pv/cotizaciones/:idfol/cierre/context`
- `POST /pv/cotizaciones/:idfol/cierre/preview`
- `GET /pv/cotizaciones/:idfol/cierre/print-preview`
- `GET /pv/refdetalle?idfol=:idfol&tipo=:tipo`
- `POST /pv/refdetalle/crear`
- `POST /pv/refdetalle/asignar`
- `DELETE /pv/refdetalle/:idref`
- Integracion frontend (`ioe_app`):
- flujo de pago reorganizado en `lib/features/modulos/punto_venta/cotizaciones/pago/*`.
- se retiro la visualizacion del bloque "Contexto del folio" en la pantalla de pago (sin cambios en API).
- trazabilidad UI: en cierre `CA`, el selector de formas en app permite `EFECTIVO` o `CREDITO`.
- trazabilidad UI: el campo `aut` (Autorizacion / referencia) y boton `Generar/Asignar referencia` se muestran en app para `TARJETA`, `CHEQUE`, `TRANSFERENCIA` y `DEPOSITO 3RO`.
- trazabilidad UI: la referencia se crea/asigna en `REF_DETALLE` y se retorna `IDREF` al formulario de pago.
- trazabilidad UI (2026-10-08): el modal acepta importe canónico (`4537.92`) o agrupación válida (`4,537.92`) y normaliza antes de invocar API; payload numérico y validación backend permanecen sin cambios.
- trazabilidad UI tecnica: app corrigio id temporal de formas para Flutter Web usando `nextInt(0x100000000)`; no cambia API.
- trazabilidad UI: app bloquea cambio de `tipotran` (`CA`/`VF`) cuando ya hay formas capturadas; no cambia endpoints ni payload.
- trazabilidad UI: `RQFAC` fue movido al AppBar y los totales de cotizacion/formas se presentan en un solo card en app; no cambia API.
- trazabilidad UI: app oculto `IVA integrado sucursal` en el resumen y recalcula preview al reingresar a pago; no cambia endpoints ni payload.
- trazabilidad UI: app guarda `RQFAC` en `PV_CTR_FOL_ASVR.REQF` al cambiar switch mediante `PATCH /pvctrfolasvr/:idfol`; no agrega endpoint nuevo.
- trazabilidad API/UI: al finalizar cierre, app permanece en pantalla de pago y habilita boton `Imprimir ticket`; al presionarlo consulta `GET /pv/cotizaciones/:idfol/cierre/print-preview` para abrir vista previa PDF.
- trazabilidad API/UI: cuando el folio vuelve desde panel en estado `PAGADO/MB51PROCES`, la UI reusa `GET /pv/cotizaciones/:idfol/cierre/print-preview` para rehidratar formas persistidas y mostrar `Pagos/Faltante/Cambio` correctos.
- trazabilidad UI (app, 2026-03): en ticket de cotización, si hay formas no `EFECTIVO`, la impresión agrega voucher `SOPORTE RECEPCION PAGO` por cada forma no efectivo.
- trazabilidad UI (app, 2026-03): el voucher de cotización incluye espacio en blanco para firma y renglón `Firma cliente` después de `FCN`.
- trazabilidad UI (app, 2026-03): en cotizaciones, la app imprime vouchers en un segundo PDF; al cerrar la vista previa del ticket principal solicita confirmación y luego abre la vista previa del voucher (sin cambios de endpoints/payload).
- trazabilidad UI (app, 2026-03): se agrega línea de recorte entre `RESUMEN DE ORDS` y `ORDS`; `GRACIAS POR SU CONFIANZA` se imprime después de `RESUMEN DE ORDS` y antes del recorte hacia `ORDS`.
- trazabilidad UI: app realiza prevalidacion de referencias no usadas (`GET /pv/refdetalle`) antes de cerrar; backend sigue validando de forma autoritativa.
- trazabilidad UI: si esa prevalidacion detecta referencias sin uso, app redirige a `.../cotizaciones/:idfol/ref-detalle` con la referencia detectada para gestionarla antes de reintentar cierre.
- trazabilidad UI tecnica: app migro seleccion con `RadioGroup` (cliente/referencias) para resolver deprecaciones Flutter 3.32; sin cambios de endpoints/payload.
- trazabilidad UI: cuando `tipotran=CA`, app fuerza `rqfac=false` y persiste `REQF=0` en `PV_CTR_FOL_ASVR` previo al preview; sin cambios de contrato API.
- trazabilidad API/UI: al finalizar cierre, backend persiste `PV_CTR_FOL_ASVR.ESTA='PAGADO'` y app mantiene la pantalla de pago para impresion/confirmacion de salida.
- trazabilidad UI: en estado `PAGADO`, app cambia el boton regresar a icono candado y al presionarlo ejecuta `PATCH /pvctrfolasvr/:idfol` para mover el folio a `ESTA='MB51PROCES'` y volver al panel.
- trazabilidad UI: desde panel, filas en `ESTA='PAGADO'` abren directo la vista de pago para completar salida/transmision.
- trazabilidad UI: el panel incluye estados `PENDIENTE`, `EDITANDO` y `PAGADO` con filtro por `ESTA` (sin depender de `AUT`); `MB51PROCES` se usa en la salida operativa y no aparece en el listado.
- trazabilidad UI: en `DetalleCotPage` se ocultan en AppBar los campos `IDFOLINICIAL`, `AUT`, `ESTA` y `ORIGEN_AUT`; la API mantiene los mismos datos y contrato.
- Body de cierre:
- `{ suc, tipotran: 'CA'|'VF', rqfac, idopv, formas:[{ form, impp, aut? }] }`
- Procesamiento transaccional:
- `POST /pv/cotizaciones/:idfol/cierre` ejecuta el SP `dbo.sp_pv_cotizacion_cerrar`.
- `dbo.sp_pv_next_visible_folio` reserva consecutivos en `DAT_FOLIOS_CONSEC` y normaliza la nomenclatura visible `SUC-YYYYMMDD-CP|CA|VF-####`.
- `dbo.sp_pvctrfolasvr_create` genera el folio inicial `CP` con esa nomenclatura y fija `IDFOLINICIAL = IDFOL`.
- Script fuente obligatorio: `sql/sp_pv_cotizacion_cerrar_create.sql`.
- Script de esquema de formas de pago: `sql/DAT_FORM_schema_alter.sql` (`IDFORM` identity PK + `ESTADO` activo/inactivo).
- Si el SP no existe en la BD, el endpoint responde `409` indicando instalar ese script.
- El service no abre una transaccion TypeORM alrededor del SP para evitar abortos `EABORT` por doble transaccion; la atomicidad queda en el SP.
- Los errores SQL de validacion del SP se retornan como `400/409` con mensaje legible (no `500` generico).
- Tablas y campos que actualiza:
- `PV_CTR_FOL_ASVR`: `ESTA='PAGADO'` al finalizar cierre (`MB51PROCES` se aplica después en `PATCH` desde frontend al salir), `IMPT=TOTAL`, `AUT='CA'|'VF'` (y `REQF`/campo equivalente si existe).
- transmisión MB51/stock (2026-03): al finalizar cierre de cotización, backend ejecuta `dbo.sp_mb51_transmitir_folio` para insertar renglones en `DAT_MB51` y ajustar `DAT_ART.STOCK` por resumen de `ART+SUC`; el estado del folio se mantiene en `PAGADO`.
- compatibilidad de homologación MB51 (2026-04): para ambientes con trigger legacy que convierte `MB51PROCES` a `TRANSMITIR`, ejecutar `sql/2026-04-03_mb51proceso_homologacion.sql` para conservar `MB51PROCES` como estado operativo de salida.
- en `CP -> CA/VF`, `sp_pv_cotizacion_cerrar` genera nuevo `IDFOL` visible, conserva `IDFOLINICIAL` y religa `PV_TICKET_LOG`, `PV_CTR_ORDS` y `REF_DETALLE` al folio final dentro de la misma transacción.
- en `CP -> CA/VF`, el cierre también sincroniza `PV_CTR_ORDS.RQFAC` con el `REQF/RQFAC` efectivo del folio final al mover la ORD a `ESTATUS=2`.
- `PV_CTR_FOL_FORM_SVR` (fallback `PV_CTR_FOL_FORM`): insercion transaccional de formas definitivas (`IDF`, `IDFOL`, `FORM`, `IMPP`, `AUT`, ...). En `CREDITO/DEUDOR` guarda `AUT=IDFOL`. `IMPD` se persiste por forma aplicada (`IMPP-IMPC`; en no-efectivo coincide con `IMPP`).
- Correccion de importe cobrado (2026-07-22): cierre visible y ruta fallback calculan `IMPD=IMPP-IMPC`; evita reportar total del folio en forma EFECTIVO y duplicar movimientos. Reparacion puntual: `sql/2026-07-22_pv_reparar_df01_20260721_ca_0027.sql`.
- cambio de forma de pago (2026-06-26): `GET /formas-pago/cambios/today` acepta `suc/opv` solo para admin; `PUT /formas-pago/cambios/:idf` deja operar filas de otro OPV bajo contexto admin + `SUPERPV`, y la UI expone filtros `Sucursal` -> `OPV`.
- `TARJETA CREDITO` se guarda en `DAT_FORM` con `ASPEL=4`; en cierre VF con factura queda como forma no efectivo, requiere referencia y sincroniza `FormaPagoSAT='04'`.
- sincronización facturación VF (2026-03): en cierre `tipotran='VF'`, `sp_pv_cotizacion_cerrar` exige e invoca `dbo.sp_fact_sync_folio_vf` dentro de la misma transacción para upsert de cabecera `FAC_SVR_SHAP` y rebuild de detalle `FACT_TICKET_SHP` del folio final; el flujo de cambio de forma de pago reintenta con `FORCE=1` antes de fallar si la primera sincronización no aplica.
- regla de elegibilidad facturación VF (2026-03): solo se sincronizan folios con `AUT='VF'` y `REQF=1`; si un folio no cumple, se limpia su cabecera/detalle en `FAC_SVR_SHAP`/`FACT_TICKET_SHP`.
- regla `Tipofact` en sincronización VF (2026-03): si el folio tiene alguna forma `CREDITO` en `PV_CTR_FOL_FORM(_SVR)`, se persiste `FAC_SVR_SHAP.Tipofact='CREDITO'`; en caso contrario queda `INDIVIDUAL`.
- política de fecha de finalización cotización (2026-03): `sp_pv_cotizacion_cerrar` aplica fecha de proceso actual al insertar formas (`FCN`), al actualizar cabecera (`FCNM`) y al generar movimientos contables por `CREDITO/DEUDOR` (`DAT_CTR_DOC`/`DAT_CTRL_CTAS`).
- `PV_CTR_ORDS`: actualizacion de `ESTATUS=2` para las ordenes del `IDFOL` al cerrar.
- Tablas para calculo/validacion:
- `PV_TICKET_LOG` (`SUM(CTD * PVTA)`), `DAT_SUC` (`IVA_INTEGRADO`), `FACT_CLIENT_SHP` y `DAT_CTRL_CTAS` (credito).
- `REF_DETALLE` para validar referencias (`IDREF`, `IDFOL`, `TIPO`, `ESTATUS`, `RfcEmisor`, `IMPT`).
- `DAT_CTRL_CTAS` en `CREDITO/DEUDOR`: inserta cargo con `CMOV=602`, `CTA='101001002'`, `CLIENT`, `IDFOL`, `NDOC`, `IMPT` negativo.
- Compatibilidad de esquema en `DAT_CTRL_CTAS`: si no existe `CMOV` usa `CLSD`; ademas llena `FCND` y `RTXT` cuando esas columnas existen.
- Validacion de credito: disponible = `FACT_CLIENT_SHP.L_CRED - MAX(-SUM(DAT_CTRL_CTAS.IMPT), 0)` (misma `CTA` y `CLIENT`; cargos negativos consumen crédito y abonos positivos lo liberan).
- `CREDITO` y `DEUDOR` no se pueden combinar con otras formas de pago en el mismo cierre.
- `NDOC` se genera concurrente en transaccion (sin `DCount`) con base `N6000001+`.
- compatibilidad SQL: para obtener maximo `NDOC` en cierre se valida existencia de columna con `COL_LENGTH` + SQL dinamico, evitando errores `Invalid column name 'NDOC'` en variantes de esquema.
- El cierre exige `REF_DETALLE.ESTATUS='PROCESADO'` en formas no efectivo con referencia y rechaza referencias sobrantes sin usar.
- En validación secuencial por orden de captura, cada forma no `EFECTIVO` no puede exceder el pendiente acumulado; solo `EFECTIVO` puede exceder para generar cambio.
- El cierre rechaza pagos que excedan el total (`sum(formas.impp) > total`) cuando no existe `EFECTIVO`; con `EFECTIVO` se permite excedente para cambio.
- La operacion es transaccional con rollback completo; no permite cierres parciales.
- Cotizaciones con ORD relacionada (2026-06-26): el cierre calcula `totalBase` sumando todos los renglones capturados en `PV_TICKET_LOG`; los contramovimientos tecnicos (`CTD < 0` con `TICKET_REL`) cancelan importes y permiten cerrar/imprimir ticket en cero sin formas de pago.
- Preview de impresion (`GET /pv/cotizaciones/:idfol/cierre/print-preview`):
- arma un payload de 5 bloques para PDF: cabecera (`DAT_SUC`), detalle ticket (`PV_TICKET_LOG`), totales/formas/cambio (`PV_CTR_FOL_FORM_SVR` fallback `PV_CTR_FOL_FORM`), pie transaccional (`PV_CTR_FOL_ASVR` + `PV_OPV` + `FACT_CLIENT_SHP`) y ORDs con detalle (`PV_CTR_ORDS` + `PV_CTR_ORDS_DET`) por `IDFOL`.
- trazabilidad UI de impresion: la app renderiza tickets 58/80 sin encabezado repetitivo (`COTIZACION FINALIZADA`) ni `IDFOL` superior.
- trazabilidad UI de impresion: la app aplica margen izquierdo fijo de `2mm` en ambos anchos de ticket.
- trazabilidad UI de impresion: cuando el cierre es `CA`, la app omite subtotal/IVA/total final/pagos/faltante/cambio y oculta `FORMAS`; mantiene TRANSACCION y ORDs.
- trazabilidad UI de impresion: en bloque ORDs, la app imprime `ORD` y `UPC`, agrega descripcion + `TIPO`, codigo de barras `CODE39` por ORD y una tabla con bordes (`JOB/ESF/CIL/EJE`) desde `PV_CTR_ORDS_DET`; omite `EST` y `ART` en cabecera ORD.
- trazabilidad UI de impresion: en la tabla ORD las celdas vacias se muestran sin guiones.
- trazabilidad UI de impresion: se imprime un bloque `RESUMEN DE ORDS` entre `TRANSACCION` y `ORDS` con `ORD`, descripcion y `UPC`.
- trazabilidad UI de impresion: en `DETALLE` se agrega `UPC` por producto y alternancia de fondo gris/blanco por renglon.
- trazabilidad UI de impresion: al iniciar cada bloque `ORD` se imprime linea de recorte con icono para separacion por orden.
- trazabilidad UI de impresion: frontend calcula altura dinamica del ticket segun contenido para minimizar hojas vacias y mantener multihoja solo cuando es necesario.
- trazabilidad UI de impresion: frontend renderiza `MultiPage` con margen izquierdo explicito de `2mm` para 58/80, evitando contenido pegado al borde.
- trazabilidad UI de impresion: se recalibra la altura dinamica en 80mm con estimacion mas conservadora (lineas/tablas/buffer por ORDs) para evitar hoja extra; en 58mm no se altera la logica actual.

## Devoluciones PV (nuevo flujo)

- Endpoints:
- `GET /pv/devoluciones`
- `POST /pv/devoluciones/crear`
- `GET /pv/devoluciones/:idfolDev/detalle`
- `POST /pv/devoluciones/:idfolDev/devolver-todo`
- `PATCH /pv/devoluciones/:idfolDev/lineas/:lineId`
- `POST /pv/devoluciones/:idfolDev/detalle/preparar`
- `POST /pv/devoluciones/:idfolDev/pago/preview`
- `POST /pv/devoluciones/:idfolDev/pago/finalizar`
- `GET /pv/devoluciones/:idfolDev/print-preview`
- Reglas de negocio:
- creación con permiso CRUD normal del operador y contraseña de una cuenta activa `SUPERPV`; la API valida la contraseña solo contra esos supervisores y no exige `SUPERPV` al usuario del JWT. Si ninguna contraseña coincide, responde `401`.
- creación devolución (2026-03): `sp_pvctrfolasvr_create` se ejecuta fuera de transacción TypeORM y la transacción local inicia después del `EXEC` para evitar desbalance `@@TRANCOUNT` (`Previous count = 1, current count = 0`).
- creación devolución (2026-03): si `sp_pvctrfolasvr_create` falla por duplicado `PK_CTR_FOL`, API ejecuta fallback con `sp_getapplock` y secuencia incremental (`WHILE EXISTS`) para insertar un folio único.
- folio origen permitido solo para `AUT in ('VF','CA','APF')`.
- bloqueo por facturación usando `FAC_SVR_SHAP`: si `ESTATUS='FACTURADO'`, responde `409`.
- bloqueo ORD configurable: `ESTSEGU >= PV_DEV_ORD_BLOCK_THRESHOLD` (default `5`).
- en detalle solo se edita `CTDD`; para líneas con ORD no bloqueante se exige devolución completa (`CTDD == CTD`).
- `devolver-todo` aplica `CTDD=DIFD` y omite (null) líneas bloqueadas por ORD.
- `detalle/preparar` valida selección e inserta en `PV_TICKET_LOG` del folio devolución solo artículos con `CTDD>0`.
- fecha de proceso (2026-10-15): preparación y finalización derivan la hora de `SYSUTCDATETIME()` con `AT TIME ZONE 'Central Standard Time (Mexico)'`; no dependen del TZ del contenedor SQL. `PV_DEV_PREPARE_ERROR` registra tras rollback folio, sucursal, etapa, estado y tipo de error; solo incluye mensaje para conflictos de negocio y no guarda body.
- trazabilidad UI (app, 2026-03): en `/punto-venta/devoluciones/:idfolDev/detalle`, `Ir a pago` se movió al `AppBar` con icono de caja (`Icons.point_of_sale`) y dejó de mostrarse en los botones del body.
- trazabilidad UI (app, 2026-03): en la tarjeta de contexto de detalle devolución se ocultaron `AUT dev`, `AUT origen` y `Estado` (sin cambios de API).
- preview reutiliza reglas de IVA del cierre (`DAT_SUC.IVA_INTEGRADO`, `REQF`, tipotran del origen) y sugiere formas.
- trazabilidad UI (app): en pago de devolución `RQFAC` se muestra como dato derivado del origen (solo lectura en frontend, sin override manual del switch).
- trazabilidad UI (app, 2026-03): en `/punto-venta/devoluciones/:idfolDev/pago`, la tarjeta de contexto oculta `AUT dev`, `AUT origen`, `Tipo` y `Líneas seleccionadas` (sin cambios de API).
- trazabilidad UI (app): en pago de devolución no se permite agregar, editar ni eliminar formas en la pantalla.
- trazabilidad UI (app, 2026-03-10): en pago devolución, frontend rehidrata siempre `formas` desde `preview.formasSugeridas` (origen) para devolver por mismo concepto en no-efectivo y preservar `aut/ref` para el cierre backend.
- trazabilidad UI (app): cuando la devolución queda en `PAGADO`, app muestra candado de salida y al presionarlo manda `PATCH /pvctrfolasvr/:idfol` con `ESTA='MB51PROCES'`.
- `GET /pv/devoluciones` devuelve solo folios en `ESTA IN ('PENDIENTE','EDITANDO','PAGADO')` para filtros por `OPV` y por `OPVM`; `MB51PROCES` se conserva para la salida operativa, no para el panel, pero los administradores pueden enviar `suc` y `opv` arbitrarios (dentro de las autorizaciones) para revisar otras sucursales/usuarios.
- trazabilidad UI (app): desde panel, devoluciones en `PAGADO` abren directo la vista de pago.
- trazabilidad UI (app, 2026-03): desde panel, devoluciones no `PAGADO` con selección previa (`linesSelected > 0` o alguna línea con `CTDD > 0` detectada en `GET /pv/devoluciones/:idfolDev/detalle`) abren directo la vista `/detalle`; sin selección previa, abren la vista de selección de artículos.
- trazabilidad API/UI (app): la impresión de devolución se dispara con botón explícito y selector 58mm/80mm, consumiendo `GET /pv/devoluciones/:idfolDev/print-preview`.
- trazabilidad UI (app, 2026-03): en ticket de devolución, si hay formas no `EFECTIVO`, la impresión agrega voucher `SOPORTE RECEPCION PAGO` por cada forma no efectivo.
- trazabilidad UI (app, 2026-03): el voucher de devolución incluye espacio en blanco para firma y renglón `Firma cliente` después de `FCN`.
- trazabilidad UI (app, 2026-03): en devoluciones, el voucher se imprime en un segundo PDF; al cerrar la vista previa del ticket principal, la app solicita confirmación y luego abre la vista previa del voucher.
- trazabilidad UI (app, 2026-03): se agrega línea de recorte entre `RESUMEN DE ORDS` y `ORDS`; `GRACIAS POR SU CONFIANZA` se imprime después de `RESUMEN DE ORDS` y antes del recorte hacia `ORDS`.
- trazabilidad UI (app, 2026-03): el ticket de devolución se homologó al formato de cotizaciones con bloques `DETALLE`, `TOTALES`, `FORMAS`, `TRANSACCION`, `RESUMEN DE ORDS`, `ORDS` (barcode `CODE39` + tabla `JOB/ESF/CIL/EJE`) y vouchers por forma no `EFECTIVO`.
- finalización transaccional:
- registra `FACT_IDFOLDEV` (`IDFOLDEV`, `IDFOL_OR`, `NART`, `IMPTD`, `TIPOT='DF'` según columnas disponibles).
- actualiza líneas originales (`PV_TICKET_LOG.CTDDF += CTDD`).
- genera ticket devolución en `PV_TICKET_LOG` del folio devolución.
- guarda formas de pago en `PV_CTR_FOL_FORM_SVR` (fallback `PV_CTR_FOL_FORM`) con importes negativos.
- reglas formas devolución (2026-03): en `CREDITO/DEUDOR`, `PV_CTR_FOL_FORM` guarda `IMPC=0` e `IMPD=0`; en `EFECTIVO`, `IMPC=IMPD`.
- en `CREDITO/DEUDOR`, registra abono en `DAT_CTR_DOC` (si existe) y `DAT_CTRL_CTAS` con `CTA='101001002'`, clase `601`, `RTXT='Abono por anulacion cliente ticket <folio origen>'` e `IDFOL=<folio origen>`; `NDOC` se usa cuando existe en el esquema.
- compatibilidad NDOC devolución (2026-03): al calcular consecutivo `NDOC`, API consulta `NDOC` solo cuando existe en `DAT_CTRL_CTAS`/`DAT_CTR_DOC`; en `DAT_CTRL_CTAS` el insert usa `NDOC` opcional según columnas disponibles para evitar `Invalid column name 'NDOC'`.
- política de fecha de finalización devolución (2026-03): API reutiliza una fecha actual única del cierre para `FACT_IDFOLDEV` (`FCN/FCNR`), `PV_CTR_FOL_FORM(_SVR).FCN`, `PV_CTR_FOL_ASVR.FCNM`, `PV_TICKET_LOG.UPDATED_AT` y movimientos contables asociados.
- marca ORDs afectadas como anuladas (`PV_CTR_ORDS.ESTATUS=4`).
- sincronización facturación devolución VF (2026-03-20): al finalizar `POST /pv/devoluciones/:idfolDev/pago/finalizar`, backend ejecuta `dbo.sp_fact_sync_folio_vf` sobre el folio origen para recalcular `FAC_SVR_SHAP/FACT_TICKET_SHP` con base en `CTD-CTDDF`; devolución total deja `ESTATUS='VTA DEV'` e `IMPT=0`, y devolución parcial disminuye `IMPT` en facturación.
- forma devolución = forma origen (2026-03-20): para devoluciones no `CREDITO/DEUDOR`, backend valida que el pago se cierre en la misma forma del ticket origen (`EFECTIVO`, `TRANSFERENCIA`, `TARJETA`, `CHEQUE`, `DEPOSITO 3RO`); para `CREDITO/DEUDOR` se conserva la política vigente.
- devoluciones regla simplificada (2026-05-22): devolución parcial solo cuando el ticket origen se pagó únicamente con `EFECTIVO`.
- devoluciones regla simplificada (2026-05-22): si ticket origen tiene forma mixta o forma no-efectivo, `POST /pv/devoluciones/:idfolDev/pago/finalizar` exige devolución total y que `formas` respete cada forma/referencia origen; en discrepancia devuelve `409`.
- forma original (2026-07-06): `TARJETA CREDITO` se normaliza como forma válida de origen/devolución y se guarda en `PV_CTR_FOL_FORM(_SVR)` con importes negativos y `AUT` origen; si no se pueden resolver formas origen disponibles, el backend rechaza el cierre en lugar de sugerir `EFECTIVO`.
- limpieza preventiva DVF en facturación (2026-03-20): al finalizar devolución, backend depura cualquier registro residual del folio devolución en `FAC_SVR_SHAP` y `FACT_TICKET_SHP` para evitar cabeceras no deseadas ligadas a devolución.
- respuesta cierre devolución (2026-03-20): el endpoint devuelve bloque `facturacionSync` (`idfol`, `syncApplied`, `estatus`, `impt`, `detailRows`, `evento`) para trazabilidad de sincronización en frontend.
- transmisión MB51/stock devolución (2026-03): al finalizar pago de devolución, backend ejecuta `dbo.sp_mb51_transmitir_folio` para insertar renglones en `DAT_MB51` y ajustar `DAT_ART.STOCK` por resumen de `ART+SUC`; el estado del folio se mantiene en `PAGADO`.
- folio devolución termina en `ESTA='PAGADO'` y `AUT='DF'/'APDF'`; el envío a `MB51PROCES` se realiza después mediante `PATCH /pvctrfolasvr/:idfol`.
- SQL soporte:
- `sql/PV_DEV_DET_TMP_create.sql` crea/ajusta la tabla staging `PV_DEV_DET_TMP`.
- `sql/sp_fact_sync_folio_vf_create.sql` crea/actualiza `dbo.sp_fact_sync_folio_vf` para sincronización idempotente de facturación por evento VF; el cambio de forma de pago usa esta misma ruta y reintenta con `FORCE=1` si la llamada normal no aplica.
- `sql/2026-03-20_facturacion_sync_after_devoluciones.sql` depura registros históricos de `IDFOLDEV` en `FAC_SVR_SHAP/FACT_TICKET_SHP` y luego reprocesa folios origen elegibles (`AUT='VF'` + `REQF=1`).
- `sql/2026-05-14_pv_devoluciones_formas_mixtas_prorrata_indexes.sql` agrega índices para acelerar consultas por `IDFOLORIG` y formas.


## Promociones (2026-05-10)
- Configuracion unificada por promocion en PROMO_CONFIG.
- Catalogos nuevos: PROMO_CAT_T_PROM, PROMO_CAT_TIPO_DESC, PROMO_CAT_T_BENEFICIO.
- Endpoints nuevos: /promociones/catalogos/*, /promociones/:idProm/configuracion (GET/PUT), /promociones/:idProm/reordenar-prioridad (POST).
- Regla de prioridad: al mover prioridad, se recorre automaticamente el orden existente (menor numero = mayor prioridad).

## Contrato horario CDMX (2026-11-04)

Fechas comerciales usan adaptación compartida SQL/API/Flutter, sin falsa Z ni conversión por zona del dispositivo; auditoría conserva UTC. MB51 adapta FCND/FCNC y filtros de calendario; PS/conteos comparten contrato central de respuesta. Mantener separado alcance de reparación FCNC de 15 filas NC300007708 y despliegue preventivo pendiente. [Contrato y validación](../../CONTRATO_FECHAS_CDMX.md).

## Clientes por grupo Front (desarrollo)

GET /factclientshp y detalle exigen lectura. Sin vista usa PV_CAJAS, vista=mtto usa FACTURA_MTTOCLIENTE y vista=credito usa GES_CRED. PATCH exige ademas cambio, L_CRED solo por credito. POST requiere alta y solo aplica a caja. GET /factclientshp/sucursales-autorizadas?detalle=1 devuelve catalogo fiscal limitado por modulo y usuario. Sin asignacion se usa la propia salvo 000. Solo grupo 0 efectivo concede alcance total. La edicion fiscal por folio mantiene su contrato independiente.
