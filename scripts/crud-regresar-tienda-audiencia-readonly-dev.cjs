const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({server:'172.16.100.40', port:1434, database:'IOEDESARROLLO', user:env.DB_USER, password:env.DB_PASS, options:{encrypt:false,trustServerCertificate:true}, requestTimeout:30000});
async function read(text) {
  if (!/^\s*SELECT\b/i.test(text)) throw Error('Solo SELECT');
  return (await pool.request().query(text)).recordset;
}
async function main() {
  await pool.connect();
  const identity = (await read('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw Error('Identidad DEV incorrecta');
  const users = await read("SELECT IDUSUARIO,USERNAME,IDROL,SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO' AND IDROL IN (1,7002,9002) ORDER BY IDUSUARIO");
  const direct = await read('SELECT IDUSUARIO,IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE ACTIVO=1');
  const roles = await read('SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO=1');
  const links = await read("SELECT g.IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT g JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE g.ACTIVO=1 AND f.CODIGO='DAT_JAO_ORD_REGRESAR_TIENDA'");
  const scopes = await read("SELECT MODULO,USUARIO,SUC,ACTIVO FROM dbo.USR_MOD_SUC WHERE MODULO IN ('DAT_JAO_ORD','DAT_JAO_ORD_REGRESAR_TIENDA') ORDER BY MODULO,USUARIO,SUC");
  const linked = new Set(links.map(x => Number(x.IDGRUPMOD_FRONT)));
  const norm = value => String(value || '').trim().toUpperCase();
  const audience = users.map(u => {
    const own = direct.filter(a => Number(a.IDUSUARIO) === Number(u.IDUSUARIO));
    const assignments = own.length ? own : roles.filter(a => Number(a.IDROL) === Number(u.IDROL));
    const groups = assignments.map(a => Number(a.IDGRUPMOD_FRONT));
    return {id:u.IDUSUARIO, username:u.USERNAME, role:u.IDROL, suc:u.SUC, source:own.length?'usuario':'rol', groups, total:groups.includes(0), linked:groups.filter(g=>linked.has(g)), scopes:scopes.filter(s=>norm(s.USUARIO)===norm(u.USERNAME))};
  });
  const result = {identity, utc:new Date().toISOString(), links, audience, limitations:'Usuarios activos de roles 1/7002/9002. No prueba uso histórico ni consumidores externos; asignaciones directas sustituyen rol.'};
  fs.writeFileSync(path.join(root,'outputs','crud_regresar_tienda_audiencia_readonly_dev.json'), JSON.stringify(result,null,2)+'\n', {flag:'wx'});
  process.stdout.write(JSON.stringify({identity, count:audience.length, linked:audience.filter(x=>x.linked.length).length, total:audience.filter(x=>x.total).length, withoutModule:audience.filter(x=>!x.total&&!x.linked.length).map(({id,role,groups})=>({id,role,groups})), targetScopes:scopes.filter(s=>s.MODULO==='DAT_JAO_ORD_REGRESAR_TIENDA').length})+'\n');
}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1;}).finally(()=>pool.close());
