const fs = require('fs'), path = require('path'), crypto = require('crypto'), sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true}});
async function main() {
 await pool.connect();
 const id = (await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];
 if(id.db !== 'IOEDESARROLLO' || id.servidor !== 'dd7842d7ba7e') throw Error('Identidad incorrecta');
 const sp=(await pool.request().query("SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.sp_ps_ticket_delete_line')) AS definition")).recordset[0].definition;
 if(!sp) throw Error('Procedimiento ausente o definición no visible');
 const rows=(await pool.request().query("SELECT p.IDGRUPMOD_FRONT, m.CODIGO backend, p.CAN_READ, p.CAN_DELETE, p.ACTIVO FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO WHERE f.CODIGO='PV_CAJAS' ORDER BY p.IDGRUPMOD_FRONT,m.CODIGO")).recordset;
 const result={utc:new Date().toISOString(),identity:id,procedure:{exists:true,definitionSha256:crypto.createHash('sha256').update(sp).digest('hex'),deleteTicketLog:/DELETE\s+FROM\s+(?:\[?dbo\]?\.)?\[?PV_TICKET_LOG\]?/i.test(sp)},permissions:rows,limitations:'SELECT only; regex does not prove full procedure semantics or runtime behavior'};
 const file=path.join(root,'outputs',`ps_delete_preflight_${Date.now()}.json`);fs.writeFileSync(file,JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify({file,...result})+'\n');
}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
