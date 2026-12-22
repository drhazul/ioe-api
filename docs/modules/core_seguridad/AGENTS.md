# Core y seguridad (AGENTS API)

Navega a otros README/AGENTS solo cuando sea necesario.

Enlaces relacionados:
- AGENTS principal de la API: `AGENTS.md`
- README de este módulo: `docs/modules/core_seguridad/README.md`
- Otros AGENTS: `docs/modules/base_modulos/AGENTS.md`, `docs/modules/punto_venta/AGENTS.md`

## Conexiones y consultas (estado actual)
- Conexion DB: `type: mssql`, `autoLoadEntities: true`, `synchronize: false`, `logging: false`.
- variables: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME`, `DB_SCHEMA`.
- `trustServerCertificate: true`, `encrypt: false`.
- Acceso a datos: repositorios/QueryBuilder TypeORM para CRUD/catalogos; SQL directo con `dataSource.query` para reportes y compatibilidad legacy.
- Transacciones: `QueryRunner` en inventarios, cargas masivas y operaciones compuestas; SPs para procesos críticos.

## Autenticacion y auditoria
- Mantener bloqueo backend para usuarios con `ESTATUS <> 'ACTIVO'` en login, refresh y validacion JWT.
- Todo intento de ingreso/refresh/JWT de usuario inactivo debe registrar `AUDIT_LOG` sin guardar passwords ni tokens.
- Acciones actuales: `LOGIN_DENIED_INACTIVO`, `REFRESH_DENIED_INACTIVO` y `JWT_DENIED_INACTIVO`.
- `AuditInterceptor` redacta claves sensibles del body de mutaciones case-insensitive; incluye `currentPassword` y `newPassword`. No reintroducir valores de credenciales en metadata/logs. Mantener prueba focal del interceptor; contrastar persistencia DB antes de UAT.

## Regla transversal: autorizacion por sucursal con USR_MOD_SUC
- Si existen filas activas en `USR_MOD_SUC` para `USUARIO+MODULO`, esas son las sucursales permitidas para no-admin.
- Admin (roleId `1`) mantiene bypass.
- Compat legacy: sin filas en `USR_MOD_SUC`, fallback a `user.suc`.
- Validar en backend en lectura y escritura; frontend solo refleja selección permitida.
- Acceso por sucursal (2026-05-06): en `GET /usr-mod-suc`, el filtro `depto` coincide por `DEPARTAMENTO de USUARIO OR DEPTO de MOD_FRONT` para permitir búsquedas cruzadas.

## Regla principal FACTURA / FACTURA_VIEW (obligatoria)
- `FACTURA` (compat: `FACTURACION`, `PV_FACTURACION`, `FACT_IOE`) habilita gestión; `FACTURA_VIEW` habilita consulta.
- Admin (`ADMIN_ROLE_IDS`/`ADMIN_NIVELES`, usuario `ADMIN`) tiene bypass total sin depender de `USR_MOD_SUC`.
- Facturación base no usa `USR_MOD_SUC`; excepción: `REG_SINREQF` sí aplica alcance por sucursal.
- La edición fiscal ligada a folio (`PATCH /facturacion/:idFol/cliente-fiscal`) sigue permiso de gestión `FACTURA`, valida relación cliente-folio y `ESTATUS='PENDIENTE'`; no reutiliza autorización de `FACTURA_MTTOCLIENTE`.
- En unificación de facturación, no restringir por `user.suc` cuando ya hay permisos de gestión.

## Caja General: autorizacion por sucursal
- Autorización no-admin por `USR_MOD_SUC` para `DAT_FORM_ENTR_OPV`, `DAT_RES_ENTRE_CAJ`, `PV_ENTREGA_CG`; fallback a `user.suc` si no hay filas.
- Exportacion Excel global debe incluir `REQF` original y escribir importes como numericos con formato moneda.
- `assertSucursalAccess` debe rechazar sucursales fuera de la interseccion autorizada.



## Tiempo de espera de sesión — preproducción (2026-12-08)

Tiempo de espera de sesión integrado en fuente local de preproducción: política Global, control de inactividad y sesiones vinculadas a JWT. Requiere esquema SQL correspondiente; paquete SQL incluido está restringido a IOEDESARROLLO. Validación integrada y migración del destino pendientes; no desplegar sin revisión y autorización correspondientes.


## Ventas: acceso y validación local (2026-12-11)

Ventas: todas las rutas requieren JWT y acceso efectivo MOD_VENTAS mediante MeService; AdminOnlyGuard conserva excepciones administrativas. Menú general conserva reglas previas. Alcance no admin, incluidos jefe de ventas y usuario 5001, usa USR_MOD_SUC y, sin asignaciones, USUARIO.SUC; Córdoba requiere DF04, DF14 y DF24 autorizadas. Guardado de proyección exige permisos backend de creación y actualización y sucursal autorizada; no admin no puede guardar configuración global sin sucursal. Pruebas locales con mocks y asignaciones DEV verificadas; UAT y migración pendientes.


## Ventas: permisos de operación (2026-12-11)

Ventas: lectura y exportación requieren módulo Front efectivo y alcance por sucursal. Guardado de proyección inserta o actualiza y exige `canCreate && canUpdate` efectivos para el par Front/Backend `MOD_VENTAS`; flags de grants activos se acumulan como en `AccessService`. `USR_MOD_SUC` controla sucursal por separado. Los datos de roles 15011/4002 son snapshot DEV anterior, no revalidado al 2026-12-13. Tests focales 20/20 y build local pasan; DB actual, HTTP/JWT y UAT pendientes.

## Conteos/Inventarios CRUD Front (2026-12-18)
- Obtener banderas efectivas para cada par Front/Backend; no reutilizar un único permiso de `conteos` para permitir operaciones de `datcontctrl` o `datdetsvr`.
- Validar cada lectura/escritura contra UMS `DAT_JAA_ALM`; grupo Front `0` explícito es única excepción de alcance total en estos servicios. No inferir autorización desde rol `1`, `SUC=000` ni sucursal primaria.
- Capturas usa pareja independiente `DAT_CONT_CAPTURA`/`capturas`; `sync-capturas` exige R de Capturas y sucursal asignada a ese módulo.
- `datestord` no usa este contrato ni tiene Front caller local identificado. Las cinco rutas directas requieren `JwtAuthGuard`, `AdminOnlyGuard` y `ExplicitFrontTotalGuard`; ambas condiciones de negocio deben cumplirse. Audiencia HTTP externa sigue sin identificar; no inventar Front ni migrar grants por nombre.
- El control CRUD de Flutter por rol Backend está retirado. Tres GET legados (`/admin/roles/:id/backend-perms`, `/me/backend-perms`, `/access/roles/:id/permisos-backend`) son de consulta y obsoletos; no conceden permisos efectivos ni tienen mutaciones. Conservarlos hasta conocer consumidores HTTP externos.

## CRUD Front por mapa canónico (2026-12-21)
- Agregar cada Front y todos sus Backends funcionales al catálogo; Front sin mapa se deniega para usuarios no-total.
- No restaurar lookup exacto por Backend cuando Front carece de mapa. Grupo Front `0` explícito sigue siendo acceso total.
- Propagar máximo independiente R/C/U/D por Front+grupo a todos sus Backends mapeados. Mantener UMS y reglas de negocio, rol y estado separadas. Las rutas existentes de escritura de catálogo usan DAT_JAA_CAT; no confundir ese contrato con un límite de las banderas heredadas.
- Antes de migrar grants o aplicar deny-by-default fuera de este checkout, revisar consumidores externos y comparar permisos efectivos de ese ambiente.
