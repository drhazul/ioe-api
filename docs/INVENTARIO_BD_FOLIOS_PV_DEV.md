# Inventario de estructura BD: folios de punto de venta

**Destino:** desarrollo `172.16.100.40:1434 / IOEDESARROLLO`, servidor `dd7842d7ba7e`.  
**Aplicado solo en DEV.** No hay DDL ni DML de esta corrección en producción.

## Objetos y estado

| Objeto | Estado / cambio | Esquema y efecto |
| --- | --- | --- |
| `dbo.trg_pv_ctr_fol_asvr_homologacion` | Alterado en DEV; habilitado. `ANSI_NULLS=ON`, `QUOTED_IDENTIFIER=ON`. | El cuerpo se conserva; solo cambia cabecera/opciones de sesión. Hash privado de preimagen: `4f45b2e1a42aa238c5d69019e6d4e9b07075a39d20f3aff4cef61d0ccf828031`. Preflight actual: `QUOTED_IDENTIFIER=ON`, `ANSI_NULLS=ON`, hash `22724a95f59f826c094441091a6750dd82e03917d4d6f3d90cf1c80936a37b5d`. |
| `dbo.fn_ioe_business_datetime` | Creada en DEV desde `sql/2026-11-04_horario_cdmx/clock.sql`; no existía antes. | Función escalar `datetime2(7)` que proyecta un instante UTC a hora comercial de México. SHA-256 de la fuente: `22b2bd6292f5b877bf1f1c45f213e7d82532ec67665904f305a49fbc84c1c6db`. |
| `dbo.PV_COT_CREACION_IDEMPOTENTE` | Creada en DEV; `object_id=1728777266`; cero filas tras las pruebas. | `REQUEST_ID uniqueidentifier NOT NULL` (PK); `IDUSUARIO int NOT NULL`; `SUC nvarchar(20) NOT NULL`; `OPV nvarchar(255) NOT NULL`; `CLIEN float NULL`; `IDFOL nvarchar(255) NOT NULL`; `FCNR datetime2(0) NOT NULL DEFAULT SYSUTCDATETIME()`. No tiene FK ni índices secundarios. La clave conserva relación de reintento y evita que borrar un folio vuelva a habilitar la misma solicitud. SHA-256 del SQL: `a5f40e09c9f2a3e75995262e90a9bab70390f9fb69d834463bd82fc4aa83c46f`. |

Los índices filtrados de `PV_CTR_FOL_ASVR` ya existían en DEV; esta corrección no los crea, altera ni elimina. El trigger debe mantener `QUOTED_IDENTIFIER ON` mientras dependan de esa tabla.

## Aplicación y recuperación

- Preflight actual de trigger y función: `node scripts/folio-pv-correccion-dev.cjs --preflight`.
- Runner de corrección: `node scripts/folio-pv-correccion-dev.cjs --apply`. Verifica host, puerto, base y `@@SERVERNAME`; altera el trigger preservando su cuerpo y crea la función canónica dentro de transacción. La preimagen privada está bajo `outputs/folio_pv_private_backup/`.
- Preflight de tabla de idempotencia: `node scripts/cotizacion-idempotencia-dev.cjs --preflight`. Runner DEV: `node scripts/cotizacion-idempotencia-dev.cjs --apply`; valida identidad y esquema antes de aplicar.
- Recuperar el trigger requiere revisar su preimagen privada y efectos de los índices filtrados antes de restaurar. No deshabilitar trigger/índices para eludir el error.
- Antes de retirar la función, identificar todos sus consumidores. Antes de retirar la tabla, detener escrituras, respaldar y conciliar claves; no borrar solicitudes que aún puedan servir para recuperar una cotización.
- Para migrar a producción se necesita un plan aparte con preflight/backup/postflight y ventana coordinada API + Flutter. No ejecutar estos runners contra producción.

## Postflight DEV

- Identidad vuelve a ser `IOEDESARROLLO / dd7842d7ba7e`.
- Trigger reporta `quoted=true`, `ansi=true`; función está presente.
- Tabla de idempotencia está presente y vacía después de la regresión técnica.
- Cotización, devolución y Pago de Servicios se ensayaron con rollback; no quedó folio de prueba.
