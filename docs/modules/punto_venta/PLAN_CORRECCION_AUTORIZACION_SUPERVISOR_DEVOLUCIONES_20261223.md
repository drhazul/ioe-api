# Plan: autorización de supervisor en devoluciones PV

**Estado:** corrección técnica integrada; UAT física pendiente del titular.  
**Fecha:** 2026-12-23  
**Ámbito:** `Compilacion_preproduccion`, desarrollo.

## Objetivo

Al crear devolución, aceptar contraseña que corresponda a una cuenta activa con rol `SUPERPV`. La autorización se resuelve aparte de la identidad y rol del operador autenticado, que conserva los permisos CRUD ordinarios.

## Hallazgo

`PvDevolucionesService.validateSupervisor` recorría todas las cuentas activas y detenía la búsqueda en la primera contraseña coincidente. Una coincidencia con usuario no supervisor podía rechazar otra coincidencia válida de `SUPERPV`. El mensaje asociaba el fallo al usuario autenticado aunque la función evaluaba la cuenta cuya contraseña coincidió.

La pantalla ya envía `authPassword` en el alta y no impone el rol `SUPERPV` al operador; no requiere cambio funcional Flutter.

## Corrección

- API limita consulta a usuarios activos cuyo rol, normalizado, sea `SUPERPV`.
- API compara `authPassword` contra hashes de ese conjunto y registra como autorizador al supervisor cuya contraseña coincide.
- Si no coincide con un supervisor activo, responde `401 Contraseña de supervisor inválida`.
- Se conserva el control CRUD y de sucursal del operador. No se cambia el rol de usuarios ni se modifica el registro de cuentas.

## Validación técnica

- Jest de devoluciones: 3 suites, 15 pruebas aprobadas; incluye coincidencia con operador no supervisor anterior al supervisor, contraseña válida e inválida.
- `npm run build` de API: aprobado.
- `npm run start:dev`: Nest watch compiló con 0 errores; `GET http://127.0.0.1:3000/health` respondió `200` tras confirmar destino `IOEDESARROLLO`.
- Flutter web debug quedó disponible en `http://127.0.0.1:60029`; GET de raíz respondió `200`.
- `flutter analyze`: sin problemas; `flutter test`: 398 pruebas aprobadas.
- ESLint del nuevo spec: aprobado. ESLint integral del servicio sigue con hallazgos en otras secciones del archivo; no reportó hallazgos dentro del método corregido.
- Preflight SQL SELECT-only fijó `IOEDESARROLLO / dd7842d7ba7e` y encontró 10 cuentas activas `SUPERPV` con hash. No se consultó ni imprimió contraseña.
- Sin POST de alta, generación de folio ni prueba comercial.
- No hay Android físico conectado; web disponible en Chrome para el titular.

La corrida de `npm test` integral se interrumpió al mostrar suites ajenas con nombre de producción; inspección de esas fuentes confirmó `fetch` reemplazado por mocks. La ejecución no tuvo resultado global y queda inconclusa, no aprobada.

## UAT física pendiente

El titular debe iniciar con operador normal de sucursal DF01, capturar un folio de prueba autorizado y proporcionar contraseña de una cuenta activa `SUPERPV` de DF01. Resultado esperado: alta y navegación al detalle; auditoría atribuye autorización al supervisor y mantiene operador de sesión como solicitante. No reutilizar folio de venta sin autorización para esa prueba.

La app debug usa `127.0.0.1:3000` por defecto, válido en la PC que ejecuta API. Para dispositivo Android físico, iniciar Flutter con `--dart-define=API_BASE_URL_DEV=http://<IP_LAN_DE_LA_PC>:3000`; verificar IP y conectividad el día de UAT. No se cambió `.env`.

La corrección queda lista técnicamente; UAT física debe confirmar flujo real con dispositivo, sesión y folio elegidos por el titular.
