// Ensayo transaccional sintético en IOEDESARROLLO; no ejecutar en producción.
require('dotenv').config({ path: '../../ioe-api/.env' });
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const sql = require('mssql');
const { enlazarAbonosHistoricos } = require('../dist/modules/promociones/rifa-abonos-historicos');
const { prepararRifaLiquidaciones } = require('../dist/modules/promociones/rifa-creditos');

async function main() {
  if (process.env.DB_HOST !== '172.16.100.40' || Number(process.env.DB_PORT) !== 1434 || process.env.DB_NAME !== 'IOEDESARROLLO') throw Error('DESTINO_INCORRECTO');
  const pool = await new sql.ConnectionPool({ server:process.env.DB_HOST, port:Number(process.env.DB_PORT), user:process.env.DB_USER, password:process.env.DB_PASS, database:process.env.DB_NAME, options:{encrypt:false,trustServerCertificate:true}, requestTimeout:30000 }).connect();
  const tx = new sql.Transaction(pool);
  let active = false;
  const token = `RIFAQA-${randomUUID()}`;
  const credito = `${token}-CA-CRED`, pago1 = `${token}-CA-P1`, pago2 = `${token}-CA-P2`;
  const creditoSinHistorial = `${token}-CA-CRED2`, pago3 = `${token}-CA-P3`, pago4 = `${token}-CA-P4`;
  const creditoSinControl = `${token}-CA-CRED3`, pago5 = `${token}-CA-P5`;
  const creditoA = `${token}-CA-MA`, creditoB = `${token}-CA-MB`, pagoM1 = `${token}-CA-MP1`, pagoM2 = `${token}-VF-MP2`;
  const dir = path.join(process.cwd(),'sql','2026-12-05_rifa_produccion_borrador');
  try {
    const pre = (await pool.request().query(`SELECT DB_NAME() db,@@SERVERNAME servidor,
      OBJECT_ID('dbo.sp_ps_creditos_preparar_qa') p1,
      OBJECT_ID('dbo.sp_ps_creditos_confirmar_qa') p2,
      OBJECT_ID('dbo.sp_ps_pago_finalize_rifa_qa') p3,
      OBJECT_ID('dbo.IOE_CREDITOS_RELEASE_CFG') config`)).recordset[0];
    if (pre.db !== 'IOEDESARROLLO' || pre.servidor !== 'dd7842d7ba7e' || pre.p1 || pre.p2 || pre.p3 || pre.config) throw Error('PREFLIGHT_INCOMPATIBLE');
    await tx.begin(); active = true;
    await new sql.Request(tx).query('CREATE TABLE dbo.IOE_CREDITOS_RELEASE_CFG(ID tinyint PRIMARY KEY,HABILITADO bit NOT NULL); INSERT dbo.IOE_CREDITOS_RELEASE_CFG VALUES(1,1);');
    const names = [
      ['12_credito_preparar.sql','sp_ps_creditos_preparar'],
      ['13_credito_confirmar.sql','sp_ps_creditos_confirmar'],
      ['14_sp_ps_pago_finalize.sql','sp_ps_pago_finalize'],
    ];
    for (const [file,name] of names) {
      let ddl = fs.readFileSync(path.join(dir,file),'utf8').replace(/IOELOCAL/g,'IOEDESARROLLO');
      if (name === 'sp_ps_pago_finalize') ddl = ddl.replace(/dbo\.sp_ps_pago_finalize\b/g,'dbo.sp_ps_pago_finalize_rifa_qa');
      ddl = ddl.replace('CONVERT(datetime, dbo.fn_ioe_business_datetime(SYSUTCDATETIME()))',
        "CONVERT(datetime, SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)')");
      ddl = ddl.replace(/dbo\.sp_ps_creditos_preparar\b/g,'dbo.sp_ps_creditos_preparar_qa')
        .replace(/dbo\.sp_ps_creditos_confirmar\b/g,'dbo.sp_ps_creditos_confirmar_qa');
      await new sql.Request(tx).query(ddl);
    }
    const revisionDdl=fs.readFileSync(path.join(dir,'10_revision.sql'),'utf8').replace(/IOELOCAL/g,'IOEDESARROLLO');
    await new sql.Request(tx).query(revisionDdl);
    await new sql.Request(tx).input('credito',sql.NVarChar,credito).input('pago1',sql.NVarChar,pago1).input('pago2',sql.NVarChar,pago2).query(`
      DECLARE @now datetime=CONVERT(datetime,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
      INSERT dbo.PV_CTR_FOL_ASVR(IDFOL,IDFOLINICIAL,CLIEN,SUC,ESTA,AUT,ORIGEN_AUT,IMPT,IMPP,FPGO,REQF,FCN,FCNM)
      VALUES(@credito,@credito,350295,'DF01','MB51PROCES','CA','CA',100,100,'FINALIZADO',0,@now,@now),
        (@pago1,@pago1,350295,'DF01','PENDIENTE','CR','CA',40,0,NULL,0,@now,@now),
        (@pago2,@pago2,350295,'DF01','PENDIENTE','CR','CA',60,0,NULL,0,@now,@now);
      INSERT dbo.DAT_CTRL_CTAS(NDOC,CTA,CLIENT,FCND,CLSD,IDFOL,RTXT,IMPT,SUC)
      VALUES(CONVERT(nvarchar(255),NEWID()),'101001002',350295,@now,'602',@credito,'Fixture control credito',-100,'DF01');
      INSERT dbo.PV_CTR_FOL_FORM(IDF,IDFOL,FORM,IMPP,IMPC,IMPD,FCN)
      VALUES(CONVERT(nvarchar(255),NEWID()),@credito,'CREDITO',100,0,100,@now);
      INSERT dbo.PV_TICKET_LOG(ID,IDFOL,UPC,ART,DES,CTD,CTDDF,PVTA,PVTAT,ORD)
      VALUES(CONVERT(nvarchar(255),NEWID()),@credito,'RIFAQA','RIFAQA','Fixture rifa',1,0,100,100,NULL),
        (CONVERT(nvarchar(255),NEWID()),@pago1,'CR','CR-QA','Fixture CR',1,0,40,40,@credito),
        (CONVERT(nvarchar(255),NEWID()),@pago2,'CR','CR-QA','Fixture CR',1,0,60,60,@credito);`);
    const promo=(await new sql.Request(tx).query(`
      DECLARE @now datetime=CONVERT(datetime,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
      INSERT dbo.PROMO_CAB(SUC,T_PROM,EST,FCN_INI,FCN_TER,DESC_PROMO,DETALLE_PROMO,F_PGO)
      OUTPUT inserted.ID_PROM VALUES('DF01','RIFA',1,DATEADD(day,-1,@now),DATEADD(day,1,@now),'RIFA QA RELEASE','Fixture','TODO')`)).recordset[0].ID_PROM;
    await new sql.Request(tx).input('promo',sql.Int,promo).query(`
      INSERT dbo.PROMO_RIFA_CONFIG(ID_PROM,MONTO_MINIMO,IMPORTE_POR_FOLIO,HABILITADA,TODAS_FORMAS) VALUES(@promo,0,50,1,1);
      INSERT dbo.PROMO_REGLA_CRITERIO(ID_PROM,SUC,ART,EST) VALUES(@promo,'DF01','RIFAQA',1);`);
    async function pagar(id, importe, formas=[{form:'EFECTIVO',impp:importe,aut:null}]) {
      const result = await new sql.Request(tx).input('id',sql.NVarChar,id)
        .input('formas',sql.NVarChar(sql.MAX),JSON.stringify(formas))
        .query("EXEC dbo.sp_ps_pago_finalize_rifa_qa @IDFOL=@id,@FORMAS_JSON=@formas,@USER='QA_DEV'");
      if (result.recordset?.[0]?.IDFOL !== id) throw Error('FOLIO_PAGO_NO_CONCILIA');
    }
    async function estado() {
      return (await new sql.Request(tx).input('credito',sql.NVarChar,credito).query(`
        SELECT p.FCNPGOCRED,
          (SELECT SUM(CONVERT(decimal(19,4),IMPT)) FROM dbo.DAT_CTRL_CTAS WHERE CTA='101001002' AND IDFOL=@credito AND CLIENT=350295) SALDO,
          (SELECT COUNT(*) FROM dbo.PV_CRED_ABONO_REL WHERE IDFOL_CREDITO=@credito AND ANULADO=0) ABONOS,
          (SELECT COUNT(*) FROM dbo.PV_CRED_FECHA_AUDIT WHERE IDFOL=@credito AND POLITICA_FECHA='MEXICO_CIERRE') FECHAS
        FROM dbo.PV_CTR_FOL_ASVR p WHERE p.IDFOL=@credito`)).recordset[0];
    }
    await pagar(pago1,40);
    const parcial = await estado();
    if (Number(parcial.SALDO)!==-60 || parcial.ABONOS!==1 || parcial.FECHAS!==0 || parcial.FCNPGOCRED!=null) throw Error('ABONO_PARCIAL_INCORRECTO');
    const executor={query:async(text,params=[])=>{const req=new sql.Request(tx);params.forEach((v,i)=>req.input(String(i),v));return (await req.query(text)).recordset||[];}};
    if ((await prepararRifaLiquidaciones(executor,pago1)).emisiones.length!==0) throw Error('ABONO_PARCIAL_EMITIO');
    // Simula un abono antiguo sin vínculo estructurado; solo afecta el fixture.
    await new sql.Request(tx).input('credito',sql.NVarChar,credito).input('pago',sql.NVarChar,pago1)
      .query('DELETE FROM dbo.PV_CRED_ABONO_REL WHERE IDFOL_CREDITO=@credito AND IDFOL_PS=@pago');
    await enlazarAbonosHistoricos(executor,credito);
    if ((await estado()).ABONOS!==1) throw Error('ABONO_HISTORICO_NO_ENLAZADO');
    await pagar(pago2,60);
    const liquidado = await estado();
    if (Number(liquidado.SALDO)!==0 || liquidado.ABONOS!==2 || liquidado.FECHAS!==1 || liquidado.FCNPGOCRED==null) throw Error('LIQUIDACION_INCORRECTA');
    const rifa=await prepararRifaLiquidaciones(executor,pago2);
    if (rifa.revisiones.length || rifa.emisiones.filter(e=>e.idProm===promo).length!==1) throw Error('EMISION_NO_CONCILIA');
    const emitidos=(await new sql.Request(tx).input('promo',sql.Int,promo).input('credito',sql.NVarChar,credito)
      .query("SELECT COUNT(*) n FROM PROMO_RIFA_FOLIO f JOIN PROMO_RIFA_EVENTO e ON e.ID_EVENTO=f.ID_EVENTO_EMISION WHERE e.ID_PROM=@promo AND e.IDFOL_ORIGEN=@credito AND f.ESTADO='ACTIVO'")).recordset[0].n;
    if (emitidos!==2) throw Error('CANTIDAD_FOLIOS_INCORRECTA');
    await new sql.Request(tx).input('credito',sql.NVarChar,credito).input('pago',sql.NVarChar,pago4).query(`
      DECLARE @now datetime=CONVERT(datetime,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
      INSERT dbo.PV_CTR_FOL_ASVR(IDFOL,IDFOLINICIAL,CLIEN,SUC,ESTA,AUT,ORIGEN_AUT,IMPT,IMPP,FPGO,REQF,FCN,FCNM)
      VALUES(@pago,@pago,350295,'DF01','PENDIENTE','CR','CA',20,0,NULL,0,@now,@now);
      INSERT dbo.DAT_CTRL_CTAS(NDOC,CTA,CLIENT,FCND,CLSD,IDFOL,RTXT,IMPT,SUC)
      VALUES(CONVERT(nvarchar(255),NEWID()),'101001002',350295,@now,'602',@credito,'Fixture deuda posterior',-20,'DF01');
      INSERT dbo.PV_TICKET_LOG(ID,IDFOL,UPC,ART,DES,CTD,CTDDF,PVTA,PVTAT,ORD)
      VALUES(CONVERT(nvarchar(255),NEWID()),@pago,'CR','CR-QA','Fixture CR',1,0,20,20,@credito);`);
    await pagar(pago4,20);
    const reliquidado=await estado();
    if (Number(reliquidado.SALDO)!==0 || reliquidado.ABONOS!==3 || reliquidado.FECHAS!==1 ||
        new Date(reliquidado.FCNPGOCRED).getTime()!==new Date(liquidado.FCNPGOCRED).getTime()) throw Error('FECHA_ORIGINAL_NO_CONSERVADA');
    if ((await prepararRifaLiquidaciones(executor,pago4)).emisiones.length!==0) throw Error('RELIQUIDACION_DUPLICO_RIFA');
    await new sql.Request(tx).input('credito',sql.NVarChar,creditoSinHistorial).input('pago',sql.NVarChar,pago3).query(`
      DECLARE @now datetime=CONVERT(datetime,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
      INSERT dbo.PV_CTR_FOL_ASVR(IDFOL,IDFOLINICIAL,CLIEN,SUC,ESTA,AUT,ORIGEN_AUT,IMPT,IMPP,FPGO,REQF,FCN,FCNM)
      VALUES(@credito,@credito,350295,'DF01','MB51PROCES','CA','CA',100,100,'FINALIZADO',0,@now,@now),
            (@pago,@pago,350295,'DF01','PENDIENTE','CR','CA',60,0,NULL,0,@now,@now);
      INSERT dbo.DAT_CTRL_CTAS(NDOC,CTA,CLIENT,FCND,CLSD,IDFOL,RTXT,IMPT,SUC)
      VALUES(CONVERT(nvarchar(255),NEWID()),'101001002',350295,@now,'602',@credito,'Fixture cargo',-100,'DF01'),
            (CONVERT(nvarchar(255),NEWID()),'101001002',350295,@now,'601',@credito,'Abono antiguo sin referencia',40,'DF01');
      INSERT dbo.PV_CTR_FOL_FORM(IDF,IDFOL,FORM,IMPP,IMPC,IMPD,FCN)
      VALUES(CONVERT(nvarchar(255),NEWID()),@credito,'CREDITO',100,0,100,@now);
      INSERT dbo.PV_TICKET_LOG(ID,IDFOL,UPC,ART,DES,CTD,CTDDF,PVTA,PVTAT,ORD)
      VALUES(CONVERT(nvarchar(255),NEWID()),@credito,'RIFAQA','RIFAQA','Fixture rifa',1,0,100,100,NULL),
            (CONVERT(nvarchar(255),NEWID()),@pago,'CR','CR-QA','Fixture CR',1,0,60,60,@credito);`);
    await pagar(pago3,60);
    const pendiente=await prepararRifaLiquidaciones(executor,pago3);
    if (pendiente.emisiones.some(e=>e.idProm===promo) || !pendiente.revisiones.some(e=>e.idProm===promo && e.idfolOrigen===creditoSinHistorial)) throw Error('REVISION_HISTORICA_INCORRECTA');
    const revision=(await new sql.Request(tx).input('promo',sql.Int,promo).input('credito',sql.NVarChar,creditoSinHistorial)
      .query("SELECT ESTADO,MOTIVO FROM dbo.PROMO_RIFA_REVISION WHERE ID_PROM=@promo AND IDFOL_ORIGEN=@credito")).recordset;
    if (revision.length!==1 || revision[0].ESTADO!=='PENDIENTE' || revision[0].MOTIVO!=='HISTORIAL_ABONOS_NO_VERIFICABLE') throw Error('REVISION_NO_PERSISTIDA');
    await new sql.Request(tx).input('a',sql.NVarChar,creditoA).input('b',sql.NVarChar,creditoB)
      .input('p1',sql.NVarChar,pagoM1).input('p2',sql.NVarChar,pagoM2).query(`
      DECLARE @now datetime=CONVERT(datetime,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
      INSERT dbo.PV_CTR_FOL_ASVR(IDFOL,IDFOLINICIAL,CLIEN,SUC,ESTA,AUT,ORIGEN_AUT,IMPT,IMPP,FPGO,REQF,FCN,FCNM)
      VALUES(@a,@a,350295,'DF01','MB51PROCES','CA','CA',100,100,'FINALIZADO',0,@now,@now),
            (@b,@b,350295,'DF01','MB51PROCES','CA','CA',50,50,'FINALIZADO',0,@now,@now),
            (@p1,@p1,350295,'DF01','PENDIENTE','CR','CA',60,0,NULL,0,@now,@now),
            (@p2,@p2,350295,'DF01','PENDIENTE','CR','CA',90,0,NULL,0,@now,@now);
      INSERT dbo.DAT_CTRL_CTAS(NDOC,CTA,CLIENT,FCND,CLSD,IDFOL,RTXT,IMPT,SUC)
      VALUES(CONVERT(nvarchar(255),NEWID()),'101001002',350295,@now,'602',@a,'Fixture cargo',-100,'DF01'),
            (CONVERT(nvarchar(255),NEWID()),'101001002',350295,@now,'602',@b,'Fixture cargo',-50,'DF01');
      INSERT dbo.PV_CTR_FOL_FORM(IDF,IDFOL,FORM,IMPP,IMPC,IMPD,FCN)
      VALUES(CONVERT(nvarchar(255),NEWID()),@a,'CREDITO',100,0,100,@now),
            (CONVERT(nvarchar(255),NEWID()),@b,'CREDITO',50,0,50,@now);
      INSERT dbo.PV_TICKET_LOG(ID,IDFOL,UPC,ART,DES,CTD,CTDDF,PVTA,PVTAT,ORD)
      VALUES(CONVERT(nvarchar(255),NEWID()),@a,'RIFAMULTIQA','RIFAMULTIQA','Fixture rifa A',1,0,100,100,NULL),
            (CONVERT(nvarchar(255),NEWID()),@b,'RIFAMULTIQA','RIFAMULTIQA','Fixture rifa B',1,0,50,50,NULL),
            (CONVERT(nvarchar(255),NEWID()),@p1,'CR','CR-A','Fixture CR A',1,0,40,40,@a),
            (CONVERT(nvarchar(255),NEWID()),@p1,'CR','CR-B','Fixture CR B',1,0,20,20,@b),
            (CONVERT(nvarchar(255),NEWID()),@p2,'CR','CR-A','Fixture CR A',1,0,60,60,@a),
            (CONVERT(nvarchar(255),NEWID()),@p2,'CR','CR-B','Fixture CR B',1,0,30,30,@b);`);
    const promoMixta=(await new sql.Request(tx).query(`
      DECLARE @now datetime=CONVERT(datetime,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
      INSERT dbo.PROMO_CAB(SUC,T_PROM,EST,FCN_INI,FCN_TER,DESC_PROMO,DETALLE_PROMO,F_PGO)
      OUTPUT inserted.ID_PROM VALUES('DF01','RIFA',1,DATEADD(day,-1,@now),DATEADD(day,1,@now),'RIFA QA MIXTA','Fixture','TODO')`)).recordset[0].ID_PROM;
    await new sql.Request(tx).input('promo',sql.Int,promoMixta).query(`
      INSERT dbo.PROMO_RIFA_CONFIG(ID_PROM,MONTO_MINIMO,IMPORTE_POR_FOLIO,HABILITADA,TODAS_FORMAS) VALUES(@promo,0,25,1,0);
      INSERT dbo.PROMO_REGLA_CRITERIO(ID_PROM,SUC,ART,EST) VALUES(@promo,'DF01','RIFAMULTIQA',1);
      IF (SELECT COUNT(*) FROM dbo.DAT_FORM WHERE FORM='EFECTIVO' AND ESTADO=1)<>1 THROW 57090,'Forma EFECTIVO ambigua',1;
      INSERT dbo.PROMO_RIFA_FORMA(ID_PROM,IDFORM) SELECT @promo,IDFORM FROM dbo.DAT_FORM WHERE FORM='EFECTIVO' AND ESTADO=1;`);
    await pagar(pagoM1,60);
    if ((await prepararRifaLiquidaciones(executor,pagoM1)).emisiones.length) throw Error('ABONO_MULTIPLE_EMITIO');
    await pagar(pagoM2,90,[{form:'EFECTIVO',impp:45,aut:null},{form:'TARJETA',impp:45,aut:'REF-QA'}]);
    const mix=await prepararRifaLiquidaciones(executor,pagoM2);
    if (mix.revisiones.length || mix.emisiones.filter(e=>e.idProm===promoMixta).length!==2) throw Error('CREDITOS_MULTIPLES_NO_EMITIDOS');
    const mixRows=(await new sql.Request(tx).input('promo',sql.Int,promoMixta).query(`
      SELECT IDFOL_ORIGEN,IMPORTE_ELEGIBLE,CANTIDAD FROM PROMO_RIFA_EVENTO WHERE ID_PROM=@promo ORDER BY IDFOL_ORIGEN`)).recordset;
    const resA=mixRows.find(r=>r.IDFOL_ORIGEN===creditoA),resB=mixRows.find(r=>r.IDFOL_ORIGEN===creditoB);
    if (!resA||!resB||Number(resA.IMPORTE_ELEGIBLE)!==70||resA.CANTIDAD!==2||Number(resB.IMPORTE_ELEGIBLE)!==35||resB.CANTIDAD!==1) throw Error('PRORRATA_MULTIPLE_INCORRECTA');
    await new sql.Request(tx).input('credito',sql.NVarChar,creditoSinControl).input('pago',sql.NVarChar,pago5).query(`
      UPDATE dbo.IOE_CREDITOS_RELEASE_CFG SET HABILITADO=0 WHERE ID=1;
      DECLARE @now datetime=CONVERT(datetime,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
      INSERT dbo.PV_CTR_FOL_ASVR(IDFOL,IDFOLINICIAL,CLIEN,SUC,ESTA,AUT,ORIGEN_AUT,IMPT,IMPP,FPGO,REQF,FCN,FCNM)
      VALUES(@credito,@credito,350295,'DF01','MB51PROCES','CA','CA',100,100,'FINALIZADO',0,@now,@now),
            (@pago,@pago,350295,'DF01','PENDIENTE','CR','CA',100,0,NULL,0,@now,@now);
      INSERT dbo.DAT_CTRL_CTAS(NDOC,CTA,CLIENT,FCND,CLSD,IDFOL,RTXT,IMPT,SUC)
      VALUES(CONVERT(nvarchar(255),NEWID()),'101001002',350295,@now,'602',@credito,'Fixture cargo',-100,'DF01');
      INSERT dbo.PV_TICKET_LOG(ID,IDFOL,UPC,ART,DES,CTD,CTDDF,PVTA,PVTAT,ORD)
      VALUES(CONVERT(nvarchar(255),NEWID()),@pago,'CR','CR-QA','Fixture CR',1,0,100,100,@credito);`);
    await pagar(pago5,100);
    const sinControl=(await new sql.Request(tx).input('credito',sql.NVarChar,creditoSinControl).query(`
      SELECT p.FCNPGOCRED,(SELECT COUNT(*) FROM dbo.PV_CRED_ABONO_REL WHERE IDFOL_CREDITO=@credito) ABONOS,
        (SELECT SUM(CONVERT(decimal(19,4),IMPT)) FROM dbo.DAT_CTRL_CTAS WHERE IDFOL=@credito AND CTA='101001002') SALDO
      FROM dbo.PV_CTR_FOL_ASVR p WHERE IDFOL=@credito`)).recordset[0];
    if(sinControl.FCNPGOCRED!=null || sinControl.ABONOS!==0 || Number(sinControl.SALDO)!==0) throw Error('COMPUERTA_INACTIVA_INCORRECTA');
    await tx.rollback(); active=false;
    const post = (await pool.request().input('credito',sql.NVarChar,credito).query(`SELECT
      (SELECT COUNT(*) FROM dbo.PV_CTR_FOL_ASVR WHERE IDFOL=@credito) AS filas,
      OBJECT_ID('dbo.sp_ps_pago_finalize_rifa_qa') AS procedimiento`)).recordset[0];
    if (post.filas !== 0 || post.procedimiento != null) throw Error('ROLLBACK_NO_CONFIRMADO');
    console.log('PASS: abonos, crédito múltiple y mixto, prorrata, fecha permanente, revisión, compuerta inactiva y rollback; identidades SQL avanzaron.');
  } finally {
    if (active) await tx.rollback();
    await pool.close();
  }
}
main().catch(error => { console.error('QA_ERROR',error.code||error.name,error.message); process.exitCode=1; });
