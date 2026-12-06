# Fecha de liquidación: validación y preparación de release

## Fuente y alcance

Revisión del documento `DETALLE_FECHA_LIQUIDACION_PAGO_SERVICIOS_20261205.md`, código vigente y consultas de solo lectura a `172.16.100.40:1434 / IOEDESARROLLO`, servidor `dd7842d7ba7e`. La integración comprende campo de fecha, vínculos de abonos y auditoría, configuración de parcialidades por empresa/sucursal, consumidor de Pago de Servicios y RIFA. El alcance excluye los cambios de Odoo y lealtad.

## Estado observado en desarrollo — 2026-12-05

- Existen `PV_CTR_FOL_ASVR.FCNPGOCRED`, `DAT_SUC.IDEMPRESA/CRED_PAGO_PARCIAL/CFG_VERSION`, `DAT_CFG_DEF`, `EMPRESA_CFG`, `EMPRESA_CFG_AUDIT`, `PV_CRED_FECHA_AUDIT`, `PV_CRED_ABONO_REL`, `fn_creditos_config_efectiva`, `sp_ps_creditos_preparar`, `sp_ps_creditos_confirmar` y `sp_ps_pago_finalize`.
- Hay 12 sucursales, todas asociadas a empresa 1 y con excepción `NULL`; la regla vigente es modo EMPRESA con parcialidades permitidas. Las 12 obtienen regla efectiva. El documento inicial hablaba de 11: `DF24` también existe ahora.
- Hay 3,611 folios con fecha. La auditoría registra 3,612 eventos `REGISTRO`, dos `REVERSA_DEV` y un `MEXICO_CIERRE`; no son necesariamente 3,615 folios distintos.
- Venta UAT `DF01-20261205-CA-0001`: saldo cero, dos abonos y `FCNPGOCRED=2026-12-05 17:32:25.507`; auditoría `MEXICO_CIERRE` vincula pago final `DF01-20261205-CA-0003`.
- Hashes de definición observados: `fn_creditos_config_efectiva` `EAD0C8DC4D8C5FF964ED6E1ED0FBABF27C129E99E241C7401CE6ED3FBA5B2EC8`; `sp_ps_creditos_preparar` `2AD10A2523BBB92619632C5FC75CAA49DEFCAFDF4A621A4971AEADEF87B1B271`; `sp_ps_creditos_confirmar` `E9FBF16ABDCD4ED93D253BC4ED772ECBE9FCB5915A435BDD643D4B918C2AA71D`; `sp_ps_pago_finalize` `CDA1E44C0D128DB4BAE5B4AB7FC82D0C4D7D7596BE785EB500122A9F94D122D9`.
- El trigger `trg_pv_ctr_fol_asvr_homologacion` tiene el mismo hash en desarrollo y producción (`98FE8BB3872BCC21600A7950E359B203461B68A650523332657160DC0159AACA`). Lectura productiva halló 952 créditos abiertos con cabecera/cliente coincidentes y ninguno de ellos cambiaría los cuatro campos normalizados por ese trigger según el cálculo observado; un grupo abierto quedó fuera de esa comparación por no coincidir cabecera/cliente. Es una muestra temporal, no garantiza todos los históricos ni reemplaza protección por preimagen.

## Pruebas ejecutadas

- Crédito de prueba del titular: abono parcial sin fecha/emisión; liquidación con fecha, saldo cero y tres folios RIFA.
- Ensayo sintético con SQL derivado de producción y helpers de crédito actuales: parcial, vínculo de abono histórico verificable, liquidación, fecha y auditoría, folios, nueva deuda y liquidación conservando fecha, e historial sin referencia registrado para revisión. Todo con rollback; identidades técnicas avanzaron. La función de reloj productiva se sustituyó por conversión México para el ensayo porque no existe en desarrollo.
- Once casos HTTP/SQL con JWT fixture y rollback: control de acceso, consulta de sucursales, configuración y herencia, conflicto por versión, sucursal ajena, saldo y precheck parcial/total, y contabilidad de devolución parcial/total con fecha preservada o sin inventarla. Postflight: movimientos, fechas, configuración y sucursales con los mismos conteos/valores observados antes. No equivale a UAT autenticada ni al flujo completo de devolución.
- Ejecución combinada en desarrollo de dos créditos con pago parcial y liquidación mixta: la porción de efectivo calculada fue $70 y $35, con dos y un folio respectivamente; rollback confirmado. El borrador de cierre con compuerta de crédito apagada también dejó terminar un pago sintético sin escribir fecha ni vínculo.
- El ensayo de 19 lotes de DDL en esquema sintético, dentro de transacción y con rollback, compiló la estructura de RIFA y configuración de crédito; no demuestra instalación sobre IOELOCAL ni reversa productiva.

## Pendiente antes de producción

1. Validar UAT de pantalla de empresa y sucursal, modos, herencia, bloqueo de parcialidad, comprobantes y fecha en recorridos reales.
2. Probar devolución completa y parcial, reapertura y liquidación posterior en el flujo completo, y conciliación con RIFA, incluido IVA y pagos mixtos.
3. Recalcular candidatos históricos para IOELOCAL con whitelist, hash y preimagen actuales. Los 10,388 grupos excluidos son cifra histórica de desarrollo y no autorizan tratamiento ni establecen conteo productivo actual. No inventar fechas.
4. Revisar y aprobar la migración: 12 sucursales actuales, empresa 1, valor inicial `EMPRESA/true`, permisos, preflight y backup, sin copiar datos UAT. Comparar estructura y hashes justo antes del pase.
5. Ensayar reversiones y concurrencia, activación coordinada API/frontend y postflight. Aún no se ha aplicado DDL en IOELOCAL ni desplegado.
6. El titular confirmó que `FCNPGOCRED` se consultará solo en base de datos por ahora; no se requiere incluirla en comprobante ni pantalla.

La recepción de lealtad C05 mencionada en el documento fuente queda fuera de esta entrega; sus pruebas y aceptación deben seguir su expediente propio.
