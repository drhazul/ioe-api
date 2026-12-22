/* DEV only: add one Front catalogue entry; never alter assignments or Backends. */
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const { recoveryState } = require('./fiscal_catalog_recovery.cjs');
const env = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', '.env')));
const dir = path.join(__dirname, '..', 'outputs', 'fiscal_catalog_dev');
const mode = process.argv[2];
if (!['preflight', 'ensayo', 'apply', 'verify', 'rollback'].includes(mode)) throw Error('preflight|ensayo|apply|verify|rollback');
// Mutations remain disabled until recovery and transactional preflight are validated.
if (!['preflight', 'ensayo'].includes(mode)) throw Error('Migración pendiente de validar: solo preflight y ensayo disponibles');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true } });
const code = 'ADMIN_CATALOGOS_FISCALES';
const name = 'Administración de catálogos fiscales';
function save(file, value) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); }
async function identity(req) { const row = (await req.query('SELECT DB_NAME() db, @@SERVERNAME serverName')).recordset[0]; if (row.db !== 'IOEDESARROLLO' || row.serverName !== 'dd7842d7ba7e') throw Error('Identidad DEV incorrecta'); return row; }
async function inspect(req) {
  return (await req.input('code', sql.NVarChar(50), code).query("SELECT IDMOD_FRONT id,CODIGO code,NOMBRE name,ACTIVO active,DEPTO depto,CONVERT(varchar(33),FCNR,126) stamp FROM dbo.MOD_FRONT WHERE UPPER(LTRIM(RTRIM(CODIGO)))=@code")).recordset;
}
async function refs(req, id) {
  return (await req.input('id', sql.Int, id).query('SELECT (SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_MOD WHERE IDMOD_FRONT=@id) links,(SELECT COUNT_BIG(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=@id) grants')).recordset[0];
}
async function main() {
  await pool.connect(); const id = await identity(pool.request());
  if (mode === 'ensayo') {
    const tx = new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    let inserted;
    try {
      await identity(new sql.Request(tx));
      if ((await inspect(new sql.Request(tx))).length) throw Error('Front ya existe');
      const activeTriggers = (await new sql.Request(tx).query("SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.MOD_FRONT') AND is_disabled=0")).recordset;
      if (activeTriggers.length) throw Error('Trigger activo detectado');
      const backends = (await new sql.Request(tx).query("SELECT COUNT(*) n FROM dbo.MODULO WITH (HOLDLOCK) WHERE CODIGO IN (N'datcatreg',N'datcatuso') AND ACTIVO=1")).recordset[0].n;
      if (backends !== 2) throw Error('Backends faltantes o inactivos');
      inserted = (await new sql.Request(tx).input('code',sql.NVarChar(50),code).input('name',sql.NVarChar(100),name).query('INSERT dbo.MOD_FRONT (CODIGO,NOMBRE,ACTIVO,FCNR) OUTPUT INSERTED.IDMOD_FRONT id,CONVERT(varchar(33),INSERTED.FCNR,126) stamp VALUES (@code,@name,1,SYSUTCDATETIME())')).recordset[0];
      const del = new sql.Request(tx).input('id',sql.Int,inserted.id).input('code',sql.NVarChar(50),code).input('name',sql.NVarChar(100),name).input('stamp',sql.VarChar(33),inserted.stamp);
      await del.query("DELETE dbo.MOD_FRONT WHERE IDMOD_FRONT=@id AND CODIGO=@code AND NOMBRE=@name AND ACTIVO=1 AND DEPTO IS NULL AND CONVERT(varchar(33),FCNR,126)=@stamp AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_MOD WITH (HOLDLOCK) WHERE IDMOD_FRONT=@id) AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WITH (HOLDLOCK) WHERE IDMOD_FRONT=@id); IF @@ROWCOUNT<>1 THROW 51000,'Front cambió o tiene referencias',1;");
    } finally { await tx.rollback(); }
    if ((await inspect(pool.request())).length) throw Error('Rollback no verificado');
    save('ensayo-' + Date.now() + '.json', { identity:id, at:new Date().toISOString(), inserted, rollbackVerified:true, identityConsumed:true });
    console.log(JSON.stringify({rollbackVerified:true,identityConsumed:true,id:inserted.id})); return;
  }
  if (mode === 'preflight') {
    const fronts = await inspect(pool.request());
    const backends = (await pool.request().query("SELECT CODIGO,ACTIVO FROM dbo.MODULO WHERE CODIGO IN (N'datcatreg',N'datcatuso') ORDER BY CODIGO")).recordset;
    const triggers = (await pool.request().query("SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.MOD_FRONT') AND is_disabled=0")).recordset;
    if (fronts.length || backends.length !== 2 || backends.some(x => !x.ACTIVO) || triggers.length) throw Error('Preflight no cumple: Front existente, Backend ausente/inactivo o trigger activo');
    save('preflight.json', { identity: id, at: new Date().toISOString(), fronts, backends, triggers }); console.log('preflight OK'); return;
  }
  if (mode === 'apply') {
    const pre = JSON.parse(fs.readFileSync(path.join(dir, 'preflight.json'), 'utf8'));
    const age = Date.now() - Date.parse(pre.at);
    if (pre.identity.db !== id.db || pre.identity.serverName !== id.serverName || !Number.isFinite(age) || age < 0 || age > 3600000) throw Error('Preflight inválido o vencido');
    save('apply-intent.json', { identity: id, at: new Date().toISOString(), code });
    const tx = new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE); let committed = false;
    try {
      await identity(new sql.Request(tx));
      const triggers = (await new sql.Request(tx).query("SELECT name FROM sys.triggers WHERE parent_id=OBJECT_ID('dbo.MOD_FRONT') AND is_disabled=0")).recordset;
      if (triggers.length) throw Error('Trigger activo detectado');
      if ((await inspect(new sql.Request(tx))).length) throw Error('Front ya existe');
      const b = (await new sql.Request(tx).query("SELECT COUNT(*) n FROM dbo.MODULO WITH (HOLDLOCK) WHERE CODIGO IN (N'datcatreg',N'datcatuso') AND ACTIVO=1")).recordset[0].n;
      if (b !== 2) throw Error('Backends cambiaron');
      const row = (await new sql.Request(tx).input('code', sql.NVarChar(50), code).input('name', sql.NVarChar(100), name).query('INSERT dbo.MOD_FRONT (CODIGO,NOMBRE,ACTIVO,FCNR) OUTPUT INSERTED.IDMOD_FRONT id,CONVERT(varchar(33),INSERTED.FCNR,126) stamp VALUES (@code,@name,1,SYSUTCDATETIME())')).recordset[0];
      save('prepared.json', { identity: id, at: new Date().toISOString(), row });
      await tx.commit(); committed = true; save('apply.json', { identity: id, at: new Date().toISOString(), row });
    } catch (err) { if (!committed) await tx.rollback(); throw err; }
  }
  const applied = JSON.parse(fs.readFileSync(path.join(dir, 'apply.json'), 'utf8'));
  const rows = await inspect(pool.request());
  if (recoveryState(applied.row, rows) !== 'matching-row') throw Error('Front cambió');
  const counts = await refs(pool.request(), applied.row.id);
  if (Number(counts.links) || Number(counts.grants)) throw Error('Front tiene referencias: no revertir automáticamente');
  if (mode === 'rollback') {
    save('rollback-intent.json', { identity: id, at: new Date().toISOString(), row: applied.row });
    const tx = new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE); let committed = false;
    try {
      await identity(new sql.Request(tx));
      const req = new sql.Request(tx).input('id', sql.Int, applied.row.id).input('code', sql.NVarChar(50), code).input('name', sql.NVarChar(100), name).input('stamp', sql.VarChar(33), applied.row.stamp);
      await req.query("DELETE dbo.MOD_FRONT WHERE IDMOD_FRONT=@id AND CODIGO=@code AND NOMBRE=@name AND ACTIVO=1 AND DEPTO IS NULL AND CONVERT(varchar(33),FCNR,126)=@stamp AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_MOD WITH (HOLDLOCK) WHERE IDMOD_FRONT=@id) AND NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WITH (HOLDLOCK) WHERE IDMOD_FRONT=@id); IF @@ROWCOUNT<>1 THROW 51000,'Front cambió o tiene referencias',1;");
      await tx.commit(); committed = true; save('rollback.json', { identity: id, at: new Date().toISOString(), row: applied.row });
    } catch (err) { if (!committed) await tx.rollback(); throw err; }
    if ((await inspect(pool.request())).length) throw Error('Postflight rollback falló'); console.log('rollback OK'); return;
  }
  if (mode === 'verify') save('verify.json', { identity: id, at: new Date().toISOString(), rows, counts });
  console.log(JSON.stringify({ mode, rows, counts }));
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => pool.close());
