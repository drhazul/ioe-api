// DEV-only JRQ integration check. All fixture DML runs inside one outer transaction and is rolled back.
require('reflect-metadata');
const fs = require('fs');
const path = require('path');
const { createHash, randomUUID } = require('crypto');
const ExcelJS = require('exceljs');
const { DataSource } = require('typeorm');

require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

if (
  (process.env.NODE_ENV && process.env.NODE_ENV !== 'development') ||
  process.env.DB_HOST !== '172.16.100.40' ||
  String(process.env.DB_PORT) !== '1434' ||
  process.env.DB_NAME !== 'IOEDESARROLLO' ||
  !process.env.DB_USER ||
  !process.env.DB_PASS
) {
  throw new Error(
    'Destino bloqueado: requiere 172.16.100.40:1434/IOEDESARROLLO con ambiente vacío o development.',
  );
}

const { AccessService } = require('../dist/modules/access/access.service');
const { AuditLogEntity } = require('../dist/modules/audit/audit-log.entity');
const { JrqService } = require('../dist/modules/jrq/jrq.service');
const tag = `QA-JRQ-${randomUUID().replaceAll('-', '').toUpperCase()}`;
const keyBase = 100_000_000 + Math.floor(Math.random() * 800_000_000);
const parentBase = 1_100_000_000 + Math.floor(Math.random() * 800_000_000);
const numericKeys = Array.from({ length: 5 }, (_, index) => keyBase + index);
const parentKeys = Array.from({ length: 5 }, (_, index) => parentBase + index);
const fixtures = [
  {
    name: 'JRQ_DEPA',
    fields: ['DEPA', 'DDEPA'],
    key: numericKeys[0],
    description: 'DDEPA',
  },
  {
    name: 'JRQ_SUBD',
    fields: ['SUBD', 'DSUBD', 'DEPA'],
    key: numericKeys[1],
    description: 'DSUBD',
    parent: { table: 'JRQ_DEPA', column: 'DEPA', key: parentKeys[0] },
  },
  {
    name: 'JRQ_CLAS',
    fields: ['CLAS', 'DCLAS', 'SUBD'],
    key: numericKeys[2],
    description: 'DCLAS',
    parent: { table: 'JRQ_SUBD', column: 'SUBD', key: parentKeys[1] },
  },
  {
    name: 'JRQ_SCLA',
    fields: ['SCLA', 'DSCLA', 'CLAS'],
    key: numericKeys[3],
    description: 'DSCLA',
    parent: { table: 'JRQ_CLAS', column: 'CLAS', key: parentKeys[2] },
  },
  {
    name: 'JRQ_SCLA2',
    fields: ['SCLA2', 'DSCLA2', 'SCLA'],
    key: numericKeys[4],
    description: 'DSCLA2',
    parent: { table: 'JRQ_SCLA', column: 'SCLA', key: parentKeys[3] },
  },
  {
    name: 'JRQ_GUIA',
    fields: ['GUIA', 'DESCORT', 'SCLA2'],
    key: `${tag}-GUIA`,
    description: 'DESCORT',
    parent: { table: 'JRQ_SCLA2', column: 'SCLA2', key: parentKeys[4] },
  },
];
const failedGuia = {
  name: 'JRQ_GUIA',
  fields: ['GUIA', 'DESCORT', 'SCLA2'],
  key: `${tag}-GUIA-FAIL`,
  description: 'DESCORT',
  parent: fixtures[5].parent,
};

function fixtureValues(fixture, variant) {
  return {
    [fixture.fields[0]]: fixture.key,
    [fixture.description]: `${tag}-${fixture.name}-${variant}`,
    ...(fixture.parent ? { [fixture.parent.column]: fixture.parent.key } : {}),
  };
}

function fixtureFile(fixture, variant) {
  return xlsx(
    fixture.name,
    fixture.fields,
    fixture.fields.map(
      (field) => fixtureValues(fixture, variant)[field] ?? null,
    ),
  );
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function xlsx(sheet, headers, values) {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(sheet);
  ws.addRow(headers);
  ws.addRow(values);
  const buffer = Buffer.from(await book.xlsx.writeBuffer());
  return {
    buffer,
    originalname: `${sheet}.xlsx`,
    mimetype:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    size: buffer.length,
  };
}

async function main() {
  const db = new DataSource({
    type: 'mssql',
    host: '172.16.100.40',
    port: 1434,
    database: 'IOEDESARROLLO',
    username: process.env.DB_USER,
    password: process.env.DB_PASS,
    schema: 'dbo',
    entities: [AuditLogEntity],
    synchronize: false,
    logging: false,
    options: { encrypt: false, trustServerCertificate: true },
    requestTimeout: 120000,
  });
  let runner;
  let outerStarted = false;
  const hashes = [];
  let forceAuditFailure = false;
  let lockReads = 0;
  let rollbackConfirmed = false;
  let permissionRollbackConfirmed = false;
  let temporaryPermission;
  let failure;
  let report;

  try {
    await db.initialize();
    const [identity] = await db.query(
      'SELECT DB_NAME() AS database_name, @@SERVERNAME AS server_name',
    );
    assert(
      identity?.database_name === 'IOEDESARROLLO' &&
        identity?.server_name === 'dd7842d7ba7e',
      'Identidad real de SQL no autorizada.',
    );

    for (const fixture of [...fixtures, failedGuia]) {
      const keyColumn = fixture.fields[0];
      const [collision] = await db.query(
        `SELECT COUNT(*) AS filas FROM dbo.${fixture.name} WHERE ${keyColumn} = @0`,
        [fixture.key],
      );
      assert(
        Number(collision.filas) === 0,
        `La clave QA de ${fixture.name} ya existe; detener antes de escribir.`,
      );
    }
    for (const fixture of fixtures.filter((item) => item.parent)) {
      const [parent] = await db.query(
        `SELECT COUNT(*) AS filas FROM dbo.${fixture.parent.table} WHERE ${fixture.parent.column} = @0`,
        [fixture.parent.key],
      );
      assert(
        Number(parent.filas) === 0,
        `La clave padre QA de ${fixture.name} ya existe; detener antes de escribir.`,
      );
    }

    const roleRepo = {
      find: ({ where }) =>
        db.query(
          'SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL = @0 AND ACTIVO = 1',
          [where.IDROL],
        ),
    };
    const userRepo = {
      find: ({ where }) =>
        db.query(
          'SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO = @0 AND ACTIVO = 1',
          [where.IDUSUARIO],
        ),
    };
    const access = new AccessService(
      {},
      {},
      {},
      {},
      {},
      {},
      { manager: db.manager },
      roleRepo,
      userRepo,
      {},
      {},
    );

    runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction('SERIALIZABLE');
    outerStarted = true;
    const txManager = {
      query: (...args) => {
        if (typeof args[0] === 'string' && /WITH\s*\(HOLDLOCK\)/i.test(args[0]))
          lockReads += 1;
        return runner.manager.query(...args);
      },
      insert: (entity, values) => {
        if (
          forceAuditFailure &&
          entity === AuditLogEntity &&
          values?.ACTION === 'JRQ_IMPORT'
        ) {
          throw new Error('QA_FORCED_AUDIT_FAILURE');
        }
        return runner.manager.insert(entity, values);
      },
    };
    const [readOnlyPrincipal] = await runner.query(`
      WITH user_assignments AS (
        SELECT IDUSUARIO, IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE ACTIVO = 1
      ), role_assignments AS (
        SELECT IDROL, IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO = 1
      ), effective_assignments AS (
        SELECT u.IDUSUARIO, u.IDROL, ug.IDGRUPMOD_FRONT
        FROM dbo.USUARIO u
        INNER JOIN user_assignments ug ON ug.IDUSUARIO = u.IDUSUARIO
        WHERE NOT EXISTS (
          SELECT 1 FROM user_assignments total
          WHERE total.IDUSUARIO = u.IDUSUARIO AND total.IDGRUPMOD_FRONT = 0
        )
        UNION ALL
        SELECT u.IDUSUARIO, u.IDROL, rg.IDGRUPMOD_FRONT
        FROM dbo.USUARIO u
        INNER JOIN role_assignments rg ON rg.IDROL = u.IDROL
        WHERE NOT EXISTS (SELECT 1 FROM user_assignments direct WHERE direct.IDUSUARIO = u.IDUSUARIO)
          AND NOT EXISTS (
            SELECT 1 FROM role_assignments total
            WHERE total.IDROL = u.IDROL AND total.IDGRUPMOD_FRONT = 0
          )
      )
      SELECT TOP (1) e.IDUSUARIO, e.IDROL,
             MIN(e.IDGRUPMOD_FRONT) AS IDGRUPMOD_FRONT
      FROM effective_assignments e
      INNER JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT = e.IDGRUPMOD_FRONT
      INNER JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT
      INNER JOIN dbo.GRUPMOD_FRONT_MOD gm
        ON gm.IDGRUPMOD_FRONT = p.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT = p.IDMOD_FRONT
      INNER JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT = p.IDMOD_FRONT
      INNER JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO
      INNER JOIN dbo.USUARIO u ON u.IDUSUARIO = e.IDUSUARIO AND u.ESTATUS = N'ACTIVO'
      WHERE p.ACTIVO = 1 AND g.ACTIVO = 1 AND mf.ACTIVO = 1 AND m.ACTIVO = 1
        AND UPPER(LTRIM(RTRIM(mf.CODIGO))) = N'DAT_JAA_CAT'
        AND UPPER(LTRIM(RTRIM(m.CODIGO))) = N'JRQ'
      GROUP BY e.IDUSUARIO, e.IDROL
      HAVING MAX(CONVERT(int, p.CAN_READ)) = 1
         AND MAX(CONVERT(int, p.CAN_CREATE)) = 0
         AND MAX(CONVERT(int, p.CAN_UPDATE)) = 0
         AND MAX(CONVERT(int, p.CAN_DELETE)) = 0
      ORDER BY e.IDUSUARIO`);
    assert(
      readOnlyPrincipal && Number(readOnlyPrincipal.IDGRUPMOD_FRONT) > 0,
      'No hay usuario ordinario activo con permiso JRQ R-only para el ensayo.',
    );
    const principal = readOnlyPrincipal;
    const ordinaryUser = {
      sub: Number(principal.IDUSUARIO),
      roleId: Number(principal.IDROL),
    };
    const flagsBefore = await access.getEffectiveCrudPermissions(
      ordinaryUser,
      'DAT_JAA_CAT',
      'jrq',
      true,
      txManager,
    );
    assert(
      flagsBefore.canRead &&
        !flagsBefore.canCreate &&
        !flagsBefore.canUpdate &&
        !flagsBefore.canDelete,
      'El perfil ordinario real no resolvió R-only antes del ensayo.',
    );
    const readOnlyFlags = 'R=1, C/U/D=0 verificado contra SQL Server';

    const [permission] = await runner.query(
      `SELECT TOP (1) p.IDGRUPMOD_FRONT, p.IDMOD_FRONT, p.IDMODULO,
              p.CAN_READ, p.CAN_CREATE, p.CAN_UPDATE, p.CAN_DELETE
       FROM dbo.GRUPMOD_FRONT_PERM p
       INNER JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT = p.IDMOD_FRONT
       INNER JOIN dbo.MODULO m ON m.IDMODULO = p.IDMODULO
       WHERE p.IDGRUPMOD_FRONT = @0 AND p.ACTIVO = 1
         AND UPPER(LTRIM(RTRIM(mf.CODIGO))) = N'DAT_JAA_CAT'
         AND UPPER(LTRIM(RTRIM(m.CODIGO))) = N'JRQ'`,
      [principal.IDGRUPMOD_FRONT],
    );
    assert(
      permission &&
        Number(permission.CAN_READ) === 1 &&
        Number(permission.CAN_CREATE) === 0 &&
        Number(permission.CAN_UPDATE) === 0 &&
        Number(permission.CAN_DELETE) === 0,
      'La fila CRUD temporal no era R-only; detener sin modificarla.',
    );
    temporaryPermission = {
      groupId: Number(permission.IDGRUPMOD_FRONT),
      frontId: Number(permission.IDMOD_FRONT),
      backendId: Number(permission.IDMODULO),
      before: {
        canRead: Number(permission.CAN_READ),
        canCreate: Number(permission.CAN_CREATE),
        canUpdate: Number(permission.CAN_UPDATE),
        canDelete: Number(permission.CAN_DELETE),
      },
    };
    const serviceDb = { manager: txManager };
    serviceDb.transaction = async (isolation, work) => {
      await runner.startTransaction(isolation);
      try {
        const result = await work(txManager);
        await runner.commitTransaction();
        return result;
      } catch (error) {
        await runner.rollbackTransaction();
        throw error;
      }
    };
    const transactionBoundAccess = {
      getEffectiveCrudPermissions: (
        user,
        frontCode,
        backendCode,
        explicitTotalOnly,
        manager,
      ) =>
        access.getEffectiveCrudPermissions(
          user,
          frontCode,
          backendCode,
          explicitTotalOnly,
          manager ?? txManager,
        ),
    };
    const api = new JrqService(serviceDb, transactionBoundAccess);

    const deniedFile = await fixtureFile(fixtures[0], 'DENEGADO-R-ONLY');
    const deniedPreview = await api.process(
      ordinaryUser,
      fixtures[0].name,
      deniedFile,
      false,
    );
    let deniedReadOnlyApply = false;
    try {
      await api.process(
        ordinaryUser,
        fixtures[0].name,
        deniedFile,
        true,
        deniedPreview.token,
      );
    } catch (error) {
      deniedReadOnlyApply =
        error?.getStatus?.() === 403 &&
        error.message.includes('Faltan permisos');
    }
    assert(
      deniedReadOnlyApply && runner.isTransactionActive,
      'El perfil R-only no fue bloqueado dentro de la transacción.',
    );

    await runner.query(
      `UPDATE dbo.GRUPMOD_FRONT_PERM
       SET CAN_CREATE = 1, CAN_UPDATE = 1
       WHERE IDGRUPMOD_FRONT = @0 AND IDMOD_FRONT = @1 AND IDMODULO = @2`,
      [
        temporaryPermission.groupId,
        temporaryPermission.frontId,
        temporaryPermission.backendId,
      ],
    );
    const flagsForCrud = await access.getEffectiveCrudPermissions(
      ordinaryUser,
      'DAT_JAA_CAT',
      'jrq',
      true,
      txManager,
    );
    assert(
      flagsForCrud.canRead &&
        flagsForCrud.canCreate &&
        flagsForCrud.canUpdate &&
        !flagsForCrud.canDelete,
      'El grupo ordinario no resolvió R+C+U sin D dentro de la transacción.',
    );

    const user = {
      sub: Number(principal.IDUSUARIO),
      roleId: Number(principal.IDROL),
    };
    for (const fixture of fixtures) {
      const createFile = await fixtureFile(fixture, 'ALTA');
      const createPreview = await api.process(
        user,
        fixture.name,
        createFile,
        false,
      );
      assert(
        createPreview.rows.length === 1 &&
          createPreview.rows[0].accion === 'alta',
        `Previsualización de alta falló en ${fixture.name}.`,
      );
      hashes.push(createPreview.token);
      const created = await api.process(
        user,
        fixture.name,
        createFile,
        true,
        createPreview.token,
      );
      assert(created.aplicado, `Alta ${fixture.name} no se aplicó.`);

      const updateFile = await fixtureFile(fixture, 'CAMBIO');
      const updatePreview = await api.process(
        user,
        fixture.name,
        updateFile,
        false,
      );
      assert(
        updatePreview.rows.length === 1 &&
          updatePreview.rows[0].accion === 'actualizacion',
        `Previsualización de cambio falló en ${fixture.name}.`,
      );
      hashes.push(updatePreview.token);
      const updated = await api.process(
        user,
        fixture.name,
        updateFile,
        true,
        updatePreview.token,
      );
      assert(updated.aplicado, `Actualización ${fixture.name} no se aplicó.`);
    }

    const guiaFile = await fixtureFile(failedGuia, 'AUDIT-FAIL');
    const guiaPreview = await api.process(
      user,
      failedGuia.name,
      guiaFile,
      false,
    );
    assert(
      guiaPreview.rows.length === 1 && guiaPreview.rows[0].accion === 'alta',
      'Previsualización de rollback por hoja no produjo alta.',
    );
    hashes.push(guiaPreview.token);
    forceAuditFailure = true;
    let sheetRolledBack = false;
    try {
      await api.process(
        user,
        failedGuia.name,
        guiaFile,
        true,
        guiaPreview.token,
      );
    } catch (error) {
      sheetRolledBack = error.message === 'QA_FORCED_AUDIT_FAILURE';
    } finally {
      forceAuditFailure = false;
    }
    assert(
      sheetRolledBack && runner.isTransactionActive,
      'Fallo de auditoría no revirtió únicamente la transacción de JRQ_GUIA.',
    );

    const insideRows = {};
    for (const fixture of fixtures) {
      const updatedValues = fixtureValues(fixture, 'CAMBIO');
      const [row] = await runner.query(
        `SELECT COUNT(*) AS filas FROM dbo.${fixture.name}
         WHERE ${fixture.fields[0]} = @0 AND ${fixture.description} = @1`,
        [fixture.key, updatedValues[fixture.description]],
      );
      insideRows[fixture.name] = Number(row.filas);
    }
    const [failedGuiaCount] = await runner.query(
      'SELECT COUNT(*) AS filas FROM dbo.JRQ_GUIA WHERE GUIA = @0',
      [failedGuia.key],
    );
    const successfulHashes = hashes.slice(0, fixtures.length * 2);
    const auditSlots = successfulHashes
      .map((_, index) => `@${index}`)
      .join(', ');
    const [auditCount] = await runner.query(
      `SELECT COUNT(*) AS filas FROM dbo.AUDIT_LOG
       WHERE ACTION = N'JRQ_IMPORT' AND ENTIDAD_ID IN (${auditSlots})`,
      successfulHashes,
    );
    assert(
      Object.values(insideRows).every((count) => count === 1) &&
        Number(failedGuiaCount.filas) === 0 &&
        Number(auditCount.filas) === fixtures.length * 2,
      'Una hoja alteró filas de otra, falló la auditoría o la hoja con error dejó datos.',
    );
    assert(
      lockReads >= fixtures.length * 2 + 1,
      'La revalidación transaccional no leyó asignaciones con HOLDLOCK en todas las aplicaciones.',
    );
    report = {
      resultado: 'PASS',
      destino: { servidor: identity.server_name, base: identity.database_name },
      casos: {
        altaYActualizacionMismaHoja: 'PASS',
        hojaIndependienteSinPadres: 'PASS',
        rollbackSoloHojaConFalloAuditoria: 'PASS',
        auditoriaTransaccional: 'PASS',
        locksPermisosTransaccionales: lockReads,
        perfilLecturaReal: readOnlyFlags,
        denegacionAplicarPerfilLectura: 'PASS',
        grupoOrdinarioCRUDTemporal:
          'R=1, C/U=1, D=0; modificación solo dentro de la transacción exterior',
        altasYActualizaciones: Object.fromEntries(
          Object.entries(insideRows).map(([table, count]) => [
            table,
            count === 1 ? 'PASS' : 'FAIL',
          ]),
        ),
        hojasSinPadre: fixtures
          .filter((fixture) => fixture.parent)
          .map((fixture) => fixture.name),
        hojasPersistentesAntesRollback: fixtures.length,
        auditoriasAntesRollback: Number(auditCount.filas),
        guiaConFalloAuditoriaAntesRollback: Number(failedGuiaCount.filas),
      },
      alcanceSqlReal: fixtures.map((fixture) => fixture.name),
      persistencia: 'Rollback exterior obligatorio y verificado en postflight',
      rollbackExteriorVerificado: false,
    };
  } catch (error) {
    failure = error;
  } finally {
    if (outerStarted) {
      if (runner?.isTransactionActive) {
        try {
          await runner.rollbackTransaction();
          rollbackConfirmed = !runner.isTransactionActive;
        } catch (error) {
          failure ??= error;
        }
      }
      if (!rollbackConfirmed) {
        failure ??= new Error(
          'No se confirmó el rollback de la transacción exterior.',
        );
      }
    }
    if (runner) {
      try {
        await runner.release();
      } catch (error) {
        failure ??= error;
      }
    }
    if (db.isInitialized) {
      try {
        const residuals = {};
        for (const fixture of [...fixtures, failedGuia]) {
          const [row] = await db.query(
            `SELECT COUNT(*) AS filas FROM dbo.${fixture.name} WHERE ${fixture.fields[0]} = @0`,
            [fixture.key],
          );
          residuals[
            fixture.name + (fixture === failedGuia ? '_ROLLBACK' : '')
          ] = Number(row.filas);
        }
        let residualAudits = 0;
        if (hashes.length) {
          const auditSlots = hashes.map((_, index) => `@${index}`).join(', ');
          const [row] = await db.query(
            `SELECT COUNT(*) AS filas FROM dbo.AUDIT_LOG
             WHERE ACTION = N'JRQ_IMPORT' AND ENTIDAD_ID IN (${auditSlots})`,
            hashes,
          );
          residualAudits = Number(row.filas);
        }
        permissionRollbackConfirmed = !temporaryPermission;
        if (temporaryPermission) {
          const [permission] = await db.query(
            `SELECT CAN_READ, CAN_CREATE, CAN_UPDATE, CAN_DELETE
             FROM dbo.GRUPMOD_FRONT_PERM
             WHERE IDGRUPMOD_FRONT = @0 AND IDMOD_FRONT = @1 AND IDMODULO = @2`,
            [
              temporaryPermission.groupId,
              temporaryPermission.frontId,
              temporaryPermission.backendId,
            ],
          );
          permissionRollbackConfirmed = Boolean(
            permission &&
            Number(permission.CAN_READ) ===
              temporaryPermission.before.canRead &&
            Number(permission.CAN_CREATE) ===
              temporaryPermission.before.canCreate &&
            Number(permission.CAN_UPDATE) ===
              temporaryPermission.before.canUpdate &&
            Number(permission.CAN_DELETE) ===
              temporaryPermission.before.canDelete,
          );
        }
        const clean =
          Object.values(residuals).every((count) => count === 0) &&
          residualAudits === 0 &&
          permissionRollbackConfirmed;
        if (report) {
          report.postflightSinResiduo = clean ? 'PASS' : 'FAIL';
          report.rollbackExteriorVerificado = rollbackConfirmed;
          report.residuosPostflight = {
            ...residuals,
            auditorias: residualAudits,
          };
          report.permisoTemporalRevertido = permissionRollbackConfirmed
            ? 'PASS'
            : 'FAIL';
        }
        if (!clean)
          failure ??= new Error(
            'Postflight detectó residuos de prueba; requiere revisión manual.',
          );
      } catch (error) {
        failure ??= error;
      }
      try {
        await db.destroy();
      } catch (error) {
        failure ??= error;
      }
    }
  }

  if (failure) throw failure;
  assert(outerStarted, 'No inició transacción exterior de seguridad.');
  const evidenceDir = path.resolve(__dirname, '..', '..', '..', 'outputs');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const evidencePath = path.join(
    evidenceDir,
    `jrq_sql_roundtrip_dev_${stamp}.json`,
  );
  const evidence = {
    ...report,
    generadoUtc: new Date().toISOString(),
    scriptSha256: createHash('sha256')
      .update(fs.readFileSync(__filename))
      .digest('hex'),
  };
  evidence.evidenceSha256 = createHash('sha256')
    .update(JSON.stringify(evidence))
    .digest('hex');
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(
    JSON.stringify({
      ...evidence,
      evidencia: path.relative(
        path.resolve(__dirname, '..', '..', '..'),
        evidencePath,
      ),
    }),
  );
}

main().catch((error) => {
  console.error(`JRQ DEV roundtrip failed: ${error.message}`);
  process.exitCode = 1;
});
