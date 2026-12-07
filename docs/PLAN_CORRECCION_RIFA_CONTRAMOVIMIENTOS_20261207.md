# Corrección del cierre RIFA con contramovimientos

Fecha: 2026-12-07

Estado: corrección implementada y validada en desarrollo en rama aislada; despliegue no ejecutado.

## Alcance

Folios reportados: `DF01-20261207-CP-0057` y `DF01-20261207-CP-0088`.

No se ejecutó escritura en IOELOCAL, cierre real, cambio de banderas ni despliegue. La revisión productiva fue de solo lectura. Las pruebas integrales se ejecutaron en IOEDESARROLLO con registros sintéticos dentro de transacciones revertidas.

## Causa confirmada

El cierre invocaba `prepararRifaVenta` con los renglones negativos de compensación de `PV_TICKET_LOG`. La consulta de elegibilidad de RIFA no neteaba `CTD < 0`; el validador rechazaba esos renglones con `RangeError: Renglón elegible inválido`. Los logs de producción registran esa excepción a las 12:55:03 desde `prepararRifaVenta` durante el cierre.

La lectura actual de IOELOCAL en `dd7842d7ba7e` confirma ambos folios `PENDIENTE`, sin que se haya creado un folio final:

| Folio | Renglones positivos/negativos | Cantidad neta | Importe neto |
| --- | ---: | ---: | ---: |
| `DF01-20261207-CP-0057` | 1 / 1 | 0 | $0.00 |
| `DF01-20261207-CP-0088` | 3 / 2 | 1 | $30.00 |

Los contramovimientos de estos folios usan `TICKET_REL` para apuntar a renglones positivos. Son parte válida del cierre de cotizaciones; RIFA debe consumir su saldo neto.

## Corrección implementada

- `src/modules/promociones/rifa-elegibilidad.ts`: considera renglones positivos, resuelve el ID positivo del segmento final de `TICKET_REL`, y resta contramovimientos del mismo folio y artículo (ART o UPC). Calcula importe remanente proporcional para cancelación parcial y excluye saldo cero.
- `src/modules/promociones/rifa-venta.ts`: rechaza vínculos incompatibles o saldos negativos para fallar cerrado y evitar emisión indebida.
- `src/modules/promociones/rifa-venta.spec.ts`: agrega cobertura unitaria de saldo cero, vínculo inválido y cancelación parcial.
- `scripts/test-rifa-contramovimientos-dev.cjs`: auxiliar manual de QA. Exige `172.16.100.40:1434 / IOEDESARROLLO`, usa folios y promociones sintéticos y revierte siempre la transacción. No forma parte del runtime.

No requiere DDL ni cambio Flutter para esta corrección.

## Validación

- `npm run build`: aprobado después del último cambio de fuente.
- Jest focal en worktree limpio de release: 3 suites, 27/27 pruebas aprobadas (`rifa-venta`, cierre de cotizaciones e integración de cierre RIFA).
- Prueba integral contra IOEDESARROLLO: 4 casos aprobados y postflight sin residuos comerciales:
  1. patrón CP-0057: +1/$400 y -1/-$400; cierre CA válido, sin evento RIFA ni folios.
  2. patrón CP-0088: $30 elegibles; cierre CA válido, un evento y un folio RIFA.
  3. cancelación parcial: saldo 1.5 unidades/$150 conservado.
  4. vínculo huérfano: cierre rechazado, cotización permanece pendiente dentro de la transacción.
- Se verificó rollback de cada caso sintético, incluso cuando el cierre fue rechazado.

Los patrones, cantidades y montos de los dos primeros fixtures reproducen los datos leídos de producción; no se copiaron IDs ni se modificaron folios reales.

## Preparación de liberación

Tras actualizar `origin/master`, ambos repositorios están en `master` y coinciden con su remoto (0 commits ahead/behind). El baseline productivo observado usa la imagen coordinada `ioe-allinone:production-1c052fdce950-48052de8dae5`, con API `1c052fd` y Flutter `48052de`.

`git status --short --untracked-files=normal` muestra 405 renglones en `ioe-api` (122 borrados, 67 modificados, 216 no rastreados) y 88 en `ioe_app` (26 borrados, 45 modificados, 17 no rastreados). Incluye artefactos y trabajo amplio de Reloj, Odoo, lealtad y cotizaciones; el servicio de cierre, sus pruebas y SQL también tienen cambios pendientes. Titular autorizó expresamente un pase RIFA-only como excepción: esos cambios permanecen intactos en worktrees originales y quedan fuera de este candidato.

Existe una discrepancia entre instrucción y runtime respecto a RIFA en producción:

- `AGENTS.md` indica producción bloqueada.
- El contenedor productivo observado tiene `IOE_RIFA_VENTA_HABILITADA=true`, `IOE_RIFA_DEVOLUCION_HABILITADA=true` e `IOE_RIFA_CREDITO_HABILITADA=true`; su destino es `production / ioe-sql-standby:1433 / IOELOCAL`.
- El código actual de `isRifaAllowedTarget` permite ese destino productivo cuando la bandera está habilitada.

Titular autorizó preparar esta corrección manteniendo RIFA activa. La autorización cubre este paquete únicamente; no se modificó ninguna bandera ni se ejecutó el despliegue. La diferencia con `AGENTS.md` queda registrada como excepción acotada, sin ampliar a futuros cambios.

El candidato se prepara en worktrees limpios basados exactamente en el baseline productivo:

- API: `C:\Users\DAVID\.codex\worktrees\rifa-contramovimientos\ioe-api`, rama `codex/rifa-contramovimientos-20261207`.
- Flutter Web: `C:\Users\DAVID\.codex\worktrees\rifa-contramovimientos\ioe_app`, misma rama, sin cambios de código para RIFA.
- API incorpora solo consulta/validación RIFA, pruebas, auxiliar QA y este plan. Flutter conserva SHA `48052de`; no hay cambio de UI.
- En esa rama limpia: `npm run build` PASS; Jest 27/27; el auxiliar transaccional pasó los cuatro casos con postflight sin residuos.

### Secuencia cuando se libere el bloqueo

1. En worktree API, ejecutar build, suites focales y los cuatro cierres sintéticos en IOEDESARROLLO; confirmar rollback limpio.
2. Revisar y commitear solo los archivos RIFA autorizados en la rama aislada. Flutter se conserva en SHA productivo `48052de`, sin commit de código porque no hay cambio de interfaz.
3. Ejecutar `deploy/coolify/build-production-image.sh` con ambos SHA y worktrees limpios. La compilación conjunta produce API + Flutter Web y verifica las etiquetas SHA; no inicia contenedores ni despliega.
4. Registrar tag e ID de imagen candidata, conservar baseline `ioe-allinone:production-1c052fdce950-48052de8dae5` para reversión y revisar que el auxiliar QA no entre en runtime.
5. El despliegue productivo queda fuera de esta autorización. Si se autoriza después, pase API + Flutter coordinado, verificar ambas versiones, health y web.
6. Antes de reintentar folios reales, releer estado, folio final, formas de pago y MB51. Reintento productivo requiere autorización operativa explícita.

## Referencias

- `src/modules/promociones/rifa-elegibilidad.ts`
- `src/modules/promociones/rifa-venta.ts`
- `src/modules/promociones/rifa-venta.spec.ts`
- `scripts/test-rifa-contramovimientos-dev.cjs`
- `src/config/rifa-development-target.ts`
