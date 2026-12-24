# Corrección de creación de folios de punto de venta

**Estado:** código, estructura DEV y pruebas técnicas terminados. El API local quedó compilado, pero su proceso activo no se recargó; reinícialo antes del UAT.  
**Alcance:** Cotizaciones, Devoluciones y Pago de Servicios en `Compilacion_preproduccion`. No se publicó código ni se modificó producción.

## Síntoma y causa

- En la captura, al confirmar el cliente de una cotización, Flutter mostró `DioException` con HTTP 400. La auditoría común registra respuestas exitosas y no retuvo el intento fallido; por eso no se puede atribuir la captura a un folio o petición exactos.
- El `createAuto` previo en la rama local atrapaba cualquier error de `sp_pvctrfolasvr_create` y lo convertía en `BadRequestException`, incluyendo el mensaje SQL. Ese código explica el HTTP 400 y la presentación de un problema de servidor como rechazo de la petición.
- Se reprodujo en `IOEDESARROLLO` la falla SQL de `sp_pvctrfolasvr_create`: `dbo.trg_pv_ctr_fol_asvr_homologacion` ejecutaba `UPDATE` con `QUOTED_IDENTIFIER OFF` mientras `PV_CTR_FOL_ASVR` tenía índices filtrados. SQL Server rechaza ese `UPDATE` con esa opción de sesión. Recrear transitoriamente el mismo trigger con `QUOTED_IDENTIFIER ON` permitió completar el procedimiento; la transacción de ensayo se revirtió.
- Pago de Servicios tenía además una causa separada: faltaba `dbo.fn_ioe_business_datetime`, requerida por su procedimiento. No era el error del trigger.
- El alta anterior de cotización podía crear primero el folio y asignar cliente después. Un fallo o pérdida de respuesta entre llamadas dejaba incertidumbre y podía provocar duplicados al reintentar.
- `FACT_CLIENT_SHP.IDC` es `float`; 215 identificadores en DEV superan el máximo de `int`. Se conservó la asignación posterior dentro de la transacción para no reducir el rango válido del cliente.

## Corrección local

- DEV: alterado el trigger con `ANSI_NULLS ON` y `QUOTED_IDENTIFIER ON`, preservando el cuerpo; instalada la función de fecha comercial desde `sql/2026-11-04_horario_cdmx/clock.sql`; creada tabla de idempotencia. Detalle, hash y recuperación: [INVENTARIO_BD_FOLIOS_PV_DEV.md](INVENTARIO_BD_FOLIOS_PV_DEV.md).
- Cotizaciones: el alta recibe cliente e `REQUEST_ID`; comprueba permiso C y sucursal; crea folio, asigna cliente, guarda clave y lee resultado dentro de una transacción. Los clientes mayores a `int` conservan su valor. Reintentar la misma solicitud devuelve el mismo folio; reusar la clave con usuario, sucursal, operador o cliente diferente devuelve conflicto. El cambio de cliente a un folio ya existente sigue requiriendo U.
- Flutter de Cotizaciones: envía alta y cliente en una llamada, guarda una solicitud pendiente por usuario antes de enviarla y conserva la clave durante una recuperación tras timeout. Deshabilita acciones simultáneas; solo borra la solicitud local después de una respuesta exitosa o de que el usuario confirme que revisó y descartará el pendiente.
- Devoluciones: la transacción inicia antes de leer/completar el folio origen y antes de generar el nuevo. Mantiene cliente, sucursal y reglas de supervisor. Un error posterior revierte folio, cabecera y líneas; una colisión devuelve conflicto para recargar, sin fallback que escriba fuera de la transacción.
- Pago de Servicios mantiene su flujo propio: crea folio y después asigna cliente mediante `sp_ps_folio_set_cliente`. La corrección DEV de trigger y función elimina las causas SQL compartidas; se conserva la validación CRUD/sucursal existente.
- Cotizaciones, Devoluciones y Pago de Servicios: errores SQL de infraestructura ahora generan HTTP 500 con referencia, log del código SQL y mensaje genérico; no se exponen detalles de SQL. Errores de negocio SQL `50000–59999` conservan 4xx; colisiones `2601/2627` dan 409. Esto evita presentar una falla del servidor como si el cliente hubiera enviado datos inválidos.

## Verificación técnica

- API: 10 suites focales, 64 pruebas aprobadas: creación e idempotencia de cotizaciones, permisos/sucursal, mutex de folios, transacción de devolución, CRUD de Pago de Servicios y clasificación de errores SQL. `npm run build` aprobó.
- Flutter: `flutter analyze` sin problemas; 7 pruebas aprobadas para envío atómico, almacenamiento por usuario, datos pendientes corruptos y recuperación tras timeout. Hot reload del frontend activo aprobó.
- Desarrollo SQL: preflight confirmó `IOEDESARROLLO / dd7842d7ba7e`; trigger con `QUOTED_IDENTIFIER=ON` y `ANSI_NULLS=ON`; función presente; tabla idempotente presente. La tabla quedó sin filas después de las pruebas. Los ensayos reales de cotización con cliente grande, recuperación/reintento, devolución y Pago de Servicios se ejecutaron dentro de transacciones revertidas, sin folios de ensayo remanentes.
- Prueba HTTP local previa: sin JWT → 401; UUID inválido → 400; sucursal sin permiso → 403; alta y repetición → 201 con mismo folio; clave reutilizada con otro cliente → 409. Usó permisos DEV reales de 5001, sesión/auditoría simuladas y rollback exterior. No equivale a UAT.
- Prueba de concurrencia: dos solicitudes con igual clave se serializaron y apuntaron al mismo folio; ambas transacciones se revirtieron. No se simularon dispositivos reales ni claves distintas.
- `git diff --check` no reportó errores en los archivos de código cambiados para esta corrección. Se preservaron otros cambios locales del workspace.
- `ub-mode`: los nuevos métodos de alta automática de cotización quedaron con complejidad ciclomática menor que 10; cobertura/CRAP para esa medición fue `N/A` porque la pasada fue de complejidad sin cobertura. La prueba de mutación previa cubrió cinco mutantes antes de la última separación; no se presenta como mutación del código final.

## Producción y GitHub

- Consulta actual de contenedores por SSH: API y frontend de IOE están `healthy`, ambos usan `ioe-allinone:production-6bf0a0d7fee2-48052de8dae5`. No se ejecutó ningún comando de escritura en producción.
- Última lectura SQL productiva documentada: `IOELOCAL` tenía la función de fecha y el trigger con `QUOTED_IDENTIFIER OFF`, pero no tenía índices filtrados en `PV_CTR_FOL_ASVR`. Por tanto, la combinación que reproduce el fallo de desarrollo no estaba presente en esa lectura. Auditoría productiva sí mostró operaciones exitosas recientes, pero eso no certifica todos los escenarios.
- Referencias GitHub verificadas: API `master=3c25c637`, `main=714a24f4`; Flutter `master=61290a85`, `main=fa994cf9`. Los commits de la imagen productiva (`6bf0a0d7` API y `48052de8` Flutter) son antecesores de `master`; no son antecesores de `main`. Se usó `master` como línea comparable con la imagen desplegada. Esta corrección local y el DDL DEV no están en GitHub ni en la imagen de producción.
- La comprobación SQL productiva no se repitió en esta pasada: el reintento local por script inline fue bloqueado por la revisión automática del shell. Se conserva como evidencia la lectura anterior; la consulta actual de contenedores confirmó que la imagen no cambió.

## Pendiente antes del UAT

El API activo en `127.0.0.1:3000` es un proceso `node dist/main` de `Compilacion_preproduccion`. En la última lectura, `/health/db` devolvió OK, pero el proceso se creó antes de la última escritura de `dist/main.js`; puede servir el build anterior. El intento de reinicio local fue bloqueado por la revisión automática del shell; no se buscó una vía alterna. El usuario debe reiniciar el API al iniciar UAT.

## UAT del titular

Después de reiniciar el API local, en DEV y con usuario/sucursal autorizados:

1. Crear cotización y confirmar que el cliente queda asociado en el mismo folio.
2. Interrumpir o simular timeout después del envío; recuperar el pendiente y comprobar que se devuelve el mismo folio, sin duplicado.
3. Crear devolución con líneas y confirmar su origen/cliente. Revisar que un error controlado no deje cabecera ni líneas parciales.
4. Crear Pago de Servicios, seleccionar cliente y revisar folio, adeudos y permisos de sucursal.

Producción queda fuera de esta validación y sin cambios. Una liberación futura requiere un pase coordinado autorizado; no es una tarea abierta de esta integración local.
