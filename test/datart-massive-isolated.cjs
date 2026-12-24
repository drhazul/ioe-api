// Run only against an isolated disposable SQL Server container and empty database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const XLSX = require('xlsx');
const { DatArtService } = require('../dist/modules/datart/datart.service');
const { DatArtAccess } = require('../dist/modules/datart/datart-access');

async function main() {
  if (!process.env.DATART_TEST_PORT || !process.env.DATART_TEST_PASSWORD) throw Error('Missing isolated SQL settings');
  const pool = await sql.connect({ server: '127.0.0.1', port: Number(process.env.DATART_TEST_PORT),
    user: 'sa', password: process.env.DATART_TEST_PASSWORD, database: 'master',
    options: { encrypt: false, trustServerCertificate: true } });
  const run = query => pool.request().batch(query);
  const script = name => fs.readFileSync(path.join(__dirname, '..', 'sql', name), 'utf8')
    .split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean);
  try {
    // Dedicated container must identify itself explicitly; never create a database on a shared server.
    const marker = await run("SELECT CAST(SERVERPROPERTY('MachineName') AS nvarchar(128)) AS machine");
    if (marker.recordset[0].machine !== process.env.DATART_TEST_CONTAINER) throw Error('Unexpected SQL container');
    const database = `ioe_datart_test_${Date.now()}`;
    await run(`CREATE DATABASE [${database}]`);
    await run(`USE [${database}]`);
    for (const statement of script('DAT_ART_MASIVA_TMP_create.sql')) await run(statement);
    for (const statement of script('DAT_ART_MASIVA_AUDIT_create.sql')) await run(statement);
    await run(`SELECT TOP (0) SUC,TIPO,ART,UPC,CLAVESAT,UNIMEDSAT,DES,STOCK,STOCK_MIN,ESTATUS,
      DIA_REABASTO,PVTA,CTOP,PROV_1,CTO_PROV1,PROV_2,CTO_PROV2,PROV_3,CTO_PROV3,UN_COMP,
      FACT_COMP,UN_VTA,FACT_VTA,BASE,SPH,CYL,ADIC,DEPA,SUBD,CLAS,SCLA,SCLA2,UMUE,UTRA,UNIV,UFRE,BLOQ,MARCA,MODELO,
      CAST(0 AS int) MODF INTO dbo.DAT_ART FROM dbo.DAT_ART_MASIVA_TMP`);
    for (const col of ['SUC nvarchar(5)', 'ART nvarchar(10)', 'UPC nvarchar(15)']) {
      await run(`ALTER TABLE dbo.DAT_ART ALTER COLUMN ${col} NOT NULL`);
    }
    await run('ALTER TABLE dbo.DAT_ART ADD CONSTRAINT PK_DATART PRIMARY KEY (ART,UPC,SUC)');
    await run(`CREATE TABLE dbo.PROMO_REGLA_CRITERIO (EST int, UPC nvarchar(255));
      CREATE TABLE dbo.PROMO_REGLA_BENEFICIO (EST int, UPC_GRATIS nvarchar(255));
      CREATE TABLE dbo.PROMO_CONFIG (ACTIVO int, UPC_LIST nvarchar(max));`);
    for (const statement of script('sp_datart_massive_apply_create.sql')) await run(statement);
    await run(`INSERT dbo.DAT_ART (SUC,ART,UPC,STOCK,DES) VALUES
      ('DF01','A','OLD',7,'antes'),('DF01','B','SAME',8,'antes'),
      ('DF01','D','D1',9,'antes'),('DF01','D','D2',9,'antes'),
      ('DF01','E','E1',9,'antes'),('DF01','OTHER','TAKEN',9,'antes'),
      ('DF01','F','F1',9,'antes'),('DF01','G','G1',9,'antes'),('DF01','H','H1',9,'antes'),
      ('DF01','J','J1',9,'antes'),('DF01','K','K1',9,'antes'),('DF01','L','L1',9,'antes');
      INSERT dbo.PROMO_REGLA_CRITERIO VALUES (1,'J1');
      INSERT dbo.PROMO_REGLA_BENEFICIO VALUES (1,'K1');
      INSERT dbo.PROMO_CONFIG VALUES (1,'AAA,L1,BBB');
      INSERT dbo.DAT_ART_MASIVA_TMP (LOTE_ID,RENGLON,SUC,ART,UPC,DES) VALUES
      ('11111111-1111-1111-1111-111111111111',2,'DF01','A','000NEW','despues'),
      ('11111111-1111-1111-1111-111111111111',3,'DF01','B','SAME','despues'),
      ('11111111-1111-1111-1111-111111111111',4,'DF01','C','NEWC','despues'),
      ('11111111-1111-1111-1111-111111111111',5,'DF01','D','NEWD','despues'),
      ('11111111-1111-1111-1111-111111111111',6,'DF01','E','TAKEN','despues'),
      ('11111111-1111-1111-1111-111111111111',7,'DF01','F','COMMON','despues'),
      ('11111111-1111-1111-1111-111111111111',8,'DF01','G','COMMON','despues'),
      ('11111111-1111-1111-1111-111111111111',9,'DF01','H','H2','viejo'),
      ('11111111-1111-1111-1111-111111111111',10,'DF01','H','H3','ultimo'),
      ('11111111-1111-1111-1111-111111111111',11,'DF01',NULL,'I1','despues'),
      ('11111111-1111-1111-1111-111111111111',12,'DF01','J','J2','despues'),
      ('11111111-1111-1111-1111-111111111111',13,'DF01','K','K2','despues'),
      ('11111111-1111-1111-1111-111111111111',14,'DF01','L','L2','despues');`);
    const book = XLSX.utils.book_new();
    const input = [['SUC','ART','UPC'], ['DF01','A','000NEW'], ['DF01','B','SAME'],
      ['DF01','C','NEWC'], ['DF01','D','NEWD'], ['DF01','E','TAKEN'],
      ['DF01','F','COMMON'], ['DF01','G','COMMON'], ['DF01','H','H2'],
      ['DF01','H','H3'], ['DF01',null,'I1'], ['DF01','J','J2'], ['DF01','K','K2'], ['DF01','L','L2']];
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(input), 'Datos');
    const file = { originalname: 'synthetic.xlsx', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) };
    const source = { query: async (query, args) => (await pool.request().input('0', sql.NVarChar(sql.MAX), args[0]).query(query)).recordset };
    const service = new DatArtService(source, {}, new DatArtAccess({}));
    const preview = await service.massivePreview(file, ['DF01'], ['DF01']);
    assert.deepEqual(preview.rows.map(x => x.estado), ['CANDIDATO','CANDIDATO','NO_EXISTE',
      'AMBIGUO','UPC_OCUPADO','UPC_DUPLICADO','UPC_DUPLICADO','DUPLICADO','CANDIDATO','INVALIDO_UK',
      'UPC_PROMOCION','UPC_PROMOCION','UPC_PROMOCION']);
    assert.equal(preview.rows[0].upcActual, 'OLD');
    assert.equal(preview.rows[0].upc, '000NEW');
    const gaps = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(gaps, XLSX.utils.aoa_to_sheet([['SUC','ART','UPC'], [], ['DF01','A','000NEW']]), 'Datos');
    const gapsResult = await service.massivePreview({ originalname: 'gaps.xlsx', buffer: XLSX.write(gaps, { type: 'buffer', bookType: 'xlsx' }) }, ['DF01'], ['DF01']);
    assert.deepEqual(gapsResult.rows.map(x => x.renglon), [3]);
    await assert.rejects(service.massivePreview(file, ['DF02'], ['DF01']), /Sucursal fuera de alcance/);
    const numeric = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(numeric, XLSX.utils.aoa_to_sheet([['SUC','ART','UPC'], ['DF01','A',123]]), 'Datos');
    await assert.rejects(service.massivePreview({ originalname: 'numeric.xlsx', buffer: XLSX.write(numeric, { type: 'buffer', bookType: 'xlsx' }) }, ['DF01'], ['DF01']), /UPC debe ser texto/);
    const tooLong = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(tooLong, XLSX.utils.aoa_to_sheet([['SUC','ART','UPC'], ['DF01','A','1234567890123456']]), 'Datos');
    await assert.rejects(service.massivePreview({ originalname: 'long.xlsx', buffer: XLSX.write(tooLong, { type: 'buffer', bookType: 'xlsx' }) }, ['DF01'], ['DF01']), /UPC excede 15/);
    await assert.rejects(run("EXEC dbo.sp_datart_massive_apply @LOTE_ID='11111111-1111-1111-1111-111111111111',@USUARIO='test'"), /Version incompatible/);
    await run("EXEC dbo.sp_datart_massive_apply @LOTE_ID='11111111-1111-1111-1111-111111111111',@USUARIO='test',@CONTRATO_VERSION=2");
    const states = (await run('SELECT RENGLON,ESTADO FROM dbo.DAT_ART_MASIVA_TMP ORDER BY RENGLON')).recordset;
    assert.deepEqual(states.map(x => x.ESTADO), ['PROCESADO','PROCESADO','NO_EXISTE','INVALIDO_UK',
      'INVALIDO_UK','INVALIDO_UK','INVALIDO_UK','DUPLICADO','PROCESADO','INVALIDO_UK',
      'INVALIDO_UK','INVALIDO_UK','INVALIDO_UK']);
    const actual = (await run("SELECT ART,UPC,STOCK,DES FROM dbo.DAT_ART WHERE ART IN ('A','B','H') ORDER BY ART")).recordset;
    assert.deepEqual(actual.map(x => [x.ART,x.UPC,x.STOCK,x.DES]),
      [['A','000NEW',7,'despues'],['B','SAME',8,'despues'],['H','H3',9,'ultimo']]);
    const audit = (await run('SELECT ART,UPC_ANTERIOR,UPC_NUEVO,ANTES_JSON FROM dbo.DAT_ART_MASIVA_AUDIT ORDER BY ART')).recordset;
    assert.equal(audit.length, 3);
    assert.equal(audit[0].UPC_ANTERIOR, 'OLD');
    assert.equal(audit[0].UPC_NUEVO, '000NEW');
    assert.equal(JSON.parse(audit[0].ANTES_JSON).STOCK, 7);
    await run(`INSERT dbo.DAT_ART_MASIVA_TMP (LOTE_ID,RENGLON,SUC,ART,UPC) VALUES
      ('22222222-2222-2222-2222-222222222222',2,'DF01','A','FAIL');
      EXEC('CREATE TRIGGER dbo.fail_update ON dbo.DAT_ART AFTER UPDATE AS THROW 51010, ''synthetic failure'', 1;')`);
    await assert.rejects(run("EXEC dbo.sp_datart_massive_apply @LOTE_ID='22222222-2222-2222-2222-222222222222',@USUARIO='test',@CONTRATO_VERSION=2"), /synthetic failure/);
    const rollback = (await run("SELECT (SELECT UPC FROM dbo.DAT_ART WHERE ART='A') upc, (SELECT COUNT(*) FROM dbo.DAT_ART_MASIVA_AUDIT WHERE LOTE_ID='22222222-2222-2222-2222-222222222222') audit, (SELECT ESTADO FROM dbo.DAT_ART_MASIVA_TMP WHERE LOTE_ID='22222222-2222-2222-2222-222222222222') estado")).recordset[0];
    assert.deepEqual([rollback.upc, rollback.audit, rollback.estado], ['000NEW',0,'PENDIENTE']);
    await run(`DROP TRIGGER dbo.fail_update;
      INSERT dbo.DAT_ART_MASIVA_TMP (LOTE_ID,RENGLON,SUC,ART,UPC) VALUES
      ('33333333-3333-3333-3333-333333333333',2,'DF01','A','LOCKED');`);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await tx.request().batch(`USE [${database}]; EXEC dbo.sp_datart_massive_apply
        @LOTE_ID='33333333-3333-3333-3333-333333333333',@USUARIO='test',@CONTRATO_VERSION=2`);
      await assert.rejects(run(`USE [${database}]; SET LOCK_TIMEOUT 500;
        UPDATE dbo.DAT_ART SET DES='other' WHERE SUC='DF01' AND ART='A'`), /lock request time out/i);
    } finally { await tx.rollback(); }
    const concurrentRollback = (await run(`USE [${database}]; SELECT UPC FROM dbo.DAT_ART WHERE ART='A'`)).recordset[0];
    assert.equal(concurrentRollback.UPC, '000NEW');
    console.log('Isolated SQL: states, collisions, ambiguity, stock and audit PASS');
  } finally { await pool.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
