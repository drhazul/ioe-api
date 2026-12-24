# Seguimiento: error de folios de punto de venta

Actualizado: 2026-12-23. Alcance local `Compilacion_preproduccion`.

## Estado por capa

| Capa | Avance | Evidencia |
| --- | ---: | --- |
| Diagnóstico de Cotizaciones | 100% | Error SQL 1934 reproducido con rollback; código previo atrapaba el error y lo convertía en HTTP 400. No apareció el intento exacto en auditoría de fallas. |
| Base de desarrollo | 100% | Trigger con opciones correctas, función de fecha instalada y tabla de idempotencia creada. Postflight actual confirma identidad DEV, objetos y cero filas de ensayo. |
| Backend | 100% | Alta de cotización transaccional/idempotente; devolución transaccional; errores SQL de infraestructura seguros en los tres módulos. Build y 64 pruebas focales aprobados. |
| Frontend | 100% | Alta y cliente en una petición, recuperación tras timeout por usuario; analyze limpio, 7 pruebas aprobadas y hot reload exitoso. |
| Producción | 100% revisión de alcance | Sin cambios. Contenedores API y Front saludables; se compararon sus commits de imagen con `master`/`main` de GitHub. |
| API local cargada con último build | Pendiente | `/health/db` da OK, pero el proceso en `127.0.0.1:3000` se creó antes de la última escritura de `dist/main.js`; puede servir el build anterior. La revisión automática del shell bloqueó el reinicio intentado. |
| UAT del titular | Pendiente | Sin pruebas físicas o funcionales del usuario, según el alcance acordado. |

**Integración de código, BD y pruebas técnicas:** 100%. **Cierre previo a UAT:** 95%; resta recargar el proceso API local. UAT no iniciado.

## Cambios verificados

- DEV `172.16.100.40:1434 / IOEDESARROLLO` (`dd7842d7ba7e`): `trg_pv_ctr_fol_asvr_homologacion` informa `QUOTED_IDENTIFIER=ON` y `ANSI_NULLS=ON`; `fn_ioe_business_datetime` está presente; `PV_COT_CREACION_IDEMPOTENTE` está vacía tras pruebas.
- Cotizaciones usa UUID por intento y operación transaccional; cliente grande (`IDC float`) no se reduce a `int`. Reintento usa misma clave y folio.
- Devoluciones revierte folio, cabecera y líneas ante fallo; evita fallback de colisión fuera de transacción.
- Pago de Servicios conserva su creación y selección posterior de cliente; dependía de la función ausente que ya se instaló en DEV.
- Errores SQL `1934`/infraestructura ya no devuelven 400 ni el texto interno del servidor. SQL de regla (`50000–59999`) permanece 4xx; duplicados `2601/2627` pasan a 409.
- Final API: 10 suites, 64 pruebas aprobadas; build aprobado. Flutter: análisis limpio y 7 pruebas aprobadas. Se corrió `git diff --check` sin hallazgos en los archivos de esta corrección.
- Crapper sin cobertura confirmó complejidad ciclomática menor que 10 en rutinas nuevas de alta automática y mapeo de errores; CRAP con cobertura se reporta N/A. Dryer reportó duplicaciones previas en otras rutinas del servicio; no se tocaron porque no intervienen en este error.

## Producción y GitHub

- `IOELOCAL`, última inspección SQL de solo lectura: función de fecha presente; trigger aún con `QUOTED_IDENTIFIER OFF`; cero índices filtrados en `PV_CTR_FOL_ASVR`. La condición de DEV que rompió (`OFF` + índices filtrados) no estaba presente en esa inspección; no es prueba universal de todos los flujos.
- Contenedores actuales de API y Front: saludables, imagen `ioe-allinone:production-6bf0a0d7fee2-48052de8dae5`. Auditoría productiva anterior mostró altas recientes exitosas de cotización, devolución y PS.
- GitHub: API `master=3c25c637`, `main=714a24f4`; Front `master=61290a85`, `main=fa994cf9`. La imagen corresponde a commits antecesores de `master`, no de `main`. Corrección y DDL DEV no publicados.
- Se rechazó por revisión automática el intento de repetir metadatos SQL de producción desde un script inline. Se conserva la inspección SQL previa; consulta actual de contenedores confirma que la imagen no cambió.

## Registro de trabajo

1. Leí instrucciones aplicables de API/Flutter y conocimiento IOE; revisé código y auditoría. No apareció el evento fallido exacto porque el interceptor común registra éxito, no cada error.
2. Reproduje el error de trigger en transacción DEV; identifiqué además la función de fecha ausente para PS.
3. Guardé preimagen privada, apliqué trigger/función en DEV y documenté recuperación. Luego creé idempotencia para el alta de cotización; no se ejecutó DDL productivo.
4. Cambié backend y Flutter de cotizaciones; volví transaccional el alta de devolución; corregí HTTP classification en cotizaciones, devoluciones y PS para no etiquetar fallas SQL como errores de usuario.
5. Probé permisos, sucursal, reintento, cliente grande, rollback, devolución, pago, colisión, timeout y concurrencia. Pruebas SQL de escritura terminaron con rollback.
6. Comparé API/front locales con refs GitHub y salud de contenedores por consulta de solo lectura. No publiqué cambios.
7. Compilé API y analicé/testeé Flutter. El intento de reinicio API local fue rechazado por revisión automática; el proceso no se detuvo ni se sustituyó.

## Siguiente acción

Recargar el API local antes de UAT; luego, titular valida:

1. Crear cotización y comprobar cliente asociado.
2. Simular timeout y recuperar mismo folio, sin duplicado.
3. Crear devolución con líneas y verificar rollback ante fallo controlado.
4. Crear Pago de Servicios, seleccionar cliente y revisar sucursal/adeudos.

Producción no forma parte de este cierre. Cualquier liberación requerirá autorización y pase coordinado posterior.
