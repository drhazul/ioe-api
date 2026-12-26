# Modificación masiva de artículos y UPC

Estado: SQL contrato 2 instalado en IOEDESARROLLO y API local compatible reiniciada el 2026-12-22; UAT pendiente. No se ha procesado el archivo de negocio ni desplegado a producción.

La clave física de `DAT_ART` es `(ART, UPC, SUC)`. El procedimiento anterior buscaba con el UPC propuesto y no asignaba UPC, por lo que rechazaba cambios válidos. La nueva versión identifica un único registro por `(SUC, ART)`, permite modificar UPC, conserva `STOCK`, actualiza los demás campos tal como el flujo anterior y establece `MODF=1`. Celdas vacías de otros campos siguen convirtiéndose a `NULL`: revisar el archivo completo antes de procesar; no equivale a un cambio exclusivo de UPC.

`POST /datart/massive-preview` exige lectura y actualización del Front, comprueba alcance de cada sucursal y consulta el catálogo sin insertar staging ni modificar artículos. El interceptor general puede registrar el POST en `AUDIT_LOG`. Devuelve renglón, sucursal, ART, UPC actual, UPC propuesto y estado. La previsualización no reserva registros; procesamiento revalida dentro de transacción y puede dar un resultado distinto si los datos cambian. UPC de Excel debe ser texto, con longitud máxima 15; ART admite 10 caracteres. No se truncan estas claves. `DAT_ART.UPC` y `DAT_ART_MASIVA_AUDIT.UPC_ANTERIOR/UPC_NUEVO` admiten 18 caracteres para conservar y devolver valores existentes; eso no amplía el contrato de entrada masiva.

El procedimiento rechaza artículos inexistentes o ambiguos, UPC ya asignado a otro ART en la sucursal y UPC propuesto para varios ART. Para ART repetido conserva el último renglón; antes la deduplicación incluía también UPC, y ahora abarca todo `(SUC, ART)`. La pantalla exige resolver todos los conflictos antes de procesar. El procedimiento rechaza cambios cuyo UPC anterior aparezca en criterios o beneficios activos, o en lista de configuración activa de promociones. El chequeo es conservador y global porque algunas reglas no se limitan a sucursal. No modifica promociones automáticamente.

La transacción bloquea catálogo de las sucursales implicadas, revalida y guarda preimagen completa JSON y UPC antes/después en `DAT_ART_MASIVA_AUDIT`, con lote, renglón y actor. Error revierte actualización y auditoría. El filtro de artículos procesados continúa usando UPC nuevo desde staging. API y SP exigen contrato 2: versiones incompatibles fallan cerradas. Por el bloqueo de sucursal, medir duración y contención con volumen real en entorno aislado antes de activar.

## Dependencias y límites

En IOEDESARROLLO se observaron columnas UPC también en conteos, tickets, facturación y promociones; `sp_promo_evaluar_folio` usa el UPC del ticket para criterios. No se alteran documentos históricos, capturas ni referencias externas. Para el lote previamente rechazado, consulta de solo lectura encontró cero coincidencias de UPC anterior en criterios activos, beneficios activos y listas de configuración activa; resultado es un corte temporal y debe repetirse antes de cualquier aplicación. No se evaluaron todos los clientes externos, transacciones en curso ni impacto de etiquetas impresas.

La auditoría conserva preimagen y permite preparar reversa específica, pero no constituye rollback automático: antes de revertir, comparar estado actual con el posterior al lote, dependencias, colisiones y movimientos posteriores. No sobrescribir cambios de terceros ni modificar stock histórico.

## Activación futura

Validar identidad y compatibilidad del destino, índices, triggers y clientes; respaldar definición instalada y coordinar ventana. Instalar `sql/DAT_ART_MASIVA_AUDIT_create.sql`, después `sql/sp_datart_massive_apply_create.sql`, y activar API y Flutter compatibles en un mismo pase. No dejar SP contrato 2 con API antigua. La previsualización requiere SQL Server con `OPENJSON` y el SP usa `FOR JSON`; confirmar versión y compatibilidad de cada destino. El despliegue productivo conjunto sigue instrucciones del workspace y no está autorizado por esta tarea.

Ensayo automatizado: `test/datart-massive-isolated.cjs` exige SQL Server desechable en loopback y verificación de hostname; genera datos sintéticos, verifica preview, reglas, preimagen y rollback. No usar contra servidor compartido. Verificar además UAT visual, concurrencia y compatibilidad de consumidores antes de habilitar uso real.

## Activación de desarrollo 2026-12-22

Destino verificado `172.16.100.40:1434 / IOEDESARROLLO`, servidor `dd7842d7ba7e`. Preimagen del procedimiento en `outputs/datart_upc_activation_20261222/sp_datart_massive_apply_before.sql`; scripts de auditoría y SP se instalaron juntos dentro de transacción. API local PID 44292 en puerto 3000: health y Swagger HTTP 200, ruta preview presente y POST sin sesión 401. Frontend puerto 50165 HTTP 200. Lote anterior permanece 459 NO_EXISTE y cero filas en nueva auditoría; ART 3028144 conserva UPC anterior. No se ejecutó carga ni UAT autenticada. Logs locales en `outputs/datart_upc_activation_20261222/`.

## Alineación del contrato de auditoría — 2026-12-25

La definición fuente `sql/DAT_ART_MASIVA_AUDIT_create.sql` y `DatArtService.mapIssues` conservan UPC anterior/nuevo de hasta 18 caracteres. Captura masiva, staging y validación de entrada continúan limitados a 15. La migración `sql/2026-12-25_dat_art_massive_audit_upc18_localclone.sql` tiene guarda exacta `bd47dafbc94c / IOELOCAL`; confirmó las columnas en 18 y fue no-op, sin cambiar filas. Regresión API completa: 225 suites y 1,681 pruebas; build correcto. `.40` y producción no se consultaron ni modificaron en esta corrección. UAT del titular sigue pendiente.
