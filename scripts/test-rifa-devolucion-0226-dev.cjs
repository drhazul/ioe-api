// QA manual: datos sintéticos, transacción exterior y rollback obligatorio.
require('reflect-metadata');
const { randomUUID } = require('crypto');
const { DataSource } = require('typeorm');
const { PvDevolucionesService } = require('../dist/modules/pv-devoluciones/pv-devoluciones.service');
const { prepararRifaVenta } = require('../dist/modules/promociones/rifa-venta');

if (process.env.DB_HOST !== '172.16.100.40' || process.env.DB_PORT !== '1434' || process.env.DB_NAME !== 'IOEDESARROLLO' || process.env.NODE_ENV !== 'development') throw Error('Destino de desarrollo incorrecto');
const tag = `QA0226-${randomUUID().replaceAll('-', '').toUpperCase()}`;
const original = `${tag}-VF`;
const devolucion = `${tag}-CP`;
const art = tag.slice(-18);
const cfg = { get: (key) => ({ DB_HOST: process.env.DB_HOST, DB_PORT: process.env.DB_PORT, DB_NAME: process.env.DB_NAME, NODE_ENV: process.env.NODE_ENV, IOE_RIFA_DEVOLUCION_HABILITADA: 'true' })[key] };

async function main() {
  const db = new DataSource({ type:'mssql', host:process.env.DB_HOST, port:1434, database:process.env.DB_NAME, username:process.env.DB_USER, password:process.env.DB_PASS, options:{encrypt:false,trustServerCertificate:true}, requestTimeout:120000, synchronize:false });
  await db.initialize();
  let runner;
  try {
    const [dest] = await db.query('SELECT DB_NAME() db, @@SERVERNAME server');
    if (dest.db !== 'IOEDESARROLLO' || dest.server !== 'dd7842d7ba7e') throw Error('Servidor no autorizado');
    runner = db.createQueryRunner(); await runner.connect(); await runner.startTransaction();
    const [promo] = await runner.query("INSERT dbo.PROMO_CAB(SUC,T_PROM,EST,DESC_PROMO,FCN_INI,FCN_TER) OUTPUT inserted.ID_PROM VALUES('DF01','RIFA',1,@0,DATEADD(day,-1,GETDATE()),DATEADD(day,1,GETDATE()))", [tag]);
    await runner.query('INSERT dbo.PROMO_RIFA_CONFIG(ID_PROM,MONTO_MINIMO,IMPORTE_POR_FOLIO,HABILITADA,TODAS_FORMAS) VALUES(@0,460,460,1,1)', [promo.ID_PROM]);
    await runner.query("INSERT dbo.PROMO_REGLA_CRITERIO(ID_PROM,SUC,ART,EST) VALUES(@0,'DF01',@1,1)", [promo.ID_PROM,art]);
    await runner.query("INSERT dbo.PV_CTR_FOL_ASVR(IDFOL,IDFOLINICIAL,IDFOLORIG,CLIEN,SUC,AUT,ORIGEN_AUT,ESTA,IMPT,IMPP,REQF,OPV,FCN,FCNM) VALUES(@0,@0,NULL,1,'DF01','VF','VF','MB51PROCES',460,460,0,'5057',GETDATE(),GETDATE()),(@1,@1,@2,1,'DF01','DVF','VF','PENDIENTE',0,0,0,'5057',GETDATE(),NULL)", [original,devolucion,original.toLowerCase()]);
    await runner.query("INSERT dbo.PV_TICKET_LOG(ID,IDFOL,UPC,ART,DES,CTD,PVTA,PVTAT) VALUES(@0,@2,@3,@3,'QA 0226',1,400,400),(@1,@2,@3,@3,'QA 0226',0.5,120,60)", [randomUUID(),randomUUID(),original,art]);
    const formTable = await serviceFormTable(runner);
    await runner.query(`INSERT ${formTable}(IDF,IDFOL,FORM,IMPP,IMPC,IMPD,FCN,AUT) VALUES(@0,@1,'TRANSFERENCIA',460,0,460,GETDATE(),'QA0226')`, [randomUUID(),original]);
    const [{fecha}] = await runner.query("SELECT CONVERT(char(10),GETDATE(),23) fecha");
    const emisiones = await prepararRifaVenta(runner,{idfolFinal:original,fechaComercial:fecha,tipo:'VF',ivaIntegrado:0,requiereFactura:false,totalCentavos:46000,formas:[{forma:'TRANSFERENCIA',importeNetoCentavos:46000}]});
    if (!emisiones.some(e=>e.idProm===Number(promo.ID_PROM))) throw Error('No se generó emisión sintética');
    const wrapper = { query:(...a)=>runner.query(...a), connect:async()=>{}, release:async()=>{}, startTransaction:(...a)=>runner.startTransaction(...a), commitTransaction:()=>runner.commitTransaction(), rollbackTransaction:()=>runner.rollbackTransaction(), get isTransactionActive(){return runner.isTransactionActive;} };
    const service = new PvDevolucionesService({query:(...a)=>runner.query(...a),createQueryRunner:()=>wrapper},{log:async()=>{}},cfg);
    await service.seedStagingLines(runner,{idfolDev:devolucion,idfolOrig:original});
    await runner.query('UPDATE dbo.PV_DEV_DET_TMP SET CTDD=DIFD WHERE IDFOLDEV=@0',[devolucion]);
    const result = await service.pagoFinalizar(devolucion,{rqfac:false,formas:[{form:'TRANSFERENCIA',impp:460,aut:'QA0226'}]},{username:'5057',suc:'DF01',roleId:1},null);
    if (Number(result.total)!==460) throw Error('Total de devolución incorrecto');
    const eventos = await runner.query('SELECT TIPO,IMPORTE_ELEGIBLE,CANTIDAD FROM dbo.PROMO_RIFA_EVENTO WHERE ID_PROM=@0 AND IDFOL_ORIGEN=@1 ORDER BY ID_EVENTO',[promo.ID_PROM,original]);
    const lineas = await runner.query('SELECT CTD,CTDDF FROM dbo.PV_TICKET_LOG WHERE IDFOL=@0',[original]);
    console.log(JSON.stringify({result,eventos,lineas}));
    if (lineas.length!==2 || lineas.some(l=>Number(l.CTD)!==Number(l.CTDDF))) throw Error('No se actualizaron cantidades devueltas');
    if (!eventos.some(e=>e.TIPO==='DEVOLUCION' && Number(e.IMPORTE_ELEGIBLE)===0 && Number(e.CANTIDAD)===1)) throw Error('Ajuste RIFA incorrecto');
    const [audit] = await runner.query(`SELECT (SELECT COUNT(*) FROM dbo.PROMO_RIFA_FOLIO WHERE ID_PROM=@0 AND ESTADO='ACTIVO') activos,(SELECT COUNT(*) FROM ${formTable} WHERE IDFOL=@1 AND FORM='TRANSFERENCIA' AND IMPP=-460) pagos,(SELECT COUNT(*) FROM dbo.DAT_MB51 WHERE DOCP=@1) mb51`,[promo.ID_PROM,result.idfolDev]);
    console.log('Verificación:', JSON.stringify(audit));
    console.log('Formas:', JSON.stringify(await runner.query(`SELECT IDFOL,FORM,IMPP,IMPD FROM ${formTable} WHERE IDFOL IN (@0,@1,@2)`,[original,devolucion,result.idfolDev])));
    if (Number(audit.activos)!==0 || Number(audit.pagos)!==1 || Number(audit.mb51)<1) throw Error('Folios, pago o MB51 incorrectos');
  } catch (error) {
    console.error('Error original:', error.message);
    throw error;
  } finally {
    if (runner?.isTransactionActive) {
      try { await runner.rollbackTransaction(); } catch (error) { console.error('Rollback:', error.message); }
    }
    if (runner) await runner.release();
    const [post] = await db.query('SELECT (SELECT COUNT(*) FROM dbo.PV_CTR_FOL_ASVR WHERE IDFOL=@0 OR IDFOLINICIAL=@0 OR IDFOLINICIAL=@1) folios,(SELECT COUNT(*) FROM dbo.PROMO_CAB WHERE DESC_PROMO=@2) promociones',[original,devolucion,tag]);
    await db.destroy();
    if (Number(post.folios)||Number(post.promociones)) throw Error('Rollback dejó residuos');
    console.log('Postflight: sin folios ni promoción sintética.');
  }
}
async function serviceFormTable(runner) {
  const [row] = await runner.query("SELECT OBJECT_ID('dbo.PV_CTR_FOL_FORM_SVR','U') AS svr");
  return row.svr ? 'dbo.PV_CTR_FOL_FORM_SVR' : 'dbo.PV_CTR_FOL_FORM';
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
