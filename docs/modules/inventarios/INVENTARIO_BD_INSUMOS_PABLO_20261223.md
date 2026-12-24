# Inventario BD — integración Insumos modificaciones-pablo

## Destino y evidencia

Consulta SELECT-only ejecutada el 2026-12-23 en `172.16.100.40:1434`, base `IOEDESARROLLO`, servidor `dd7842d7ba7e`, SQL Server `16.0.4255.1`, estado `ONLINE`. El preflight exige esta identidad y no imprime credenciales.

- Esquema, claves, índices, relaciones, dependencias y permisos (postflight): [`outputs/insumos_db_inventory_readonly_dev_1798057852950.json`](../../../outputs/insumos_db_inventory_readonly_dev_1798057852950.json). Primera inspección equivalente: `outputs/insumos_db_inventory_readonly_dev_1798056796298.json`.
- Aplicación de permisos DEV: [`outputs/insumos_crud_permissions_dev/apply_1798056607035.json`](../../../outputs/insumos_crud_permissions_dev/apply_1798056607035.json).
- Script de consulta: [`scripts/insumos-db-inventory-readonly-dev.cjs`](../../../scripts/insumos-db-inventory-readonly-dev.cjs).
- Fuente de esquema: `sql/2026-12-15_insumo_hist.sql` y `sql/2026-12-15_jao_insumo_modulos.sql`, tomados de `origin/modificaciones-pablo` (`c30984949e40e1c337b29bdd5800d56c2116bca6`). No se ejecutaron porque objetos y enlaces ya existían.

## Objetos encontrados

| Objeto | Uso y estructura verificada | Restricciones / índices |
|---|---|---|
| `dbo.INSUMO_HIST` | `ID bigint`; `SUC varchar(10)`; `LAB nvarchar(100)`; `ART nvarchar(10)`; `DESC nvarchar(255)`; `CTDA decimal(18,3)`; `COLAB nvarchar(150)`; `COLAB_ID nvarchar(50)` nullable; `FCND datetime2(0)` default `SYSDATETIME()`; `DOC nvarchar(30)` nullable; `IDPD bigint` nullable. | PK `PK_INSUMO_HIST(ID)`; unique filtered index `UX_INSUMO_HIST_DOC_IDPD(DOC,IDPD)` cuando ambos no son NULL; índices `IX_INSUMO_HIST_SUC_FCND`, `IX_INSUMO_HIST_SUC_ART`, `IX_INSUMO_HIST_SUC_COLAB`. Sin FK ni trigger. 2 filas existentes; 0 pares duplicados DOC/IDPD. |
| `dbo.TRASPASO_CTRL_DOCPRE` | Encabezado por `DOC nvarchar(30)`; contiene estatus, origen/destino de almacén y sucursal, documentos fuente, cantidades, importe, usuario y confirmación de artículos. | PK `PK_TRASPASO_CTRL_DOCPRE(DOC)`; índices `IX_TRASPASO_CTRL_DOCPRE_FECHA(FCND,DOC)` y `IX_TRASPASO_CTRL_DOCPRE_TAB_ALM(ALM_ENT,ESTATUS,FCND)`; FK `ESTATUS→TRASPASO_ESTATUS.DESC`. Sin triggers observados. |
| `dbo.TRASPASO_DET_ART` | Detalle por `IDPD bigint`; `DOC nvarchar(30)`; `ART nvarchar(50)`; `CTD decimal(18,3)`; `USR_R nvarchar(100)` nullable; `FCN_CONT datetime2(0)` nullable; `INCLUIR bit`, estatus, importe, existencias, descripción y usuario de liberación. | PK `PK_TRASPASO_DET_ART(IDPD)`; índice `IX_TRASPASO_DET_ART_DOC(DOC,IDPD)`; FK `DOC→TRASPASO_CTRL_DOCPRE.DOC` y `ESTATUS→TRASPASO_ESTATUS.DESC`. Sin triggers observados. `USR_R` y `FCN_CONT` existen; integración no requiere agregar columna. |
| `dbo.TRASPASO_STOCK_ALMACEN` | Movimiento local de inventario por `ID`, documento, artículo, sucursal, almacén, cantidad/importe y fecha. | PK `PK_TRASPASO_STOCK_ALMACEN(ID)`; índice `IX_TRASPASO_STOCK_ALMACEN_UBICACION_ART(SUC,ALMACEN,ART) INCLUDE CTDA`; unique `UQ_TRASPASO_STOCK_ALMACEN_DOC_ART_UBICACION(DOC,ART,SUC,ALMACEN)`. El inventario reportó dependencia de `sp_dat_mb52_resumen`. |

`TRASPASO_CTRL_DOCPRE` y `TRASPASO_DET_ART` no tienen una FK declarada desde `INSUMO_HIST`; la app enlaza el historial por DOC e IDPD. El inventario reporta también una referencia de `INSUMO_HIST` a sí misma; no se encontró DDL o trigger que exija un cambio, y no se interpreta como una relación que autorice borrar historia.

## Catálogo y audiencia DEV

| Front | `IDMOD_FRONT` | Grupo activo | `IDMODULO` / Backend | Permisos efectivos escritos |
|---|---:|---|---|---|
| `DAT_JAO_INSUMO` | 21011 | 7003 `JEFE TALLER` | 2041 `traspasos-almacenes` | R |
| `DAT_JAO_INSUMO_MAQUILADO` | 22014 | 9004 `ENC MAQUILA` | 2041 `traspasos-almacenes` | R, C |
| `DAT_JAO_INSUMO_BISELADO` | 22015 | 9005 `ENC BISEL` | 2041 `traspasos-almacenes` | R, C |

Los tres grupos tienen un enrolamiento activo por rol y cero enrolamientos directos activos de usuario. No había filas `USR_MOD_SUC` para los tres Front. API mantiene `AccessService`: usa asignaciones activas del Front cuando existan y, si no, sucursal primaria válida del usuario; `000` no concede alcance general.

`GRUPMOD_FRONT_PERM` usa clave primaria compuesta (`IDGRUPMOD_FRONT`,`IDMOD_FRONT`,`IDMODULO`) y flags `CAN_READ/CAN_CREATE/CAN_UPDATE/CAN_DELETE/ACTIVO`. No se crearon módulos, grupos, membresías, asignaciones UMS ni objetos funcionales en esta integración. Los tres grants se insertaron en una transacción; preimagen vacía. Cierre y verificación posteriores confirmaron exactamente esas tres filas.

## Cambios y recuperación

Único cambio realizado a IOEDESARROLLO: tres filas CRUD anteriores, mediante `scripts/insumos-crud-permissions-apply-dev.cjs`, que verifica base y servidor. Ningún dato de inventario o historial cambió. No hubo migración de esquema ni operación en producción.

- Reversa: `sql/2026-12-23_insumos_crud_permisos_dev_rollback.sql`. El script exige la misma identidad y las tres filas con flags exactos antes de borrar; si configuración cambió, aborta. No elimina tabla ni datos.
- Preflight/postflight de esquema: volver a ejecutar `node scripts/insumos-db-inventory-readonly-dev.cjs`; detenerse ante identidad distinta, columnas diferentes, tablas faltantes o índices/constraints inesperados.
- Si un entorno aún no contiene `INSUMO_HIST` o los Front, revisar primero los dos SQL idempotentes versionados. Comparar esquema exacto y nombres/grupos esperados antes de aplicar; el script de permisos requiere Front, grupo, Backend y enlaces preexistentes. No usar estos scripts contra producción sin autorización específica, plan de respaldo/recuperación y revisión coordinada.

## Límites

La consulta valida metadatos y conteos, no prueba flujo de usuario ni ejecución funcional sobre documentos reales. No se escribió una prueba transaccional a la BD; la idempotencia y alcance se validan con pruebas unitarias de API. UAT visual y funcional queda a cargo del titular.
