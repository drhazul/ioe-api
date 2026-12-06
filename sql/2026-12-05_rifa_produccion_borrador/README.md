# Candidato SQL RIFA y fecha de crédito

**Estado: candidato verificado en copia restaurada; no ejecutar lotes sueltos.** La aplicación requiere preflight actualizado, respaldo externo vigente y transacción controlada. El nombre histórico del directorio se conserva por compatibilidad con los ensayos. No contiene datos UAT.

Destino planificado: servidor `dd7842d7ba7e`, base `IOELOCAL`, alcanzada por el alias de la API `ioe-sql-standby:1433`. El puerto 1433 del host `.40` corresponde a otra instancia; no usarlo como equivalencia del alias Docker.

## Orden previsto dentro de una transacción externa

1. Ejecutar `00_preflight.sql` como lectura y repetirlo inmediatamente antes de DDL.
2. `01_configuracion.sql`, `02_emisiones.sql`, `05_lineas.sql`, `06_precio_unitario.sql`, `07_evento_credito.sql`, `08_formas_pago.sql`, `09_devolucion_previa.sql`.
3. `04_devolucion.sql`, `07_emitir_credito.sql`, `10_revision.sql`.
4. `11_control_credito.sql`, `15_configuracion_1.sql` a `15_configuracion_4.sql`, `16_configuracion_inicial.sql`.
5. `12_credito_preparar.sql`, `13_credito_confirmar.sql`, `14_sp_ps_pago_finalize.sql`.
6. Revisar estructuras, restricciones, permisos, política de las 12 sucursales y `IOE_CREDITOS_RELEASE_CFG.HABILITADO=0` antes de confirmar transacción. No activar RIFA hasta que API, frontend y control de crédito estén coordinados.

Los archivos son lotes separados. Las comprobaciones de `@@TRANCOUNT`, las transacciones anidadas y los lotes `CREATE PROCEDURE` requieren un ejecutor que mantenga la misma conexión y detecte rollback o pérdida de transacción. Además del ensayo sintético, los 19 lotes se ejecutaron y revirtieron sobre una copia restaurada del respaldo de IOELOCAL en SQL Server Developer local; el preflight original pasó después del rollback. Esa prueba no demuestra recuperación posterior al uso comercial.

Antes de aplicar: comprobar SHA-256 de la definición viva de `sp_ps_pago_finalize`, trigger, objetos y whitelist con `00_preflight.sql`; respaldar `IOELOCAL` directamente fuera de `.40`, usar `COPY_ONLY`, `CHECKSUM`, `COMPRESSION` y `RESTORE VERIFYONLY`; repetir preflight inmediatamente antes de DDL. El rollback debe conservar fecha, abonos, eventos y folios ya utilizados; no ejecutar reversas destructivas si existen registros.

El SQL actual de desarrollo contiene lógica adicional de Odoo y lealtad en el cierre de pagos. El candidato `14_sp_ps_pago_finalize.sql` se elaboró desde la definición productiva observada, con bloques acotados para crédito; no incluye esos módulos. La función de reloj productiva no existe en desarrollo y se sustituyó únicamente durante el ensayo sintético; debe verificarse su existencia en el preflight real.

La reconstrucción de fechas históricas se evaluará por separado con diagnóstico de solo lectura y whitelist fresca. No trasladar registros UAT ni inferir fechas. La marca de revisión por abonos sin historia verificable registra la incidencia y no emite folios.
