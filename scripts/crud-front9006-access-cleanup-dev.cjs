'use strict';
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const target = { server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', serverName: 'dd7842d7ba7e' };
if (env.DB_HOST?.trim() !== target.server || Number(env.DB_PORT) !== target.port || env.DB_NAME?.trim() !== target.database) throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: target.server, port: target.port, database: target.database, user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
const ids = { group: 9006, front: 17, backend: 6, role: 9005 };
async function q(executor, text, params = []) { const req = executor instanceof sql.Transaction ? new sql.Request(executor) : executor.request(); params.forEach(([name, type, value]) => req.input(name, type, value)); return (await req.query(text)).recordset || []; }
async function identity(executor) { const row = (await q(executor, 'SELECT DB_NAME() db,@@SERVERNAME servidor'))[0]; if (row.db !== target.database || row.servidor !== target.serverName) throw Error('Identidad SQL no coincide con DEV'); return row; }
async function readState(executor, lock = false) {
  const hint = lock ? ' WITH (UPDLOCK,HOLDLOCK)' : '';
  const group = await q(executor, `SELECT IDGRUPMOD_FRONT,NOMBRE,ACTIVO FROM dbo.GRUPMOD_FRONT${hint} WHERE IDGRUPMOD_FRONT=@id`, [['id',sql.Int,ids.group]]);
  const front = await q(executor, 'SELECT IDMOD_FRONT,CODIGO,ACTIVO FROM dbo.MOD_FRONT WHERE IDMOD_FRONT=@id', [['id',sql.Int,ids.front]]);
  const rows = await q(executor, `SELECT p.IDGRUPMOD_FRONT,p.IDMOD_FRONT,p.IDMODULO,m.CODIGO backend,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,CONVERT(varchar(33),p.FCNR,126) FCNR FROM dbo.GRUPMOD_FRONT_PERM p${lock?' WITH (UPDLOCK,HOLDLOCK)':''} JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO WHERE p.IDGRUPMOD_FRONT=@group AND p.IDMOD_FRONT=@front ORDER BY m.CODIGO`, [['group',sql.Int,ids.group],['front',sql.Int,ids.front]]);
  const roles = await q(executor, `SELECT IDROL,ACTIVO FROM dbo.ROL_GRUPMOD_FRONT${lock?' WITH (UPDLOCK,HOLDLOCK)':''} WHERE IDGRUPMOD_FRONT=@id`, [['id',sql.Int,ids.group]]);
  const direct = await q(executor, `SELECT IDUSUARIO,ACTIVO FROM dbo.USR_GRUPMOD_FRONT${lock?' WITH (UPDLOCK,HOLDLOCK)':''} WHERE IDGRUPMOD_FRONT=@id`, [['id',sql.Int,ids.group]]);
  const users = await q(executor, 'SELECT IDUSUARIO,ESTATUS FROM dbo.USUARIO WHERE IDROL=@id', [['id',sql.Int,ids.role]]);
  const triggers = await q(executor, "SELECT tr.name FROM sys.triggers tr JOIN sys.tables t ON t.object_id=tr.parent_id WHERE t.object_id=OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM')");
  return { group, front, rows, roles, direct, users, triggers };
}
function assertState(s, accessExpected) {
  if (s.group.length!==1 || s.group[0].NOMBRE!=='ANALISTA INVENTARIOS' || !s.group[0].ACTIVO) throw Error('Grupo cambió');
  if (s.front.length!==1 || s.front[0].CODIGO!=='DAT_JAO_ORD' || !s.front[0].ACTIVO) throw Error('Front cambió');
  const codes=s.rows.map(r=>r.backend).sort();
  const expected=accessExpected?['access','datart','ordenes-trabajo']:['datart','ordenes-trabajo'];
  if (codes.join('|')!==expected.join('|')) throw Error('Mapa Front/Backend difiere del preflight');
  if (s.rows.some(r=>!r.ACTIVO || !r.CAN_READ || !r.CAN_CREATE || !r.CAN_UPDATE || !r.CAN_DELETE)) throw Error('Banderas CRUD cambiaron');
  if (s.roles.length!==1 || s.roles[0].IDROL!==ids.role || !s.roles[0].ACTIVO || s.direct.length!==0 || s.users.length!==0) throw Error('La audiencia del grupo cambió');
  if (s.triggers.length!==0) throw Error('Apareció trigger en GRUPMOD_FRONT_PERM');
  const access=s.rows.find(r=>r.backend==='access');
  if (accessExpected && (!access || access.IDMODULO!==ids.backend || access.IDMOD_FRONT!==ids.front || access.IDGRUPMOD_FRONT!==ids.group)) throw Error('Grant access cambió');
  return access;
}
async function main(){
  await pool.connect(); const live=await identity(pool); const mode=process.argv[2];
  if (mode!=='--apply' && mode!=='--rollback') throw Error('Uso: --apply | --rollback <manifest.json>');
  const manifestOut=mode==='--apply'?path.join(root,'outputs',`crud_front9006_access_cleanup_${Date.now()}.json`):null;
  const tx=new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    await identity(tx); const before=await readState(tx,true);
    let expectedAccess;
    if(mode==='--apply') expectedAccess=true;
    else { const manifestPath=path.resolve(process.argv[3]||''); if(!manifestPath.startsWith(path.join(root,'outputs')+path.sep)) throw Error('Manifest fuera de outputs'); const m=JSON.parse(fs.readFileSync(manifestPath,'utf8')); if(m.identity.db!==target.database||m.identity.servidor!==target.serverName||m.change!=='remove DAT_JAO_ORD/access 9006') throw Error('Manifest inválido'); expectedAccess=false; }
    const access=assertState(before,mode==='--apply');
    if(mode==='--apply') await q(tx,'DELETE FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=@g AND IDMOD_FRONT=@f AND IDMODULO=@b',[['g',sql.Int,ids.group],['f',sql.Int,ids.front],['b',sql.Int,ids.backend]]);
    else { if(!before.rows.every(r=>r.backend!=='access')) throw Error('Grant ya existe; no restaurar duplicado'); const m=JSON.parse(fs.readFileSync(path.resolve(process.argv[3]),'utf8')); const old=m.preimage; await q(tx,'INSERT INTO dbo.GRUPMOD_FRONT_PERM (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,FCNR) VALUES (@g,@f,@b,@r,@c,@u,@d,@a,CONVERT(datetime2(0),@t,126))',[['g',sql.Int,old.IDGRUPMOD_FRONT],['f',sql.Int,old.IDMOD_FRONT],['b',sql.Int,old.IDMODULO],['r',sql.Bit,old.CAN_READ],['c',sql.Bit,old.CAN_CREATE],['u',sql.Bit,old.CAN_UPDATE],['d',sql.Bit,old.CAN_DELETE],['a',sql.Bit,old.ACTIVO],['t',sql.VarChar(33),old.FCNR]]); }
    const after=await readState(tx,true); assertState(after,mode==='--rollback');
    if(mode==='--apply') fs.writeFileSync(manifestOut,JSON.stringify({identity:live,change:'remove DAT_JAO_ORD/access 9006',preimage:access},null,2)+'\n',{flag:'wx'});
    await tx.commit();
    const result={identity:live,utc:new Date().toISOString(),change:'remove DAT_JAO_ORD/access 9006',mode,preimage:access,postBackends:after.rows.map(r=>r.backend),audience:{role:ids.role,activeUsers:before.users.length,directAssignments:before.direct.length},rollback:mode==='--apply'?'Restore exact preimage with --rollback manifest':'Restored exact preimage',persistentDbRowsChanged:1};
    if(mode==='--apply') result.manifest=manifestOut;
    process.stdout.write(JSON.stringify(result)+'\n');
  } catch(e){try{await tx.rollback()}catch(_){} throw e;}
}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
