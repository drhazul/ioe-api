# Seguimiento: autorización de supervisor en devoluciones PV

**Corte:** 2026-12-23  
**Estado:** integración y pruebas técnicas completadas; UAT física pendiente.

## Hecho

- Se filtró `validateSupervisor` para comparar únicamente hashes de usuarios activos con rol `SUPERPV`.
- La cuenta que opera la pantalla no necesita ese rol para aportar la autorización; conserva sus controles CRUD y de sucursal.
- El modal Flutter y su payload ya separaban `authPassword`; no se modificó código Flutter.
- README API y Front actualizados con el contrato.
- SQL DEV consultado en solo lectura: `IOEDESARROLLO / dd7842d7ba7e`; 10 cuentas activas `SUPERPV`, todas con hash. No se leyó ni imprimió secreto.
- API `npm run start:dev` activa en modo watch; compilación 0 errores y health localhost `200`, sobre `.env` verificado para IOEDESARROLLO.
- Flutter web debug disponible en `http://127.0.0.1:60029`, con respuesta HTTP `200`; Chrome es el dispositivo local detectado, no hay Android físico conectado.
- Sin DDL, DML ni cambio de roles. Ver inventario DB relacionado.

## Evidencia

- Jest focal: `pv-devoluciones.supervisor.spec.ts`, `pv-devoluciones.service.spec.ts` y `devolucion-create-transaction.spec.ts`: 3 suites, 15 pruebas aprobadas.
- `npm run build` API: aprobado.
- ESLint para nuevo spec: aprobado. ESLint de todo el servicio reporta hallazgos fuera del método corregido; no hay diagnósticos en ese método.
- `flutter analyze`: aprobado, sin issues.
- `flutter test`: 398 pruebas aprobadas.
- Suite API integral se interrumpió al mostrar suites con nombres de producción. Revisión de esas fuentes confirmó transporte `fetch` mockeado; no se verificó tráfico a nivel de red. Resultado integral inconcluso.

## Pendiente para titular

Realizar UAT física usando operador normal y contraseña vigente de supervisor `SUPERPV` en DF01, con folio de prueba elegido para esa devolución. Confirmar creación y trazabilidad de operador/autorizador. No se ejecutó una devolución durante esta intervención.

La app debug usa `127.0.0.1:3000` en la PC. Para un Android físico, `API_BASE_URL_DEV` debe apuntar a la IP LAN alcanzable de esa PC; confirmar dirección y firewall antes de UAT. No se cambió `.env`.
