# Punto de venta (AGENTS API)

Retiro parcial usa PV_CAJAS → retiros. Consulta y catálogo requieren R, alta R+C, edición de detalles, efectivo, cancelación y finalización R+U, quitar detalle R+D. La API valida la sede del operador frente al alcance efectivo y conserva OPV en los procedimientos. DAT_RET_CTR_SVR no almacena SUC, por lo que no certifica la sede histórica del retiro. Las 15 rutas de tablas datretctrsvr, datretdetsvr y datretdetefecsvr exigen ACCESO_TOTAL explícito. El mapa fuente de PV_CAJAS tiene 16 Backends; el snapshot SELECT-only DEV Ola259 confirma R/C/U/D en los grupos 2003, 4003 y 6003 para los 16. Se conservan las restricciones operativas y la consulta contextual de artículos.

> C01 retirado de master productivo el 2026-11-05; desarrollo preservado en feature/lealtad-c01-preservado-20261105. Fechas comerciales se presentan sin convertir zona del dispositivo.

- Lealtad C01: errores `LEALTAD_*` no contienen cuerpo remoto ni secretos. Mantener JWT/sucursal, IDC persistido y respuesta autoritativa booleana; no usar SQL directo como integración. Cuenta HTTP admite los aliases privados indicados por titular. Referencia: `LEALTAD_C01_DIAGNOSTICO_20261023.md`.

## Pago de Servicios: CRUD y sucursal (`PV_CAJAS`)
- `PsCrudGuard` exige `R` junto con bandera de operación de `getEffectiveCrudPermissions(user, 'PV_CAJAS', 'pagos-servicios', true)`. `POST /ps/folios` usa C; edición, procesamiento, cierre y anulación usan U; `DELETE /ps/folios/:idFol/ticket/line` y borrar forma persistida usan D. Quitar una línea del borrador conserva la validación de estado editable.
- Toda lectura o mutación de folio PS conserva `USR_MOD_SUC` del Front `PV_CAJAS` y valida sucursal de origen de adeudos/referencias. Sin asignaciones activas se admite solo la sucursal primaria propia válida; rol/nombre no dan acceso global.
- `POST /pvctrfolasvr` es ruta compartida con cotizaciones: no crear AUT PS allí. Los once tipos reconocidos como PS se rechazan; crear PS solo por `POST /ps/folios`, que valida CRUD y alcance.
- No subir D a `PV_CAJAS` por el solo endpoint de formas: Front también mapea `datart` y `factclientshp`, así que D se propaga a los tres Backends. Auditar consumidores antes de cambiar grants.

## Fecha de proceso de folios, MB51 y CFDI (2026-10-15)
- Los timestamps generados por sistema para `PV_CTR_FOL_ASVR`, `PV_CTR_FOL_FORM(_SVR)`, `DAT_FOLIOS_CONSEC`, staging de devoluciones, `DAT_MB51`, facturación y control CFDI se calculan con reloj UTC convertido a hora local de México.
- Las escrituras de relación ORD-ticket en `pvctrords.service.ts` guardan `PV_CTR_ORDS.FCNMOD` y `PV_TICKET_LOG.updated_at` con hora UTC convertida a `Central Standard Time (Mexico)`; no usar `GETDATE()` directo en esos campos.
- El consecutivo CP/CA/VF usa fecha local de proceso. Las fechas explícitas o editables recibidas de negocio no se normalizan.
- Aplicar SQL de `sp_pvctrfolasvr_create`, `sp_pv_next_visible_folio`, cierre, transmisión MB51 y facturación junto con API; los datos históricos quedan fuera de esta corrección.

Navega a otros README/AGENTS solo cuando sea necesario.

Enlaces relacionados:
- AGENTS principal de la API: `AGENTS.md`
- README de este módulo: `docs/modules/punto_venta/README.md`
- Otros AGENTS: `docs/modules/base_modulos/AGENTS.md`, `docs/modules/core_seguridad/AGENTS.md`, `docs/modules/ordenes_trabajo/AGENTS.md`

## Facturación: edición fiscal de cliente (2026-04-06)
- `PATCH /factclientshp/:id` no debe cambiar `SUC` en updates de datos fiscales.
- El backend ignora reasignación de sucursal en update (sin trigger de reversa, para permitir cambios manuales controlados en BD).
- Desde validación de factura, usar `PATCH /facturacion/:idFol/cliente-fiscal` (2026-07-30): exige gestión `FACTURA`, folio `PENDIENTE` y cliente asociado; conserva `SUC` sin depender de asignaciones `FACTURA_MTTOCLIENTE`.

## Punto de venta: gestión de promociones/descuentos (2026-05-09)
- módulo backend agregado:
- `src/modules/promociones/promociones.module.ts`
- `src/modules/promociones/promociones.controller.ts`
- `src/modules/promociones/promociones.service.ts`
- `src/modules/promociones/dto/*`
- endpoints habilitados:
- CRUD cabecera promo (`/promociones`)
- CRUD criterios (`/promociones/:idProm/criterios`, `/promociones/criterios/:idCriterio`)
- CRUD beneficios (`/promociones/:idProm/beneficios`, `/promociones/beneficios/:idBeneficio`)
- evaluación y aplicación por folio (`/promociones/evaluar/:idfol`, `/promociones/aplicar/:idfol`)
- consulta de histórico aplicado (`/promociones/aplicadas/:idfol`)
- seguridad:
- Estado Ola99 (2026-12-19): CRUD de gestión se autoriza con `GRUPMOD_FRONT_PERM` vía `AccessService.getEffectiveCrudPermissions(PV_PROMO_GES, promociones)`, ligado al grupo Front y al módulo Backend; no usar allowlist de roles para conceder CRUD.
- El alcance limitado por sucursal usa asignaciones activas exactas `USR_MOD_SUC.MODULO=PV_PROMO_GES`; solo sin asignaciones se admite `SUC` primaria validada en `DAT_SUC`. Acceso total requiere grupo Front 0 explícito. El creador no omite filtro; todos los códigos de sucursal de una promoción deben estar asignados.
- La eliminación física `/promociones/:idProm/hard` conserva además `AdminOnlyGuard`/`isAdminIdentity`. Evaluación e histórico por folio requieren R en PV_CAJAS → pvctrfolasvr o PV_PROMO_GES → promociones. Aplicación requiere R y U en el mismo módulo. Validar la sucursal del folio resuelto dentro del alcance de ese módulo. No combinar banderas ni tomar sucursales de un módulo sin permiso suficiente.
- script base requerido:
- `sql/2026-05-09_promociones_descuentos_base.sql` (altera `PROMO_CAB`, crea tablas `PROMO_REGLA_*`, `PROMO_TICKET_DESC_APLI`, `PROMO_TICKET_GRATIS_*`, e instala SPs `sp_promo_evaluar_folio` + `sp_promo_desc_aplicadas_folio`).
- regla operativa:
- al aplicar descuentos, backend recalcula `PV_TICKET_LOG.PVTAT` con neto y registra cada descuento de renglón en `PROMO_TICKET_DESC_APLI`.
- compatibilidad JWT (2026-05-26):
- en `GET/PUT /promociones/:idProm/configuracion`, backend acepta payload legacy (`idusuario/userid`) y, si falta `sub/idUsuario`, recupera `IDUSUARIO` por `username` antes de resolver sucursales autorizadas.
- la condición administrativa para acceso global y eliminación física usa `isAdminIdentity`, compartida con `AdminOnlyGuard`: `roleId=0` por defecto o allowlist explícita `ADMIN_ROLE_IDS`/`ADMIN_ROLE_ID` y `ADMIN_NIVELES`/`ADMIN_NIVEL`. Usuario `ADMIN` o rol `1` no conceden privilegio por nombre/valor implícito.
- La allowlist histórica `GESTION_ROLE_CODES` fue retirada de la gestión CRUD en Ola99. No reintroducirla; conservar gates de negocio/RIFA por separado.
- con esto se evita el `403 Usuario inválido para resolver sucursales` durante guardar configuración.
- catálogo clientes (2026-05-26):
- `GET /promociones/catalogos/clientes` consulta `FACT_CLIENT_SHP` con base `SUC=@suc AND ESTATUS=0`, usa `IDC` como `CLIENTE`, devuelve listado completo por sucursal (sin `TOP 200`) y deduplicado por `CLIENTE` para evitar valores repetidos en selección UI.
- ajuste cotizaciones precio manual (2026-05-23):
- `PATCH /pvticketlog/:id/precio` ya no relanza `aplicarLinea`; conserva `PVTA` manual y limpia trazabilidad/marcadores promo de la línea para independizar cambio de precio.
- script de optimización recomendado para evaluación por línea: `sql/2026-05-23_pv_promociones_linea_indexes.sql`.
- ajuste cotizaciones ORD vs precio manual (2026-05-23):
- `PATCH /pvticketlog/:id` reaplica promoción solo si cambian `IDFOL/ART/UPC/CTD`; cambios operativos de `ORD` no deben modificar `PVTA/PVTAT` manuales.

## Punto de venta: cierre transaccional de cotizacion (implementado)
- Controller/Service:
- `src/modules/pvctrfolasvr/pv-cotizaciones-cierre.controller.ts`
- `src/modules/pvctrfolasvr/pv-cotizaciones-cierre.service.ts`
- `src/modules/refdetalle/pv-refdetalle.controller.ts`
- `src/modules/refdetalle/refdetalle.service.ts`
- Endpoints:
- `GET /pv/cotizaciones/:idfol/cierre/context`
- `POST /pv/cotizaciones/:idfol/cierre/preview`
- `GET /pv/cotizaciones/:idfol/cierre/print-preview`
- `POST /pv/cotizaciones/:idfol/cierre`
- PS y cotizaciones consumen `GET /dat-form/consulta/PV_CAJAS` para formas activas; acepta los mismos filtros que la ruta legacy y requiere R efectivo del contrato `PV_CAJAS`.
- `GET /dat-form` y `GET /dat-form/:idform` se conservan como lectura legacy; no mover callers operativos de PS/cotizaciones desde `/dat-form/consulta/PV_CAJAS`.
- El mantenimiento usa `/dat-form/admin*`; `/dat-form/admin*` y las escrituras legacy exigen `ACCESO_TOTAL` explícito y la bandera CRUD por verbo de `ADMIN_DAT_FORM/dat-form`. La identidad Admin sin acceso total no basta.
- `POST /dat-form`, `PATCH /dat-form/:idform`, `PATCH /dat-form/:idform/estado`, `DELETE /dat-form/:idform` son rutas legacy de escritura sujetas al mismo guard.
- `TARJETA CREDITO` usa `DAT_FORM.ASPEL=4`; en VF con factura se considera forma no efectivo, requiere referencia y termina en `FormaPagoSAT='04'`.
- `GET /pv/refdetalle?idfol=:idfol&tipo=:tipo`
- `POST /pv/refdetalle/crear`
- `POST /pv/refdetalle/asignar`
- `DELETE /pv/refdetalle/:idref`
- Reglas e integracion UI:
- app mueve UI a `lib/features/modulos/punto_venta/cotizaciones/pago/*` y oculta tarjeta de contexto.
- `CA` lista `EFECTIVO`/`CREDITO`; `aut`+`Generar/Asignar referencia` solo para `TARJETA/TARJETA CREDITO/CHEQUE/TRANSFERENCIA/DEPOSITO 3RO`.
- referencias se crean/asignan en `REF_DETALLE` y regresan `IDREF` al pago.
- El modal de pago en app acepta importe canónico (`4537.92`) o agrupación válida (`4,537.92`) y lo normaliza antes de invocar API; payload y validación backend siguen sin cambios.
- app bloquea cambio de `tipotran` cuando ya hay formas; `RQFAC` en AppBar; totales en card único; oculta `IVA integrado sucursal`; recalcula preview al reingresar.
- app persiste `RQFAC` con `PATCH /pvctrfolasvr/:idfol`; habilita `Imprimir ticket` consumiendo `GET /pv/cotizaciones/:idfol/cierre/print-preview`.
- si el folio vuelve desde panel en `PAGADO/MB51PROCES`, la UI reusa `GET /pv/cotizaciones/:idfol/cierre/print-preview` para rehidratar formas persistidas y mostrar `Pagos/Faltante/Cambio` correctos.
- vouchers para formas no `EFECTIVO` en PDF (segundo PDF, línea de recorte, `GRACIAS POR SU CONFIANZA`).
- prevalidacion de referencias sin usar en frontend con `GET /pv/refdetalle`; backend mantiene validacion.
- cierre `CA` fuerza `rqfac=false` y `REQF=0` antes de preview.
- en `PAGADO`, app usa `PATCH /pvctrfolasvr/:idfol` para pasar a `MB51PROCES`.
- Panel lista `PENDIENTE/EDITANDO/PAGADO`; `MB51PROCES` se usa solo en salida.
- Panel seguridad (2026-04-01): para usuarios no admin, las consultas cruzadas por OPV (4 dígitos) aceptan `opv` distinto al usuario y devuelven solo folios de la misma `SUC` con `AUT='CP'` y `ESTA='PENDIENTE'`, comparando `OPV/OPVM` sin responder 403.
- SP y transaccion:
- `POST /pv/cotizaciones/:idfol/cierre` ejecuta `dbo.sp_pv_cotizacion_cerrar`; si falta, responder `409` e instalar `sql/sp_pv_cotizacion_cerrar_create.sql`.
- `sp_pv_next_visible_folio` reserva folio visible `CP/CA/VF` (`SUC-YYYYMMDD-TIPO-####`).
- `sp_pvctrfolasvr_create` crea folio inicial `CP` y fija `IDFOLINICIAL`.
- service no envuelve en transaccion TypeORM para evitar `EABORT`; atomicidad en SP.
- errores de validacion SQL retornan `400/409` (mensaje negocio).
- inserta formas en `PV_CTR_FOL_FORM_SVR` (fallback `PV_CTR_FOL_FORM`); `CREDITO/DEUDOR` guarda `AUT=IDFOL` y `IMPP>0`; `IMPD` = `IMPP-IMPC` (en no-efectivo coincide con `IMPP`).
- `CREDITO` y `DEUDOR` no se mezclan con otras formas; `CREDITO` valida saldo neto `DAT_CTRL_CTAS` (`CTA='101001002'`) y registra cargo (`CMOV=602`, `CTA='101001002'`, `CLIENT`, `IDFOL`, `NDOC`, `IMPT` negativo).
- validación secuencial de formas: cada forma no `EFECTIVO` se valida contra pendiente acumulado en orden de captura; solo `EFECTIVO` puede exceder total para generar cambio.
- compatibilidad columnas: usa `CMOV` o `CLSD`; llena `FCND/RTXT` si existen.
- genera `NDOC` en transacción (lock + max), base `N6000001+`, usando `COL_LENGTH` para evitar errores cuando la columna falta.
- valida suma de formas (`sum(impp)` <= total salvo efectivo con cambio) y referencias `REF_DETALLE.ESTATUS='PROCESADO'` usadas.
- actualiza `PV_CTR_FOL_ASVR` (`ESTA='PAGADO'`, `IMPT`, `AUT='CA'|'VF'`), `PV_CTR_ORDS.ESTATUS=2`, sincroniza `PV_CTR_ORDS.RQFAC` con `REQF/RQFAC` del folio y ejecuta `dbo.sp_mb51_transmitir_folio` para stock MB51.
- cambio de forma de pago (2026-06-26): `GET /formas-pago/cambios/today` acepta `suc/opv` para admin; la UI muestra filtros en cascada `Sucursal` -> `OPV`, y `PUT /formas-pago/cambios/:idf` permite operar filas de otro OPV solo cuando la sesión es admin + supervisor `SUPERPV`.
- importe cobrado por forma (2026-07-22): `IMPD` debe persistir por forma como `IMPP-IMPC`, nunca como total del folio. Se corrigieron el parche de cierre visible y la ruta fallback; reparación puntual: `sql/2026-07-22_pv_reparar_df01_20260721_ca_0027.sql`.
- compatibilidad de homologación MB51 (2026-04): si existe trigger legacy que transforma `MB51PROCES` a `TRANSMITIR`, aplicar `sql/2026-04-03_mb51proceso_homologacion.sql` para conservar `MB51PROCES` en salida operativa.
- sincronización VF: `sp_fact_sync_folio_vf` en transacción cuando `tipotran='VF'` y `REQF=1`; si no cumple, limpia cabecera/detalle en `FAC_SVR_SHAP/FACT_TICKET_SHP`. En cambio de forma de pago, si la primera sincronización no aplica, el backend reintenta con `FORCE=1` antes de reportar error.
- `Tipofact='CREDITO'` si alguna forma `CREDITO`; de lo contrario `INDIVIDUAL`.
- fecha de proceso actual para `PV_CTR_FOL_FORM(_SVR).FCN`, `PV_CTR_FOL_ASVR.FCNM`, cargos `DAT_CTRL_CTAS`.
- Cotizaciones con ORD relacionada (2026-06-26): `resolveContext`, `print-preview` y `sp_pv_cotizacion_cerrar` suman todos los renglones de `PV_TICKET_LOG`; contramovimientos tecnicos (`CTD < 0` con `TICKET_REL`) cancelan importes y el cierre permite total cero sin formas de pago.
- Reimpresión: payload `print-preview` incluye cabecera (`DAT_SUC`), ticket (`PV_TICKET_LOG`), formas (`PV_CTR_FOL_FORM`), pie (`PV_CTR_FOL_ASVR` + `PV_OPV` + `FACT_CLIENT_SHP`) y ORDs (`PV_CTR_ORDS` + `PV_CTR_ORDS_DET`).

## Punto de venta: devoluciones de cotizacion/venta/apartado (implementado 2026-02)
- Modulo NestJS:
- `src/modules/pv-devoluciones/pv-devoluciones.module.ts`
- `src/modules/pv-devoluciones/pv-devoluciones.controller.ts`
- `src/modules/pv-devoluciones/pv-devoluciones.service.ts`
- `src/modules/pv-devoluciones/dto/*`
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
- Fecha operativa de devolución (2026-10-15): usa UTC convertido con `AT TIME ZONE 'Central Standard Time (Mexico)'`; no cambies TZ global ni reinicies SQL para corregir zona de proceso. Fallos de `detalle/preparar` se registran como `PV_DEV_PREPARE_ERROR` tras rollback sin body de solicitud.
- Reglas devolución simplificada (2026-05-22):
- devolución parcial solo cuando el ticket origen tiene una sola forma y es `EFECTIVO`.
- si ticket origen tiene forma mixta o no-efectivo, devolución debe ser total y respetar cada forma/referencia de origen.
- finalización valida que payload de `formas` coincida con forma(s) esperada(s) del origen; si no coincide responde `409`.
- forma original (2026-07-06): `TARJETA CREDITO` se conserva como forma de devolución válida con importe negativo y referencia `AUT` del origen; si no existen formas origen disponibles, el backend responde `409` en vez de usar `EFECTIVO`.
- soporte SQL sugerido: `sql/2026-05-14_pv_devoluciones_formas_mixtas_prorrata_indexes.sql` (índices para `IDFOLORIG` y tabla de formas).

## Pago de Servicios PS (implementado 2026-03)
- Créditos PS (2026-10-20), **sólo IOEDESARROLLO**: bundle `sql/2026-10-20_creditos_dev/`, relación NDOC, 11 DAT_SUC→empresa 1 y 3,610 fechas REGISTRO sin modificar movimientos. **Regla titular: FCNPGOCRED se fija sólo si NULL al liquidar y permanece tras devoluciones parciales/totales o nueva liquidación; nunca borrar/recalcular por reapertura.** Fecha previa no bloquea abono de deuda válida; saldo vigente se consulta en DAT_CTRL_CTAS. Delta 08 actualiza sólo preparar/confirmar, sin DML comercial. Consumidor: ROL 1, versiones hex (timestamp→binary→varchar), actor JWT y null hereda; precheck QueryRunner conserva error ante EABORT/ENOTBEGUN. Contrato `CREDITOS_CONFIG_DESARROLLO.md`. SQL sigue autoridad del cierre. UAT real pendiente; producción anterior, no ejecutar bundle en IOELOCAL.
- Modulo backend:
- `src/modules/pagos-servicios/pagos-servicios.module.ts`
- `src/modules/pagos-servicios/pagos-servicios.controller.ts`
- `src/modules/pagos-servicios/pagos-servicios.service.ts`
- `src/modules/pagos-servicios/dto/*`
- Script SQL:
- `sql/sp_ps_module_create.sql` (catalogos `PV_DAT_PS` y `DAT_REF_GTO` + SPs `sp_ps_*`).
- `sql/2026-04-03_ps_cerrado_ps_estado.sql` (agrega `CERRADO_PS` a homologación/check y migra cierres PS legacy en `TRANSMITIR`).
- Endpoints:
- `GET /ps/folios?suc&esta&search`
- `POST /ps/folios`
- `GET /ps/folios/:idFol`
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
- `PATCH /pvctrfolasvr/:idfol` (usado por UI PS para salida/cambio de estado en `PV_CTR_FOL_ASVR`)
- Reglas clave:
- ticket inserta servicio con `PVTA=NULL`; `PUT /ticket/pvta` valida referencia/adeudo con fuente `DAT_CTRL_CTAS`.
- `sp_ps_adeudos_cliente` agrupa adeudos por `CLIENT/IDFOL` (`SUM(IMPT) <> 0`).
- `DG/DC` conserva `IMPT` negativo sin formas automáticas.
- mutaciones registran `AUDIT_LOG` (`MODULO='pago-servicios'`).
- cierre final usa `sp_ps_pago_finalize` (inserta `PV_CTR_FOL_FORM`, genera `DAT_CTRL_CTAS`, actualiza `ESTA='PAGADO'`).
- fecha de cierre se toma del sistema para `PV_CTR_FOL_FORM.FCN`, `PV_CTR_FOL_ASVR.FCNM` y movimientos `DAT_CTRL_CTAS`.
- `CLSD` se resuelve con `DAT_CMOV.CMOV` (`RELACION=<UPC servicio>`, `TIPO='ABONO'`); sin mapeo se rechaza.
- app mantiene formas en local hasta finalizar; botonería `Finalizar`/`Imprimir` en ancho completo.
- formas no `EFECTIVO` requieren referencia/aut y no pueden exceder faltante; candado al quedar `PAGADO` lleva a `CERRADO_PS` vía `PATCH /pvctrfolasvr/:idfol`.
- compatibilidad PS (2026-04): backend/UI aceptan `TRANSMITIR` como estado cerrado legacy para folios históricos, pero el cierre operativo vigente de PS usa `CERRADO_PS`.
- impresión PS: vouchers por forma no `EFECTIVO`, segundo PDF, línea de recorte `RESUMEN DE ORDS` / `ORDS`.
- PS comprobantes múltiples (2026-05-22): al finalizar pago, `sp_ps_pago_finalize` persiste `IMPD` por forma (`IMPP-IMPC`) para evitar duplicados cuando hay más de un comprobante no-efectivo en la misma transacción.
- PS reparación incidente (2026-05-22): script `sql/2026-05-22_ps_fix_comprobantes_duplicados_df01_20260520_vf_0061.sql` corrige formas del caso `DF01-20260520-VF-0061` y re-sincroniza entrega OPV del día.
- PS comprobantes múltiples (2026-07-24): el cálculo se materializa en `@impd` antes de `sp_executesql`; se corrige el despliegue que guardaba el total del folio en cada forma. El script `sql/2026-07-24_ps_fix_comprobantes_df01_20260723_vf_0022.sql` repara el folio `DF01-20260723-VF-0022` y resincroniza `DF01/5094`.
- Panel PS: folios `PAGADO` abren directo pago.
- Validaciones núcleo (clave para devoluciones también): alta exige supervisor `SUPERPV` (401/403), creación fallback con `sp_getapplock` ante `PK_CTR_FOL`, bloqueo facturación `ESTATUS='FACTURADO'`, bloqueo ORD configurable `PV_DEV_ORD_BLOCK_THRESHOLD`, staging `PV_DEV_DET_TMP`, preparación inserta solo `CTDD>0`, previsualización usa IVA/REQF de origen y aplica regla parcial solo-efectivo, pago valida forma(s) origen, sincroniza facturación con `sp_fact_sync_folio_vf` con reintento `FORCE=1` cuando aplica, limpia cabeceras DVF residuales y ejecuta `sp_mb51_transmitir_folio` al finalizar.

## Caja General: entrega OPV (2026-06-18)
- `sp_cg_sync_entrega_opv_abierta`, `sp_cg_cerrar_entrega_opv` y `sp_cg_reactivar_entrega_opv` usan `sp_getapplock` por sucursal/fecha/OPV y borrado por `IDE` + contexto antes de reinsertar en `DAT_FORM_ENTR_OPV_SVR`, para evitar duplicados de la PK `PK_DATFORMENTROPVSVR`.

## Retiros y entrega OPV: fecha de negocio (2026-10-16)
- `DAT_RET_CTR_SVR.FCNR` se conserva como UTC. Para agrupar por día operativo, derivar límites semiabiertos UTC desde `Central Standard Time (Mexico)`; no comparar `FCNR` con medianoche UTC ni aplicar `CONVERT(date, FCNR)`.
- Mantener rangos de ventas (`PV_CTR_FOL_ASVR.FCNM`) en fecha local; no reutilizar límites de ventas para retiros ni modificar filas históricas.
- `DAT_CTR_DOC.FCND` y `DAT_CTRL_CTAS.FCND` creados al cerrar/revertir una entrega OPV reciben hora México derivada de UTC.
- Migración acotada: `sql/2026-10-16_retiros_caja_fecha_mexico.sql`; fuente lista, aplicación en `.40` pendiente de autorización específica. Después, resincronizar solo la entrega abierta requerida; diferencia negativa queda abierta para conciliación.

## Punto de venta: alta de cotizacion desde panel (trazabilidad app)
- Flujo frontend: confirmacion de alta -> modal de cliente filtrado por SUC.
- `POST /pvctrfolasvr/auto` crea folio `CP`; para admin permite recibir `SUC/OPV` explícitos del panel y para no-admin valida que no puedan operar fuera de su contexto JWT.
- `PATCH /pvctrfolasvr/:idfol` asigna `CLIEN`.
- `PV_CTR_FOL_ASVR.CLIEN` y `FAC_SVR_SHAP.CLIEN` se mapearon a `FLOAT` para soportar IDs grandes (> int32) y evitar `EPARAM`.
- Contrato API compatible hacia atrás: `POST /pvctrfolasvr/auto` mantiene payload previo y agrega `SUC/OPV` opcionales.

## Estado de Cajón OPV (implementado 2026-03)
- Módulo NestJS:
  - `src/modules/cajon-estado/cajon-estado.module.ts`
  - `src/modules/cajon-estado/cajon-estado.controller.ts`
  - `src/modules/cajon-estado/cajon-estado.service.ts`
  - `src/modules/cajon-estado/dto/*`
  - `src/modules/cajon-estado/guards/cajon-estado-supervisor.guard.ts`
  - `src/modules/cajon-estado/cajon-estado-session.store.ts`
- Reglas:
  - `IMPT`: suma `PV_CTR_FOL_FORM.IMPD` por `IDFOL` relacionado, filtrando solo por `PV_CTR_FOL_ASVR.OPVM` y rango diario de `PV_CTR_FOL_ASVR.FCNM`.
  - `IMPR`: suma `DAT_RET_DET_SVR.IMPF` por forma, filtrando `DAT_RET_CTR_SVR.ESTA='FINALIZADO'` y rango diario de `FCNR`.
  - `IMPE`: `NULL` (pendiente Entrega a CG).
  - `DIFD`: `IMPT - IMPR - ISNULL(IMPE,0)`.
  - la autorización no expira por tiempo en API; app obliga reautorización al reingresar.
- Auditoría:
  - `POST /cajon-estado/autorizar` registra `ACTION='POST'`, `MODULO='cajon_estado'`, `ENTIDAD='autorizar'`.
  - `GET /cajon-estado/resumen` registra `ACTION='GET'`, `MODULO='cajon_estado'`, `ENTIDAD='resumen'`.

## Contrato horario CDMX (2026-11-04)

Fechas comerciales usan adaptación compartida SQL/API/Flutter, sin falsa Z ni conversión por zona del dispositivo; auditoría conserva UTC. MB51 adapta FCND/FCNC y filtros de calendario; PS/conteos comparten contrato central de respuesta. Mantener separado alcance de reparación FCNC de 15 filas NC300007708 y despliegue preventivo pendiente. [Contrato y validación](../../CONTRATO_FECHAS_CDMX.md).

## Clientes por grupo Front (desarrollo)

GET /factclientshp y detalle exigen lectura. Sin vista usa PV_CAJAS, vista=mtto usa FACTURA_MTTOCLIENTE y vista=credito usa GES_CRED. PATCH exige ademas cambio, L_CRED solo por credito. POST requiere alta y solo aplica a caja. GET /factclientshp/sucursales-autorizadas?detalle=1 devuelve catalogo fiscal limitado por modulo y usuario. Sin asignacion se usa la propia salvo 000. Solo grupo 0 efectivo concede alcance total. La edicion fiscal por folio mantiene su contrato independiente.
