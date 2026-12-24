require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DataSource } = require('typeorm');
const env = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', '.env')));
const { DatArtEntity } = require('../dist/modules/datart/datart.entity');
const { DatArtService } = require('../dist/modules/datart/datart.service');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');

async function main() {
  const db = await new DataSource({ type: 'mssql', host: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO',
    username: env.DB_USER, password: env.DB_PASS, entities: [DatArtEntity], synchronize: false,
    options: { encrypt: false, trustServerCertificate: true } }).initialize();
  const identity = (await db.query('SELECT DB_NAME() db,@@SERVERNAME servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const code = '001234567890123456';
  const id = `UPC18-TEST-${randomUUID()}`;
  const runner = db.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  let result;
  try {
    await runner.query('SET LOCK_TIMEOUT 3000');
    const existing = await runner.query('SELECT UPC FROM dbo.DAT_ART WHERE UPC=@0', [code]);
    if (existing.length) throw new Error('UPC sintético ya existe');
    const cols = await runner.query(`SELECT c.name FROM sys.columns c JOIN sys.types t ON t.user_type_id=c.user_type_id
      WHERE c.object_id=OBJECT_ID('dbo.DAT_ART') AND c.is_identity=0 AND c.is_computed=0 AND t.name NOT IN ('timestamp','rowversion') ORDER BY c.column_id`);
    const quote = (v) => `[${v.replace(/]/g, ']]')}]`;
    const names = cols.map((c) => quote(c.name)).join(',');
    const selected = cols.map((c) => c.name === 'UPC' ? '@0' : c.name === 'ART' ? '@1' : quote(c.name)).join(',');
    await runner.query(`INSERT dbo.DAT_ART (${names}) SELECT ${selected} FROM dbo.DAT_ART WHERE SUC=@2 AND ART=@3 AND UPC=@4`,
      [code, 'UTUPC1801', 'DF01', '8072753', '0015100090']);
    const service = new DatArtService({}, runner.manager.getRepository(DatArtEntity), {});
    const ten = await service.findQuickUpc('DF01', '0015100090', false);
    const eleven = await service.findQuickUpc('DF01', '78581021728', false);
    const eighteen = await service.findQuickUpc('DF01', code, false);
    const absent = await service.findQuickUpc('DF16', code, false);
    if (ten.length !== 1 || ten[0].ART !== '8072753' || eleven.length !== 1 || eighteen.length !== 1 || eighteen[0].UPC !== code || absent.length !== 0) throw new Error('Búsqueda real no coincide');
    await runner.query('INSERT dbo.PV_TICKET_LOG (ID,IDFOL,UPC,ART,DES,CTD,PVTA,PVTAT) VALUES (@0,@1,@2,@3,@4,1,@5,@5)',
      [id, 'SYNTHETIC-UPC18', eighteen[0].UPC, eighteen[0].ART, eighteen[0].DES, eighteen[0].PVTA]);
    const ticket = await runner.query('SELECT UPC,ART,CTD,PVTA FROM dbo.PV_TICKET_LOG WHERE ID=@0', [id]);
    if (ticket.length !== 1 || ticket[0].UPC !== code || ticket[0].ART !== 'UTUPC1801' || Number(ticket[0].CTD) !== 1) throw new Error('Ticket sintético no coincide');
    await runner.query(`INSERT dbo.DAT_ART (${names}) SELECT ${selected} FROM dbo.DAT_ART WHERE SUC=@2 AND ART=@3 AND UPC=@4`,
      [code, 'UTUPC1802', 'DF01', '8072753', '0015100090']);
    let duplicateRejected = false;
    try { await service.findQuickUpc('DF01', code, false); } catch (error) { duplicateRejected = error.getStatus?.() === 409; }
    if (!duplicateRejected) throw new Error('No se bloqueó UPC ambiguo');
    result = { ten: ten[0].UPC, eleven: eleven[0].UPC, eighteen: eighteen[0].UPC, absentOtherBranch: true, duplicateRejected, ticket };
  } finally {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
  }
  const remaining = await db.query(`SELECT (SELECT COUNT(*) FROM dbo.DAT_ART WHERE UPC=@0) catalogo,
    (SELECT COUNT(*) FROM dbo.PV_TICKET_LOG WHERE ID=@1) ticket`, [code, id]);
  if (Number(remaining[0].catalogo) !== 0 || Number(remaining[0].ticket) !== 0) throw new Error('Residuos posteriores a rollback');
  const evidence = { identity, utc: new Date().toISOString(), result, rollback: remaining[0], limitation: 'Servicio DAT_ART real con SQL DEV; ticket insertado mediante SQL, sin HTTP ni flujo visual.' };
  const target = path.join(__dirname, '..', 'outputs', 'upc_cotizaciones_20261223', 'ensayo_rollback_dev.json');
  fs.writeFileSync(target, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(evidence));
  await db.destroy();
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
