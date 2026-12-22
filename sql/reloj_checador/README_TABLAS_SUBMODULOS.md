# Esquema de asistencia laboral y tablas compartidas

Inventario mixto histórico de asistencia laboral y tablas compartidas; esta carpeta ya no representa un módulo activo. Se retiraron del árbol local los 15 scripts `sp_att_*` (101–115), su prueba aislada (132), la UI Flutter exclusiva y los DDL exclusivos `001_ATT_POLICY`, `004_ATT_INCIDENCIA`, `005_ATT_DOCUMENTO` y `006_ATT_OVERRIDE`. No se borraron objetos de ninguna base. Los scripts retenidos sostienen contratos usados por `asistencia`, `colaboradores`, `horarios`, `incidencias-vacaciones`, `notificaciones` y `sucursales`; preservar sus contratos.

## Matriz de tablas
| Tabla | Datos que guarda | Submódulo |
|---|---|---|
| `ATT_TIME_LOG` | Marcajes oficiales: usuario, sucursal, tipo (`ENTRADA/SALIDA...`), fecha-hora, GPS, método de autenticación, notas, hash y bloqueo lógico. | Marcaje core |
| `MARCAJES` | Marcajes enriquecidos/inteligentes: `punch_time`, terminal, fotos, modo de verificación, GPS `GEOGRAPHY`, vínculo a `ATT_TIME_LOG`. | Marcaje inteligente / historial |
| `ATT_BIOMETRIC_TEMPLATE` | Plantillas biométricas históricas por usuario (`TEMPLATE`, `HASH`, activo). | Biometría (core) |
| `ATT_PERMISOS_TIPOS` | Catálogo de tipos de permiso (goce de sueldo, justifica asistencia). | Incidencias y vacaciones |
| `ATT_SOLICITUDES` | Solicitudes de permisos/vacaciones con rango, motivo, evidencia y estatus. | Incidencias y vacaciones |
| `ATT_VACACIONES_SALDOS` | Saldos anuales de vacaciones por colaborador (`dias_totales`, `dias_usados`). | Incidencias y vacaciones |
| `COLABORADORES_DOCUMENTOS` | Expediente documental de colaboradores (tipo doc, URL/archivo, metadatos de carga). | Expediente laboral |
| `ATT_ALERTA` | Alertas de asistencia (ej. overtime) con mensaje y metadata JSON. | Alertas y monitoreo |
| `NOTIFICACIONES` | Notificaciones a colaborador/PIN (tipo, título, mensaje, lectura, fechas). | Notificaciones |
| `COLABORADORES` | Maestro laboral: PIN, identidad, sucursal base, contrato y estado. La API local ya no expone privilegios de terminal ni banderas de app/GPS/QR. | Gestión de colaboradores |
| `SUCURSALES` | Catálogo operativo de sucursales (código, nombre, empresa, estado). | Gestión de sucursales |
| `COLABORADORES_SUCURSALES` | Relación N:N colaborador-sucursal para multi-sucursal. | Asignación multi-sucursal |
| `ATT_RULES_HORARIOS` (antes `HORARIOS`) | Definicion de horarios (entrada, salida, tolerancia, almuerzo) + campos absorbidos de ATT_RULES: horas_jornada_minutos, horas_extra_minimo_minutos, horas_extra_requiere_autorizacion, activo, creado_en, actualizado_en. | Gestion de horarios / Motor de reglas |
| `COLABORADORES_HORARIOS` | Relación colaborador-horario con prioridad y activo. | Horarios rotativos |
| `TURNOS_CATALOGO` | Catálogo de turnos semanales LFT (entrada/comida/regreso/salida). | Turnos semanales |
| `HORARIOS_CONFIRMACION` | Confirmaciones semanales de horarios por sucursal/departamento y estatus. | Planeación semanal |
| `ATT_ASISTENCIA_ESTATUS` | Resumen diario calculado por colaborador (min trabajados, extras, retardos, salida temprana, estatus). Campo `pin` eliminado por sensibilidad de datos. | Reporte mensual / nomina |
| `ATT_RULES` | Reglas avanzadas de calculo de asistencia/horas extra por sucursal/horario. Solape parcial con ATT_RULES_HORARIOS (campos absorbidos). | Motor de reglas (legacy) |
| `COMANDOS_ADMS` | Cola de comandos para dispositivos administrados (push operativo a terminales/kioscos). | Operación de dispositivos |
| `LOGS_AUDITORIA` | Bitácora de cambios administrativos con acción, módulo, IP y detalles JSON. | Auditoría funcional |
| `AUDIT_LOGS` | Auditoría extendida de entidades/periodos (antes/después, usuario, timestamps). | Auditoría de cierre |
| `PERIODOS_CIERRE` | Apertura/cierre de periodos de asistencia con motivos y responsables. | Cierres operativos |
| `CONTRATOS` | Contratos de colaborador (inicio, vencimiento, tipo, estatus). | Cumplimiento laboral |
| `HISTORICO_PUESTOS` | Catalogo de sueldos y puestos con relacion a ROL (idrol) e INCENTIVOS (id_incent). Campo `estado` para control de vigencia. | Cumplimiento laboral |
| `FESTIVOS` | Dias festivos (oficiales, empresariales, regionales) con tipo, recurrencia y alcance nacional. | Control de asistencia |
| `INCENTIVOS` | Catalogo de incentivos laborales (porcentaje o importe): capacitacion, apoyo, transporte, etc. | Nomina / compensaciones |
| `ATT_NOM035_RESPUESTAS` | Respuestas de cuestionario NOM-035 por colaborador y fecha. | NOM-035 / auto-servicio |

## Tablas compartidas (integración)
| Tabla compartida | Relación con las funciones retenidas |
|---|---|
| `USUARIO` | Resolver identidad/rol y seguridad de acciones. |
| `ROL` | Normalización de permisos (`admin`, `rrhh`, etc.). |
| `DAT_SUC` | Soporte de catálogo sucursal legado en consultas/mapeos. |

## Nota de compatibilidad
- `BIO_TEMPLATES` y sus rutas de enrolamiento de colaboradores se retiraron de la fuente local. No borrar datos ni tabla en DEV/PROD hasta inventariar contenido, FK y consumidores de cada ambiente.
- `privilegio`, `app_access`, `gps_allowed`, `qr_allowed` y `es_admin_dispositivo` ya no forman parte del contrato/API de Colaboradores; `122_HORARIOS_COLABORADORES_MULTISUC_create.sql` tampoco debe volver a agregar `es_admin_dispositivo`. No hacer DROP de columnas existentes hasta preflight de schema/datos y revisión de clientes externos.
- `ATT_BIOMETRIC_TEMPLATE` queda fuera de este retiro porque `sucursales/auth-manager` aún lo consume; validar ese flujo por separado antes de cualquier cambio.

## Tablas sin consumo runtime directo actual
- `TURNOS_CATALOGO`: en código actual de `horarios` el catálogo se deriva de `HORARIOS` (endpoint `GET /horarios/turnos-catalogo` no consulta esta tabla).
- `HORARIOS_CONFIRMACION`: endpoint `POST /horarios/confirmacion` hoy responde `persisted: false` (sin escritura física).
- `AUDIT_LOGS`: no hay referencias directas en `src/modules/*`; auditoría activa usa `AUDIT_LOG` y `LOGS_AUDITORIA`.
- `HISTORICO_PUESTOS`: reestructurado (puesto -> idrol, +id_incent, +estado, -colaborador_id). COLABORADORES.id_sueldo referencia a HISTORICO_PUESTOS.id.
