# Permisos de Capturas en IOEDESARROLLO

## Alcance

Bundle agrega dos permisos por grupo en `dbo.GRUPMOD_FRONT_PERM` y siete asignaciones de sucursal principal en `dbo.USR_MOD_SUC`. Destino fijo: `172.16.100.40:1434 / IOEDESARROLLO`, instancia SQL `dd7842d7ba7e`.

No modifica schema, permisos legacy ni datos de negocio. No copia expansiones de `DAT_JAA_ALM`. No añade ledger SQL.

## Preflight vivo revisado

Runner bloquea si identidad, schema, llaves, relaciones, módulos, grupos, cohortes o permisos legacy difieren de baseline. Solo acepta `.env` cuya configuración apunte al destino fijo; nunca muestra sus valores.

- `MOD_FRONT`: ID 4 `DAT_CONT_CAPTURA`, activo.
- `MODULO`: ID 9 `capturas`, activo.
- Front groups: role 2 → group 3 `JEFE INV`; role 1002 → group 1003 `TOMADOR INV`. Role 1 Administrador también está en ambos grupos.
- `GRUPMOD_FRONT_PERM`: 2 filas globales al preflight; ninguna para front groups 3/1003 + front module 4.
- `USR_MOD_SUC`: 200 filas globales; ninguna para `DAT_CONT_CAPTURA`.
- Schema verificado: `GRUPMOD_FRONT_PERM` PK `(IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO)`; FKs a vínculo group/front-module y `MODULO`. `USR_MOD_SUC` PK `(MODULO, USUARIO, SUC)`; FKs a `USUARIO.USERNAME` y `DAT_SUC.SUC`. `FCNR` es `datetime2(0)` con default `sysdatetime()`. Sin triggers. FK de UMS usuario conserva `ON UPDATE CASCADE`; demás relaciones usan `NO ACTION`.
- Grupos legacy `JEFE INV`/`TOMADOR INV` tienen grants activos sobre backend `capturas`. Role 2 y role 1002 tienen R/C/U/D activos; role 1 tiene R/C/U activos y D inactivo en group 1003.
- Cohorte front completa: 19 vínculos usuario-grupo (role 1, role 2, role 1002), incluidos usuarios inactivos. Siete candidatos no-admin están activos; sus sucursales coinciden con `USUARIO.SUC` y `DAT_SUC`: IDs `3/DF02`, `1003/DF01`, `2003/DF01`, `3003/DF04`, `3004/DF05`, `3005/DF06`, `29038/DF01`.
- Cohorte no tiene enrolamientos directos activos `USR_GRUPMOD_FRONT`; roles 2/1002 reciben sus grupos 3/1003 desde `ROL_GRUPMOD_FRONT`. Role 1 conserva `ACCESO_TOTAL` group 0. Role 2/1002 no tienen group 0.

## Propuesta

| Grupo front | Front module | Backend module | R | C | U | D | Motivo |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| 3 `JEFE INV` | 4 `DAT_CONT_CAPTURA` | 9 `capturas` | 1 | 1 | 0 | 0 | Controller expone GET y POST; no expone PATCH/PUT/DELETE. |
| 1003 `TOMADOR INV` | 4 `DAT_CONT_CAPTURA` | 9 `capturas` | 1 | 1 | 0 | 0 | Mismo contrato HTTP; U/D legacy no corresponde a método expuesto. |

`GRUPMOD_FRONT_PERM` es permiso de grupo y no modela diferencias entre usuarios del mismo grupo. Role 1 también está enrolado en ambos grupos, además de `ACCESO_TOTAL`; API resuelve `canRead/canCreate/canUpdate/canDelete` como todo permitido para ese grupo explícito. Runner registra cohortes, enrolamientos directos y permiso legacy completo, y detiene migración si aparecen roles activos o enrolamientos directos activos fuera de baseline.

`USR_MOD_SUC` recibe módulo `DAT_CONT_CAPTURA` y una sucursal principal por cada uno de siete IDs. No se amplía alcance con almacenes, zonas ni `DAT_JAA_ALM`.

`DatContCapService.resolveScope` consulta `AccessService.hasExplicitFrontTotal`; si no hay `ACCESO_TOTAL`, lee `USR_MOD_SUC` activo por `MODULO='DAT_CONT_CAPTURA'` y `USUARIO` del JWT. No usa fallback a `USUARIO.SUC`; las siete filas UMS son necesarias para alcance de sucursal de estos usuarios. El guard `CapturasAccessGuard` usa R para GET y C para POST. Actualización/eliminación legacy no se habilitan: controller no expone PUT/PATCH/DELETE. API expone `GET /capturas`, `GET /capturas/conteos-disponibles`, `GET /capturas/summary`, alias `GET /capturas/resumen`, y `POST /capturas`.

## Uso

Desde `ioe-api`:

```powershell
node sql/2026-12-17_capturas_crud_dev/manage-capturas-permissions-dev.cjs
```

Default ejecuta solo SELECT y guarda evidencia privada bajo `ioe-api/.tmp/capturas_crud_permissions_dev/`. Salida informa `writes: 0`. No contiene credenciales.

`--apply` habilita escrituras explícitamente. Antes de insertar, runner repite preflight dentro de transacción `SERIALIZABLE`, toma `sp_getapplock`, compara snapshot y verifica siete usuarios, sus roles, sucursal principal y pertenencia a grupo. Inserta 2 filas CRUD y 7 filas UMS en una transacción; postflight exacto antes de commit. Cada fila recibe un mismo `FCNR` del SQL destino.

`--rollback <manifest.json>` acepta solo manifest producido por este runner. Compara snapshot completo de grupos/roles/usuarios objetivo, permisos CRUD de ambos grupos para módulo front 4, permisos backend legacy y todas las filas UMS de `DAT_CONT_CAPTURA`. Exige que 2 permisos y 7 UMS coincidan en clave, flags/activo y `FCNR`; cualquier drift aborta sin borrar. Luego elimina solo esas nueve filas, confirma preimage dentro de la misma transacción y guarda evidencia de reversa. Si estado ya coincide con preimage, no escribe.

El manifest de rollback se escribe antes de DML y contiene preimage, postimage esperado y SHA-256 de ambos. Si proceso termina tras commit sin escribir resultado final, manifest `APPLYING` permite resolver estado: rollback solo procede cuando la DB coincide exactamente con postimage esperado. Se preserva manifest original.

Prueba local de rollback/failure injection simula error después de primera inserción con transacción mock; no ejecuta DML en SQL. Ejecutar con:

```powershell
node --test sql/2026-12-17_capturas_crud_dev/manage-capturas-permissions-dev.test.cjs
```

## Estado de esta preparación

Preflight inicial fue SELECT-only. El 2026-12-18 `--apply` se ejecutó solo contra `IOEDESARROLLO` (`172.16.100.40:1434`, server `dd7842d7ba7e`): 2 permisos CRUD Front y 7 asignaciones UMS en una transacción. Postimagen exacta coincidió antes de commit; postflight SELECT-only recontó 2+7. Evidencia de run y rollback: `../../.tmp/capturas_crud_permissions_dev/apply_manifest_20261218050326764-579b1bf1.json` y `apply_result_20261218050326764-579b1bf1.json`. No ejecutar contra otro destino; producción fuera de alcance.
