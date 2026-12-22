const fs=require('fs'),path=require('path'),sql=require('mssql');
const root=path.resolve(__dirname,'..'),env=require('dotenv').parse(fs.readFileSync(path.join(root,'.env')));
if(env.DB_HOST?.trim()!=='172.16.100.40'||Number(env.DB_PORT)!==1434||env.DB_NAME?.trim()!=='IOEDESARROLLO')throw Error('Destino DEV incorrecto');
const pool=new sql.ConnectionPool({server:'172.16.100.40',port:1434,database:'IOEDESARROLLO',user:env.DB_USER,password:env.DB_PASS,options:{encrypt:false,trustServerCertificate:true}});
async function main(){await pool.connect();const id=(await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')).recordset[0];if(id.db!=='IOEDESARROLLO'||id.servidor!=='dd7842d7ba7e')throw Error('Identidad incorrecta');
const rows=(await pool.request().query("SELECT UPPER(LTRIM(RTRIM(ESTA))) estado,COUNT_BIG(*) cantidad FROM dbo.PV_CTR_FOL_ASVR WHERE UPPER(LTRIM(RTRIM(ISNULL(AUT,'')))) IN ('PS','PAD','PAP','PCR','PDC','PDG','AD','AP','CR','DC','DG') AND UPPER(LTRIM(RTRIM(ISNULL(ESTA,'')))) IN ('PENDIENTE','EDITANDO') GROUP BY UPPER(LTRIM(RTRIM(ESTA))) ORDER BY estado")).recordset;
const result={utc:new Date().toISOString(),identity:id,rows,limitations:'Conteos agregados según clasificación AUT del SQL local; no prueba SP instalado ni identifica clientes'};const file=path.join(root,'outputs',`ps_estados_readonly_${Date.now()}.json`);fs.writeFileSync(file,JSON.stringify(result,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify({file,...result})+'\n');}
main().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1}).finally(()=>pool.close());
