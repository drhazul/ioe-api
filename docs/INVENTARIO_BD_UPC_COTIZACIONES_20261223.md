# Inventario BD: UPC de hasta 18 caracteres en cotizaciones

Estado: ampliación aplicada en desarrollo el 2026-12-23; UAT pendiente. Destino: `172.16.100.40:1434 / IOEDESARROLLO`, servidor `dd7842d7ba7e`. Producción fuera de alcance.

| Objeto | Estado observado | Cambio candidato |
|---|---|---|
| `dbo.DAT_ART.UPC` | Era `nvarchar(15) NOT NULL`, parte de PK agrupada `(ART, UPC, SUC)` | Ampliada a `nvarchar(18) NOT NULL`; conserva PK y datos. |
| Índices `DAT_ART` | PK y cinco índices no agrupados incluyen o usan UPC | Preservar definiciones, opciones y estado; comprobar si alteración exige reconstruirlos. |
| `dbo.PV_TICKET_LOG.UPC` | `nvarchar(255) NULL` | Sin alteración prevista. |
| `DAT_ART_MASIVA_TMP.UPC` | `nvarchar(15)` | Staging y captura masiva conservan límite 15. |
| `DAT_ART_MASIVA_AUDIT.UPC_ANTERIOR/UPC_NUEVO` | `nvarchar(18)` | Auditoría conserva valores actuales y propuestos completos hasta 18; migración local existente validó el ancho sin cambiar filas. |
| SP/consumidores | Al menos 30 dependencias SQL identificadas; algunas rutinas usan variables de 15 | Revisar flujo cotizaciones y cargas; no asumir compatibilidad global de todos los módulos. |

No se encontraron FK que referencien `DAT_ART.UPC` en catálogo de DEV. Cotejar nuevamente antes de aplicar. Cualquier script debe abortar por identidad, esquema o dependencia inesperada; usar transacción, timeout corto, recreación fiel de índices si corresponde y pruebas rollback antes de persistir. Registrar preimagen de metadatos y comparación posterior. Reversión de 18 a 15 solo es posible si no existen UPC de más de 15; nunca truncar datos. Necesidad de ventana depende de bloqueos y reconstrucción. Este inventario no autoriza ni define migración productiva.

## Aplicación y evidencia

- Script `sql/2026-12-23_dat_art_upc_18_dev.sql`, ejecutado mediante `scripts/dat-art-upc18-apply-dev.cjs` en transacción con guardas de servidor/base y comparación de metadatos. 202,678 filas y checksum de claves `-281146391` antes y después; 78 filas de metadatos de índices idénticas. Evidencia `outputs/upc_cotizaciones_20261223/prepost_dev.json`.
- Reversa `sql/2026-12-23_dat_art_upc_18_dev_rollback.sql`: aborta si existen UPC de más de 15; reconstruye índices. Ensayo en transacción exterior revirtió a 15, comparó 78 filas de metadatos de índices y luego restauró 18 mediante rollback: `outputs/upc_cotizaciones_20261223/reversa_ensayo_dev.json`. No usar reversa con datos largos; requiere gestionar tales datos mediante operación separada autorizada.
- Prueba técnica con servicio real y SQL: búsqueda 10, 11 y 18 sintético; duplicado rechazado, otra sucursal sin resultado y ticket SQL con UPC íntegro; rollback deja cero filas sintéticas. Evidencia `outputs/upc_cotizaciones_20261223/ensayo_rollback_dev.json`. No prueba flujo HTTP autenticado ni UAT física.
- Entidad y DTO de alta individual admiten 18. La salida de auditoría admite 18; `DAT_ART_MASIVA_TMP` y contrato de carga masiva siguen limitados a 15. No utilizar esa ruta para introducir UPC de 18 hasta adaptación separada. Otros módulos y SP no se certificaron para UPC largos.
