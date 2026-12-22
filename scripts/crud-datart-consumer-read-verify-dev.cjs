require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const { DataSource } = require('typeorm');
const { DatArtEntity } = require('../dist/modules/datart/datart.entity');
const { DatArtService } = require('../dist/modules/datart/datart.service');
const { DatArtController } = require('../dist/modules/datart/datart.controller');
const { DatArtAccess } = require('../dist/modules/datart/datart-access');
const { AccessService } = require('../dist/modules/access/access.service');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const source = new DataSource({ type:'mssql', host:'172.16.100.40', port:1434, username:env.DB_USER, password:env.DB_PASS, database:'IOEDESARROLLO', schema:'dbo', synchronize:false, entities:[DatArtEntity], options:{encrypt:false,trustServerCertificate:true}, extra:{requestTimeout:60000} });
async function main() {
  await source.initialize();
  const query = async (text,args=[]) => { if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT'); return source.query(text,args); };
  const identity = (await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const users = await query("SELECT IDUSUARIO,IDROL,USERNAME,SUC FROM dbo.USUARIO WHERE IDUSUARIO=5003 AND USERNAME='5001' AND ESTATUS='ACTIVO'");
  if (users.length !== 1) throw new Error('Usuario cambió');
  const userRepo = { find: ({where}) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1',[where.IDUSUARIO]) };
  const roleRepo = { find: ({where}) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1',[where.IDROL]) };
  const access = new DatArtAccess(new AccessService({}, {}, {}, {}, {}, {}, {manager:{query}}, roleRepo, userRepo, {}, {}));
  const controller = new DatArtController(new DatArtService(source,source.getRepository(DatArtEntity),access),access);
  const user = {sub:users[0].IDUSUARIO,roleId:users[0].IDROL,username:users[0].USERNAME,suc:users[0].SUC};
  const modules = [];
  for (const front of ['DAT_JAA_MB51','DAT_JAA_MB52','PV_CAJAS']) {
    const scope = await access.resolveForFront(user,front,'canRead');
    if (!scope || !scope.length) throw new Error('Alcance esperado no limitado');
    const page = await controller.findForConsumer(front,{limit:'10',view:'lite'},user);
    if (!page.every((row)=>scope.includes(String(row.SUC).trim().toUpperCase()))) throw new Error('Resultado fuera de alcance');
    if (scope.includes('DF04')) throw new Error('DF04 ya no sirve como sucursal ajena');
    const availableOutside = Number((await query("SELECT COUNT_BIG(*) AS total FROM dbo.DAT_ART WHERE SUC='DF04'"))[0].total);
    if (!availableOutside) throw new Error('Sin artículos DF04 para verificar filtro');
    const outside = await controller.findForConsumer(front,{suc:'DF04',sucExact:'1',withTotal:'1'},user);
    if (outside.total !== 0 || outside.items.length) throw new Error('Consulta ajena devolvió resultados');
    modules.push({front,scope,items:page.length,outsideTotal:outside.total,outsideExists:availableOutside>0});
  }
  try { await controller.findForConsumer('DAT_JAA_MERM',{},user); throw new Error('Merma sin permiso fue permitida'); } catch(e) { if (e.getStatus?.() !== 403) throw e; }
  const result = {identity,utc:new Date().toISOString(),modules,mermaDenied:true,limitations:'Controlador, consultas y permisos reales DEV con usuario simulado; no JWT/UAT. Ruta compartida histórica permanece sin protección de módulo.'};
  fs.writeFileSync(path.join(root,'outputs','crud_datart_consumer_read_verify_dev_v3.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  process.stdout.write(JSON.stringify(result)+'\n');
}
main().catch((e)=>{process.stderr.write(`${e.message}\n`);process.exitCode=1;}).finally(()=>source.isInitialized?source.destroy():undefined);
