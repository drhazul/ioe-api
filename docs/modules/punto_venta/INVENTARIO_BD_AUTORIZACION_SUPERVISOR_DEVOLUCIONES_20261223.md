# Inventario BD: autorización de supervisor en devoluciones PV

**Fecha:** 2026-12-23  
**Destino de verificación:** `IOEDESARROLLO / dd7842d7ba7e`  
**Estado:** sin cambios de base de datos requeridos o aplicados.

## Objetos revisados por el flujo

La API ya consulta `dbo.USUARIO` y `dbo.ROL`, usando `USUARIO.ESTATUS`, `USUARIO.PASSWORD_HASH`, `USUARIO.IDROL` y `ROL.CODIGO`. La corrección agrega filtro al SELECT existente: usuario activo y código de rol `SUPERPV`, normalizado.

## Cambios persistentes

| Tipo | Cambio |
|---|---|
| DDL | Ninguno |
| DML | Ninguno |
| Roles, contraseñas o cuentas | Ninguno |
| Procedimientos, funciones, índices o permisos SQL | Ninguno |
| Script de migración | No aplica |

## Evidencia

Preflight de solo lectura verificó identidad `IOEDESARROLLO / dd7842d7ba7e` y contó 10 cuentas activas con rol `SUPERPV`; las 10 tenían hash. No se seleccionaron hashes en la salida, compararon contraseñas contra datos de cuentas ni ejecutaron escrituras.

La prueba automatizada usa hashes sintéticos con bcrypt. No cambia datos de desarrollo.
