# Parámetros de tiempo de espera de sesión — desarrollo

Destino fijo: servidor SQL dd7842d7ba7e, IP 172.16.100.40:1434, base IOEDESARROLLO.

## Contenido

- 01_apply.sql crea dbo.USUARIO_SESION y dbo.USUARIO_SESION_TIMEOUT_CONFIG, añade el vínculo nullable IDSESION a dbo.USUARIO_TOKEN e inserta política Global habilitada de 15 minutos si aún no existe.
- 02_rollback.sql revierte el DDL solo si no hay sesiones nuevas ni tokens vinculados y la configuración Global no cambió ni hay alcances adicionales.
- run-dev-migration.cjs valida el destino exacto, estima espacio, genera backup full copy-only con checksum y compresión, verifica el backup y ejecuta apply o rollback.

## Aplicación en desarrollo

Desde ioe-api:

    node sql/2026-11-30_session_timeout_dev/run-dev-migration.cjs --apply

El runner exige que .env apunte exactamente a 172.16.100.40:1434/IOEDESARROLLO y que SQL confirme servidor/base, estado ONLINE y escritura. No cambia tokens previos. Evidencia local se escribe en outputs/session_timeout_dev_20261130 sin credenciales.

## Reversa

    node sql/2026-11-30_session_timeout_dev/run-dev-migration.cjs --rollback

La reversa vuelve a generar y verificar backup. Se detiene si existen sesiones, refresh tokens vinculados, cambios administrativos o configuraciones por alcance para conservar relaciones y valores.

## Paso a producción

No ejecutar este paquete en producción. El inventario y secuencia para una futura migración están en ../../docs/INVENTARIO_PARAMETROS_TIEMPO_ESPERA_SESION.md. Producción requiere migración coordinada de SQL, API y App, copia de backup verificada, ventana y autorización.
