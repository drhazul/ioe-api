// Prueba integral transaccional; requiere conexión directa exclusiva a IOEDESARROLLO.
require('reflect-metadata');
const { randomUUID } = require('crypto');
const { DataSource } = require('typeorm');
const { PvCotizacionesCierreService } = require('../dist/modules/pvctrfolasvr/pv-cotizaciones-cierre.service');

const target = {
  host: String(process.env.DB_HOST ?? '').trim(),
  port: Number(process.env.DB_PORT ?? 0),
  database: String(process.env.DB_NAME ?? '').trim().toUpperCase(),
  nodeEnv: String(process.env.NODE_ENV ?? '').trim().toLowerCase(),
};
if (
  target.host !== '172.16.100.40' ||
  target.port !== 1434 ||
  target.database !== 'IOEDESARROLLO' ||
  target.nodeEnv !== 'development' ||
  !process.env.DB_USER ||
  !process.env.DB_PASS
) {
  throw new Error('Destino bloqueado: esta prueba solo admite 172.16.100.40:1434/IOEDESARROLLO en development.');
}

const tag = `RIFA_REL_QA_${randomUUID().replaceAll('-', '').toUpperCase()}`;
const config = {
  get(key) {
    const values = {
      IOE_RIFA_VENTA_HABILITADA: 'true',
      DB_HOST: target.host,
      DB_PORT: String(target.port),
      DB_NAME: target.database,
      NODE_ENV: target.nodeEnv,
    };
    return values[key];
  },
};

const cases = [
  {
    folio: `${tag}-0057`,
    totalCentavos: 0,
    formas: [],
    lines: [{ ctd: 1, pvta: 400, pvtat: 400 }, { ctd: -1, pvta: 400, pvtat: -400, contra: 0 }],
    expectedCoupons: 0,
    expectedFolios: 0,
    expectedSnapshotLines: 0,
  },
  {
    folio: `${tag}-0088`,
    totalCentavos: 3000,
    formas: [{ form: 'EFECTIVO', impp: 30 }],
    lines: [
      { ctd: 1, pvta: 30, pvtat: 30 },
      { ctd: 0.5, pvta: 220, pvtat: 110 },
      { ctd: -0.5, pvta: 220, pvtat: -110, contra: 1 },
      { ctd: 0.5, pvta: 220, pvtat: 110 },
      { ctd: -0.5, pvta: 220, pvtat: -110, contra: 3 },
    ],
    expectedCoupons: 1,
    expectedFolios: 1,
    expectedSnapshotLines: 1,
    expectedEligible: 30,
  },
  {
    folio: `${tag}-PARTIAL`,
    totalCentavos: 15000,
    formas: [{ form: 'EFECTIVO', impp: 150 }],
    lines: [
      { ctd: 2, pvta: 100, pvtat: 200 },
      { ctd: -0.5, pvta: 100, pvtat: -50, contra: 0 },
    ],
    expectedCoupons: 1,
    expectedFolios: 5,
    expectedSnapshotLines: 1,
    expectedEligible: 150,
    expectedQuantity: 1.5,
  },
  {
    folio: `${tag}-ORPHAN`,
    totalCentavos: 10000,
    formas: [{ form: 'EFECTIVO', impp: 100 }],
    lines: [
      { ctd: 1, pvta: 100, pvtat: 100 },
      { ctd: -0.5, pvta: 100, pvtat: -50, missingContra: true },
    ],
    expectError: 'Contramovimiento RIFA sin vínculo compatible',
    expectedCoupons: 0,
    expectedFolios: 0,
    expectedSnapshotLines: 0,
  },
];

async function main() {
  const db = new DataSource({
    type: 'mssql',
    host: target.host,
    port: target.port,
    username: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: target.database,
    options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
    connectionTimeout: 15000,
    requestTimeout: 120000,
    pool: { max: 4, min: 0, idleTimeoutMillis: 30000 },
    entities: [],
    synchronize: false,
    logging: false,
  });
  await db.initialize();
  try {
    const destination = await db.query('SELECT DB_NAME() AS db, @@SERVERNAME AS server');
    if (destination.length !== 1 || destination[0].db !== 'IOEDESARROLLO' || destination[0].server !== 'dd7842d7ba7e') {
      throw new Error('Preflight SQL no coincide con servidor y base de desarrollo autorizados.');
    }
    const procedure = await db.query("SELECT OBJECT_ID('dbo.sp_pv_cotizacion_cerrar','P') AS cierre, OBJECT_ID('dbo.sp_promo_rifa_emitir','P') AS rifa");
    if (!procedure[0]?.cierre || !procedure[0]?.rifa) throw new Error('Faltan procedimientos de cierre o emisión RIFA en desarrollo.');

    for (const test of cases) {
      const runner = db.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      let promoId;
      let positiveIds = [];
      let caseFailure;
      try {
        const art = `${tag.slice(-12)}${test.folio.endsWith('0057') ? '57' : test.folio.endsWith('0088') ? '88' : '99'}`;
        const promo = await runner.query(
          `INSERT dbo.PROMO_CAB(SUC,T_PROM,EST,DESC_PROMO,FCN_INI,FCN_TER)
           OUTPUT inserted.ID_PROM VALUES('DF01','RIFA',1,@0,DATEADD(day,-1,GETDATE()),DATEADD(day,1,GETDATE()))`,
          [`${tag}-${test.folio.slice(-7)}`],
        );
        promoId = Number(promo[0].ID_PROM);
        await runner.query(
          `INSERT dbo.PROMO_RIFA_CONFIG(ID_PROM,MONTO_MINIMO,IMPORTE_POR_FOLIO,HABILITADA,TODAS_FORMAS)
           VALUES(@0,30,30,1,1)`,
          [promoId],
        );
        await runner.query(
          `INSERT dbo.PROMO_REGLA_CRITERIO(ID_PROM,SUC,ART,EST) VALUES(@0,'DF01',@1,1)`,
          [promoId, art],
        );
        await runner.query(
          `INSERT dbo.PV_CTR_FOL_ASVR(IDFOL,IDFOLINICIAL,CLIEN,SUC,AUT,ORIGEN_AUT,ESTA,IMPT,IMPP,REQF,OPV,FCN,FCNM)
           VALUES(@0,@0,1,'DF01','CP','CA','PENDIENTE',0,0,0,@1,GETDATE(),GETDATE())`,
          [test.folio, tag],
        );
        for (let i = 0; i < test.lines.length; i++) {
          const line = test.lines[i];
          const id = randomUUID();
          if (line.ctd > 0) positiveIds[i] = id;
          const ticketRel = line.missingContra
            ? `FOLIO-ORDEN-ANTERIOR|${randomUUID()}`
            : line.contra == null
              ? 'FOLIO-ORDEN-ANTERIOR'
              : `FOLIO-ORDEN-ANTERIOR|${positiveIds[line.contra]}`;
          await runner.query(
            `INSERT dbo.PV_TICKET_LOG(ID,IDFOL,UPC,ART,DES,CTD,PVTA,PVTAT,TICKET_REL)
             VALUES(@0,@1,@2,@2,'Fixture sintético RIFA',@3,@4,@5,@6)`,
            [id, test.folio, art, line.ctd, line.pvta, line.pvtat, ticketRel],
          );
        }

        const serviceRunner = {
          query: async (...args) => {
            const rows = await runner.query(...args);
            if (typeof args[0] === 'string' && args[0].includes('CONTRAS_INVALIDOS')) {
              console.log(
                `ELEGIBILIDAD ${test.folio}: ${rows.length} renglones ${JSON.stringify(rows)}`,
              );
            }
            return rows;
          },
          connect: async () => undefined,
          release: async () => undefined,
          startTransaction: (...args) => runner.startTransaction(...args),
          commitTransaction: () => runner.commitTransaction(),
          rollbackTransaction: () => runner.rollbackTransaction(),
          get isTransactionActive() { return runner.isTransactionActive; },
        };
        const serviceDataSource = {
          query: (...args) => runner.query(...args),
          createQueryRunner: () => serviceRunner,
        };
        let service = new PvCotizacionesCierreService(serviceDataSource, config);
        if (service.config !== config) {
          service = new PvCotizacionesCierreService(
            serviceDataSource,
            undefined,
            config,
          );
        }
        if (service.config !== config) {
          throw new Error('No se pudo fijar configuración de prueba en servicio de cierre.');
        }
        let result;
        if (test.expectError) {
          let closeError;
          try {
            await service.close(
              test.folio,
              { suc: 'DF01', tipotran: 'CA', rqfac: false, formas: test.formas },
              { username: tag, suc: 'DF01', roleId: 1 },
            );
          } catch (error) {
            closeError = error;
          }
          if (!closeError?.message?.includes(test.expectError)) {
            throw new Error(`Se esperaba rechazo '${test.expectError}' en ${test.folio}; resultado '${closeError?.message ?? 'cierre exitoso'}'.`);
          }
          const original = await runner.query(
            `SELECT ESTA FROM dbo.PV_CTR_FOL_ASVR WHERE IDFOL=@0`,
            [test.folio],
          );
          if (original.length !== 1 || original[0].ESTA !== 'PENDIENTE') {
            throw new Error(`Rechazo dejó folio original cambiado en ${test.folio}.`);
          }
          result = { idfol: test.folio, cuponesRifa: [] };
        } else {
          result = await service.close(
            test.folio,
            { suc: 'DF01', tipotran: 'CA', rqfac: false, formas: test.formas },
            { username: tag, suc: 'DF01', roleId: 1 },
          );
        }
        if (!result.idfol) {
          throw new Error(`Respuesta de cierre inesperada en ${test.folio}.`);
        }
        const cuponesRifa = Array.isArray(result.cuponesRifa)
          ? result.cuponesRifa
          : [];
        const events = await runner.query(
          `SELECT ID_EVENTO,CANTIDAD,IMPORTE_ELEGIBLE FROM dbo.PROMO_RIFA_EVENTO WHERE ID_PROM=@0 AND IDFOL_ORIGEN=@1 AND TIPO='VENTA'`,
          [promoId, result.idfol],
        );
        const snapshots = await runner.query(
          `SELECT IDLINEA_ORIGEN,CTD_ORIGINAL,BASE_ORIGINAL FROM dbo.PROMO_RIFA_LINEA WHERE ID_PROM=@0 AND ID_EVENTO IN (SELECT ID_EVENTO FROM dbo.PROMO_RIFA_EVENTO WHERE ID_PROM=@0 AND IDFOL_ORIGEN=@1)`,
          [promoId, result.idfol],
        );
        const emittedFolios = cuponesRifa.reduce(
          (sum, coupon) => sum + coupon.folios.length,
          0,
        );
        if (!test.expectError && (cuponesRifa.length !== test.expectedCoupons || emittedFolios !== test.expectedFolios)) {
          throw new Error(`Cupones distintos a esperado en ${test.folio}: ${cuponesRifa.length}.`);
        }
        if (snapshots.length !== test.expectedSnapshotLines) {
          throw new Error(`Instantáneas distintas a esperado en ${test.folio}: ${snapshots.length}.`);
        }
        if (test.expectedCoupons === 0 && events.length !== 0) throw new Error(`Se emitió evento para venta totalmente cancelada ${test.folio}.`);
        if (test.expectedCoupons > 0) {
          if (events.length !== 1 || Number(events[0].IMPORTE_ELEGIBLE) !== test.expectedEligible) {
            throw new Error(`Importe/evento de rifa incorrecto en ${test.folio}.`);
          }
          if (test.expectedQuantity != null && Number(snapshots[0].CTD_ORIGINAL) !== test.expectedQuantity) {
            throw new Error(`Cantidad neta incorrecta en ${test.folio}.`);
          }
          if (Number(snapshots.reduce((sum, row) => sum + Number(row.BASE_ORIGINAL), 0)) !== test.expectedEligible) {
            throw new Error(`Base de líneas netas incorrecta en ${test.folio}.`);
          }
        }
        console.log(test.expectError
          ? `CASO ${test.folio}: cierre rechazado por vínculo RIFA inválido; original=PENDIENTE.`
          : `CASO ${test.folio}: cierre CA, RIFA, promociones=${cuponesRifa.length}, folios=${emittedFolios}, snapshots=${snapshots.length}, MB51=${result.mb51?.estado ?? 'n/a'}`);
      } catch (error) {
        caseFailure = error;
      } finally {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        await runner.release();
      }
      const residue = await db.query(
        `SELECT
          (SELECT COUNT(*) FROM dbo.PV_CTR_FOL_ASVR WHERE IDFOL=@0 OR IDFOLINICIAL=@0) folios,
          (SELECT COUNT(*) FROM dbo.PV_TICKET_LOG WHERE IDFOL=@0) lineas,
          (SELECT COUNT(*) FROM dbo.PROMO_CAB WHERE DESC_PROMO=@1) promociones,
          (SELECT COUNT(*) FROM dbo.PROMO_RIFA_EVENTO WHERE ID_PROM=@2) eventos`,
        [test.folio, `${tag}-${test.folio.slice(-7)}`, promoId],
      );
      if (Object.values(residue[0]).some((value) => Number(value) !== 0)) {
        throw new Error(`Rollback dejó residuos después de ${test.folio}.`);
      }
      if (caseFailure) throw caseFailure;
      console.log(`PASS ${test.folio}: rollback verificado.`);
    }
    console.log(`PASS: ${cases.length} cierres sintéticos probados en IOEDESARROLLO; postflight sin residuos comerciales.`);
  } finally {
    await db.destroy();
  }
}

main().catch((error) => {
  console.error(`FALLÓ prueba de desarrollo: ${error?.message ?? error}`);
  process.exitCode = 1;
});
