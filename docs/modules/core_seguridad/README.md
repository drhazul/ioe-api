# Core y seguridad (API)

Navega a otros README/AGENTS solo cuando la tarea lo requiera.

Enlaces relacionados:
- README principal de la API: `README.md`
- AGENTS de este módulo: `docs/modules/core_seguridad/AGENTS.md`
- Otros módulos: `docs/modules/base_modulos/README.md`, `docs/modules/punto_venta/README.md`

## Conexion a base de datos
- Driver: `mssql` via TypeORM.
- Config relevante (`database.module.ts`):
- `autoLoadEntities: true`
- `synchronize: false`
- `logging: false`
- `trustServerCertificate: true`
- `encrypt: false`
- Pool:
- `max: 20`
- `acquireTimeoutMillis: 60000`
- `requestTimeout: 120000`

## Variables de entorno
Requeridas:
- `DB_HOST`
- `DB_USER`
- `DB_PASS`
- `DB_NAME`
- `JWT_SECRET`
Opcionales:
- `PORT` (default `3000`)
- `DB_PORT` (default `1433`)
- `DB_SCHEMA` (default `dbo`)
- `JWT_EXPIRES_IN` (default `15m`)
- `REFRESH_EXPIRES_DAYS` (default `30`)
- `CORS_ORIGINS`
- `ADMIN_ROLE_IDS`, `ADMIN_ROLE_ID`, `ADMIN_NIVELES`, `ADMIN_NIVEL`
- `PV_DEV_ORD_BLOCK_THRESHOLD` (default `5`)
- `CFDI_STORAGE_BASE_PATH`, `CFDI_STORAGE_BASE_PATH_ALT`, `CFDI_STORAGE_BASE_PATH_DEV`, `CFDI_STORAGE_BASE_PATH_PROD`, `CFDI_STORAGE_BASE_PATHS`

## Autenticacion y auditoria
- Usuarios con `ESTATUS <> 'ACTIVO'` no pueden iniciar sesion, refrescar token ni usar JWT previamente emitido.
- Intentos de login/refresh/JWT de usuarios inactivos se registran en `AUDIT_LOG` con `ACTION` `LOGIN_DENIED_INACTIVO`, `REFRESH_DENIED_INACTIVO` o `JWT_DENIED_INACTIVO`, modulo `auth`, entidad `USUARIO`, IP y metadata sin password.
- `AuditInterceptor` redacta claves sensibles del body de mutaciones sin distinguir mayúsculas/minúsculas, incluyendo `currentPassword` y `newPassword` antes de serializar `AUDIT_LOG.METADATA_JSON`. Prueba unitaria y build pasaron; DB real no verificada.

## Reglas de autorizacion por sucursal (criticas)
- Inventarios (`DAT_JAA_ALM`): validar `USR_MOD_SUC` para usuarios no-admin.
- Control de cuentas/catalogo cuentas: validar `USR_MOD_SUC` para `DAT_CONS_CTAS`, `DAT_CTRL_CTAS`, `DAT_CTRL_CUENTAS`.
- Caja general: validar `USR_MOD_SUC` para `DAT_FORM_ENTR_OPV`, `DAT_RES_ENTRE_CAJ`, `PV_ENTREGA_CG`.
- Regla transversal: si un usuario no-admin tiene filas activas en `USR_MOD_SUC` para el modulo consultado, esas sucursales son las autorizadas; si no hay filas, fallback a `user.suc`.
- Acceso por sucursal (2026-05-06): `GET /usr-mod-suc` interpreta `depto` como coincidencia por `departamento de usuario OR departamento de módulo front`.
- Exportacion Excel caja general: incluye `REQF` original (`-1/0/1`) y exporta importes como numericos con formato moneda.
- Admin (roleId `1`) mantiene bypass.

## Regla principal FACTURA / FACTURA_VIEW (endpoints, rutas y consultas)
- `FACTURA` (compat: `FACTURACION`, `PV_FACTURACION`, `FACT_IOE`) habilita gestión (emitir/reenviar/cancelar/unificar).
- `FACTURA_VIEW` habilita consulta.
- Admin (`ADMIN_ROLE_IDS`/`ADMIN_NIVELES`, usuario `ADMIN`) tiene bypass total sin requerir `USR_MOD_SUC` ni enrolamiento extra.
- Facturación base no usa `USR_MOD_SUC`; excepción: `REG_SINREQF` sí aplica alcance por sucursal para no-admin.
- `PATCH /facturacion/:idFol/cliente-fiscal` usa gestión `FACTURA` y limita la mutación al cliente relacionado con el folio `PENDIENTE`; el endpoint general `PATCH /factclientshp/:id` conserva su alcance propio por sucursal.
- En unificación (`/facturacion/unificaciones/*`), no restringir por `user.suc` cuando el usuario ya tiene permisos de gestión.



## Tiempo de espera de sesión — preproducción (2026-12-08)

Tiempo de espera de sesión integrado en fuente local de preproducción: política Global, control de inactividad y sesiones vinculadas a JWT. Requiere esquema SQL correspondiente; paquete SQL incluido está restringido a IOEDESARROLLO. Validación integrada y migración del destino pendientes; no desplegar sin revisión y autorización correspondientes.


## Ventas: acceso y validación local (2026-12-11)

Ventas: todas las rutas requieren JWT y acceso efectivo MOD_VENTAS mediante MeService; AdminOnlyGuard conserva excepciones administrativas. Menú general conserva reglas previas. Alcance no admin, incluidos jefe de ventas y usuario 5001, usa USR_MOD_SUC y, sin asignaciones, USUARIO.SUC; Córdoba requiere DF04, DF14 y DF24 autorizadas. Guardado de proyección exige permisos backend de creación y actualización y sucursal autorizada; no admin no puede guardar configuración global sin sucursal. Pruebas locales con mocks y asignaciones DEV verificadas; UAT y migración pendientes.


## Ventas: permisos de operación (2026-12-11)

Ventas: lectura y exportación requieren módulo Front efectivo y alcance por sucursal. Guardado de proyección inserta o actualiza y exige `canCreate && canUpdate` efectivos para el par Front/Backend `MOD_VENTAS`; flags de grants activos se acumulan como en `AccessService`. `USR_MOD_SUC` controla sucursal por separado. Los datos de roles 15011/4002 son snapshot DEV anterior, no revalidado al 2026-12-13. Tests focales 20/20 y build local pasan; DB actual, HTTP/JWT y UAT pendientes.

## Conteos e inventarios — estado local (2026-12-18)

`conteos`, `datcontctrl` y `datdetsvr` consultan CRUD efectivo por Front `DAT_JAA_ALM` y Backend respectivo; las sucursales salen solo de `USR_MOD_SUC.DAT_JAA_ALM`, salvo grupo Front `0` explícito. Se retiró bypass de rol `1` y `SUC=000` para este alcance. GET=R, `upload-items`=C, acciones POST restantes=U; controles y detalles usan CRUD REST estándar. `datestord` no tiene contrato Front/Backend confirmado ni caller Flutter local: sus cinco rutas directas exigen JWT, `AdminOnlyGuard` y `ExplicitFrontTotalGuard`. Clientes HTTP externos siguen sin identificar; no inventar Front ni grants. En DEV solo se aplicó configuración Capturas (`2` permisos CRUD y `7` filas UMS bajo `DAT_CONT_CAPTURA`), no grants de Inventarios. Build y pruebas técnicas pasan; UAT se excluye del cierre técnico.

El editor Flutter antiguo `Permisos por Rol (Backend)` está retirado. Los tres GET legados de permisos por rol/Backend están marcados obsoletos, son de consulta y no participan en la autorización CRUD efectiva. No agregar mutaciones ni retirarlos hasta inventariar clientes HTTP externos.

## Asignación de módulos Front a grupo — compatibilidad

`POST /access/grupos-front/:id/mods` acepta `idModFront` como selección deseada y `expectedIdModFront` como snapshot de la asignación leída. Clientes legados que omiten el snapshot pueden repetir la selección actual o agregar módulos; cualquier solicitud que quite vínculos recibe HTTP 409 y no escribe cambios. Para quitar módulos, enviar snapshot completo vigente. Un snapshot obsoleto también recibe 409. El API conserva vínculos con permisos CRUD configurados: deben revocarse primero en la matriz CRUD.

## CRUD por mapa Front → Backend (2026-12-21)

`front-backend-catalog.ts` define Backends válidos para cada Front. Usuarios no-total con Front sin mapa quedan denegados; no se consulta grant legacy exacto. El grupo Front `0` explícito mantiene acceso total y se evalúa primero. Para Front mapeado, el resolver calcula máximo de cada bandera sobre sus Backends mapeados. UMS sigue siendo control distinto; los Backends obedecen las cuatro banderas efectivas y no codifican topes CRUD por Front. En `datart`, escrituras con `front` explícito validan C/U/D y UMS de ese Front; si se omite `front`, se conserva `DAT_JAA_CAT`. PV_CAJAS y DAT_JAA_TRAS solo consumen lectura desde la UI actual, pero no existe tope CUD por Front en el API.
