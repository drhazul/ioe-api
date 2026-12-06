# Preparación de release RIFA — 2026-12-05

## Alcance y preservación

Release coordinado de API y Flutter basado en los master de GitHub. Los cambios locales de Odoo y lealtad se conservan en los worktrees originales y se excluyen de este release. Las ramas aisladas de preparación son `release/rifa-20261205` en ambos repositorios. El estado operativo posterior se registra en `outputs/rifa-release-20261205/ESTADO_PASE_20261205.md` del workspace.

## Evidencia inicial

- GitHub y la imagen activa en `.40` coincidían al iniciar: API `27c0843b7a762d612476663b7a8d5eb9fb6fa492`, frontend `7c8c8c01f5b9fc6ab4f4ffa6d19114ce44028639`; imagen `ioe-allinone:production-27c0843b7a76-7c8c8c01f5b9`.
- Consulta de solo lectura desde la API activa: servidor SQL `dd7842d7ba7e`, base `IOELOCAL`, SQL Server `16.0.4255.1`. No existen los objetos `PROMO_RIFA_*` consultados ni `PV_CRED_FECHA_AUDIT`, `PV_CRED_ABONO_REL` o la columna `FCNPGOCRED`. El `sp_ps_pago_finalize` de producción no llama los procedimientos de crédito del entorno de desarrollo.
- Conteo orientativo: 953 grupos de crédito con saldo negativo, 53 con abonos previos; entre estos se encontraron 77 movimientos de abono, 52 con referencia identificable de pago y 25 sin referencia identificada mediante esa consulta. El conteo no certifica elegibilidad ni reconstrucción completa.
- El titular decidió que, cuando no pueda comprobarse la forma de pago de abonos anteriores, se permitirá liquidar y se registrará el caso de rifa para revisión sin emitir folios.
- Lectura adicional agrupó 53 créditos con abonos: 24 tienen al menos una referencia no localizada; 23 tienen al menos un pago con estado histórico `C`; 46 presentan alguna de esas excepciones. `C` requiere conciliación, no se asumió que signifique liquidación válida.
- El titular pidió incluir `PV_CTR_FOL_ASVR.FCNPGOCRED` y el control de pagos de crédito. Debe registrarse al liquidar y preservar fecha inicial ante devoluciones o liquidaciones posteriores, conforme al comportamiento aprobado en desarrollo.

## Actividades del pase

1. Completar selección de bloques de API/Flutter y revisión de dependencias; excluir Odoo y lealtad, incluidos bloques mezclados y pruebas que las importan.
2. Preparar control de crédito y migración acotada para `IOELOCAL`, con trazabilidad de abonos y cola de revisión ante historial no verificable. Conciliar casos con múltiples créditos y servicios. No inferir formas de pago desconocidas.
3. Crear scripts de migración y reversa para RIFA y crédito a partir de preflight, definiendo permisos, hashes, idempotencia y preservación de datos. No copiar datos UAT.
4. Ensayar migración, cierre comercial, devolución, abonos, liquidación, vigencia y reimpresión. Mantener UAT manual pendiente cuando no haya evidencia.
5. Revisar de nuevo producción, respaldos y versiones, construir imagen de ambos commits, publicar master coordinados y desplegar en Coolify; comprobar health y Web.
6. Integrar el master publicado a los worktrees originales, preservando Odoo, lealtad y los demás cambios locales. Resolver conflictos sin pérdida y verificar diferencias.

## Validación en curso

La validación y pendientes de fecha y configuración de crédito se registran en `SEGUIMIENTO_FECHA_LIQUIDACION_RIFA_20261205.md`. Incluye 11 pruebas HTTP/SQL revertidas, prueba sintética de liquidación y nueva deuda y 19 lotes DDL ensayados en esquema sintético. Se restauró además una copia de IOELOCAL en SQL local, se ejecutaron los 19 lotes con rollback y se comprobó el preflight original. Las validaciones no constituyen UAT ni sustituyen el preflight vigente de IOELOCAL.

## Restricciones operativas adicionales

- El titular indicó que `FCNPGOCRED` se consulte solo en base de datos por ahora; no agregarlo a pantalla ni comprobante.
- La compilación de API/frontend e imagen debe realizarse en el equipo local; Docker Desktop se inició localmente. El servidor `.40` no debe compilar la imagen.
- Los respaldos no deben quedar en `.40`. Destino elegido: `\\192.168.10.234\ArchivosUsuarios\IOE_DB_BACKUPS`, separado del almacenamiento fiscal. El traslado de 18 archivos históricos exige comprobar tamaño, SHA-256 y estabilidad antes de retirar cada origen y conservar manifiesto de destino.
- `.40` registró inicialmente 2.2 GB libres. Se creó y verificó un respaldo directamente en almacenamiento externo usando un montaje temporal sin reiniciar SQL. Antes de DDL comprobar su vigencia, identidad y capacidad, y desmontar el acceso temporal al concluir su uso.
- La compuerta SQL `IOE_CREDITOS_RELEASE_CFG.HABILITADO` debe iniciar en cero; activación se coordinará con flags API tras comprobar dependencias. Reversión posterior a uso debe preservar fechas, auditoría, abonos, folios y revisión.
