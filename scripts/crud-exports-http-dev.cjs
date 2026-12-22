const { DataSource } = require('typeorm');
const { JrqController } = require('../dist/modules/jrq/jrq.controller');
const { JrqService } = require('../dist/modules/jrq/jrq.service');
const { sheets } = require('../dist/modules/jrq/jrq-excel');
const { CajaGeneralController } = require('../dist/modules/caja-general/caja-general.controller');
const { CajaGeneralService } = require('../dist/modules/caja-general/caja-general.service');
const { CfdiController } = require('../dist/modules/cfdi/cfdi.controller');
const { DocumentosService } = require('../dist/modules/cfdi/documentos.service');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');

async function prepare({source,users,access,payloadFor,audit,select,realBranches}) {
  const actors = {};
  // Only document identity enters the real RFC guard. Never fetch, save or send fiscal documents.
  const [sample] = await select(`SELECT TOP 1 IDFOL FROM dbo.FAC_SVR_SHAP
    WHERE LEN(RTRIM(RfcEmisor)) IN (12,13) AND IDFOL IS NOT NULL AND IDFOL <> ''
      AND IDFOL NOT LIKE '%/%' ORDER BY IDFOL DESC`);
  assert(sample?.IDFOL,'Sin documento DEV para comprobar RFC');
  let downloads = 0;
  const placeholder = async id => {
    assert.equal(id, sample.IDFOL);
    downloads++;
    return {nombre:'control.pdf',tipo:'application/pdf',contenido:Buffer.from('%PDF-TEST')};
  };
  let inside, outside, mermaInside, mermaOutside;
  const caja = new CajaGeneralService({
    query: async (sql,args) => {
      if (sql.includes('dbo.DAT_SUC')) return select(sql,args);
      if (sql.includes('sp_cg_reporte_entrega_global') || sql.includes('PV_CTR_FOL_FORM')) {
        assert.equal(args[0],inside);
        return [];
      }
      throw Error('SQL no previsto en prueba de caja');
    },
  },audit,access);
  for (const [name,front,backend] of [['jrq','DAT_JAA_CAT','jrq'],['caja','PV_ENTREGA_CG','caja-general'],['cfdi','FACTURA_QUADRUM','cfdi'],['mermas','DAT_JAO_MERMA_AUTORIZADAS','mermas-autorizadas']]) {
    for (const actor of users) {
      const user = payloadFor(actor);
      const {canRead} = await access.getEffectiveCrudPermissions(user,front,backend,true);
      const key = name + (canRead ? 'Read' : 'Denied');
      if (!actors[key]) {
        if (canRead && name==='caja') {
          const branches = await caja.resolveAuthorizedSucsForCajaGeneral(user);
          if (!branches?.length) continue;
          inside = branches[0];
          outside = realBranches.find(x=>x!=='000' && !branches.includes(x));
          if (!outside) continue;
        }
        if (canRead && name==='mermas') {
          const scope=await access.getUserBranchScope(user,front);
          if (scope.accesoTotal) continue;
          const allowed=scope.sucursales.length ? scope.sucursales : [String(user.suc??'').trim()];
          mermaInside=realBranches.find(s=>allowed.includes(s));
          mermaOutside=realBranches.find(s=>!allowed.includes(s));
          if (!mermaInside || !mermaOutside) continue;
        }
        actors[key]=actor;
      }
      if (actors[name+'Read'] && actors[name+'Denied']) break;
    }
    assert(actors[name+'Read'] && actors[name+'Denied'],'Faltan perfiles de '+name);
  }
  return {
    actors:Object.values(actors),
    controllers:[JrqController,CajaGeneralController,CfdiController],
    providers:[
      {provide:JrqService,useValue:new JrqService(source,access)},
      {provide:CajaGeneralService,useValue:caja},
      {provide:DataSource,useValue:{query:select}},
      ...Reflect.getMetadata('design:paramtypes',CfdiController).map(provide=>({provide,useValue:provide===DocumentosService ? {pdf:placeholder,pdfNota:placeholder} : {}})),
    ],
    async verify({server,request,tokenFor,panelAllowed,panelDenied}) {
      const get = (url,actor,query={}) => request(server).get(url).query(query)
        .set('Authorization','Bearer '+tokenFor(actor));
      const result = {};
      for (const path of ['plantilla','exportar']) {
        const url='/jrq/'+path;
        await get(url,actors.jrqDenied).expect(403);
        const response=await get(url,actors.jrqRead).buffer(true).parse((res,done)=>{
          const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>done(null,Buffer.concat(chunks)));
        }).expect(200);
        const book=XLSX.read(response.body,{type:'buffer',bookSheets:true});
        assert.deepEqual(book.SheetNames,sheets.map(s=>s.name));
        result[path]={sheets:book.SheetNames.length, authorized:200,denied:403};
      }
      const url='/caja-general/global/excel';
      const query={suc:inside,fcn:'2026-01-01'};
      await get(url,actors.cajaDenied,query).expect(403);
      await get(url,actors.cajaRead,{...query,suc:outside}).expect(403);
      const {body}=await get(url,actors.cajaRead,query).expect(200);
      assert.equal(body.suc,inside);
      result.caja={authorized:200,denied:403,outside:403,reportRows:'simulated'};
      for (const url of ['/cfdi/pdf/CRUD-DEV-NO-DOC','/cfdi/nota-credito/CRUD-DEV-NO-DOC/pdf/00000000-0000-0000-0000-000000000000']) {
        await get(url,actors.cfdiDenied).expect(403);
        await get(url,actors.cfdiRead).expect(404);
        const valid = url.replace('CRUD-DEV-NO-DOC',()=>encodeURIComponent(sample.IDFOL));
        await get(valid,actors.cfdiDenied).expect(403);
        await get(valid,actors.cfdiRead).expect('Content-Type',/application\/pdf/).expect(200);
      }
      assert.equal(downloads,2);
      result.cfdi={routes:2,denied:403,authorizedMissingDocument:404,authorized:200,documentBody:'simulated',rfcGuard:'DEV'};
      const ot='/ordenes-trabajo/export/excel';
      const filter={panelMode:'operativo',suc:panelAllowed.suc};
      await get(ot,panelAllowed.user,{...filter,suc:panelAllowed.unassignedRealSuc}).expect(403);
      if (panelDenied) await get(ot,panelDenied.user,filter).expect(403);
      const file=await get(ot,panelAllowed.user,filter).expect(200);
      assert.match(file.headers['content-type'],/spreadsheetml/);
      result.taller={authorized:200,outside:403,denied:panelDenied?403:null,reportRows:'simulated'};
      const merma='/ordenes-trabajo/mermas-autorizadas/excel';
      await get(merma,actors.mermasDenied,{suc:mermaInside}).expect(403);
      await get(merma,actors.mermasRead,{suc:mermaOutside}).expect(403);
      const report=await get(merma,actors.mermasRead,{suc:mermaInside}).expect(200);
      assert.match(report.headers['content-type'],/spreadsheetml/);
      result.mermas={authorized:200,denied:403,outside:403,reportRows:'simulated'};
      return result;
    },
  };
}
module.exports={prepare,entities:sheets.map(s=>s.entity)};
