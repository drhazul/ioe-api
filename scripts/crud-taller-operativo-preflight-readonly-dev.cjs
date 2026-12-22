const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true},requestTimeout:30000 });
async function query(text) { if(!/^\s*SELECT\b/i.test(text))throw Error('Solo SELECT');return (await pool.request().query(text)).recordset; }
async function main(){
  await pool.connect();
  const identity=(await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if(identity.db!=='IOEDESARROLLO'||identity.servidor!=='dd7842d7ba7e')throw Error('Identidad DEV incorrecta');
  const links=await query("SELECT g.IDGRUPMOD_FRONT,g.NOMBRE,g.ACTIVO FROM dbo.GRUPMOD_FRONT g JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT WHERE f.CODIGO='DAT_JAO_ORD' ORDER BY g.IDGRUPMOD_FRONT");
  const grants=await query("SELECT p.IDGRUPMOD_FRONT,m.CODIGO AS backend,p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO WHERE f.CODIGO='DAT_JAO_ORD' ORDER BY p.IDGRUPMOD_FRONT,m.CODIGO");
  const users=await query("SELECT IDUSUARIO,USERNAME,IDROL,SUC FROM dbo.USUARIO WHERE ESTATUS='ACTIVO'");
  const direct=await query('SELECT IDUSUARIO,IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE ACTIVO=1');
  const roles=await query('SELECT IDROL,IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE ACTIVO=1');
  const scopes=await query("SELECT USUARIO,SUC FROM dbo.USR_MOD_SUC WHERE MODULO='DAT_JAO_ORD' AND ACTIVO=1");
  const linked=new Set(links.filter(r=>r.ACTIVO).map(r=>Number(r.IDGRUPMOD_FRONT)));
  const audience=users.flatMap(u=>{const own=direct.filter(a=>Number(a.IDUSUARIO)===Number(u.IDUSUARIO));const assignments=own.length?own:roles.filter(a=>Number(a.IDROL)===Number(u.IDROL));const ids=assignments.map(a=>Number(a.IDGRUPMOD_FRONT));if(!ids.some(id=>linked.has(id)))return [];return [{id:u.IDUSUARIO,username:u.USERNAME,role:u.IDROL,suc:u.SUC,source:own.length?'usuario':'rol',groups:ids.filter(id=>linked.has(id)),total:ids.includes(0),assigned:scopes.filter(s=>String(s.USUARIO).trim().toUpperCase()===String(u.USERNAME).trim().toUpperCase()).map(s=>s.SUC)}];});
  const result={identity,utc:new Date().toISOString(),links,grants,audience,limitations:'Membresía efectiva y UMS actuales; no certifica uso real de acciones, autorización CRUD ni consumidores externos. Sin cambios.'};
  fs.writeFileSync(path.join(root,'outputs','crud_taller_operativo_preflight_readonly_dev.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  process.stdout.write(JSON.stringify({identity,links:links.length,grants,audience:audience.length,withoutAssignedScope:audience.filter(x=>!x.total&&!x.assigned.length).length})+'\n');
}
main().catch(e=>{process.stderr.write(`${e.message}\n`);process.exitCode=1;}).finally(()=>pool.close());
