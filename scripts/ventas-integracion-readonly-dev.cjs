const fs = require('node:fs');
const sql = require('mssql');
const env = require('dotenv').parse(fs.readFileSync('.env'));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw Error('Destino DEV incorrecto');

async function main() {
  const pool = await new sql.ConnectionPool({ server: env.DB_HOST, port: 1434, database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 120000 }).connect();
  try {
    const identity = (await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME servidor')).recordset[0];
    if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw Error('Identidad DEV incorrecta');
    const result = await pool.request().query(`
      SELECT COUNT(*) folios, SUM(CASE WHEN n > 1 THEN 1 ELSE 0 END) folios_multipago,
             SUM(CASE WHEN meses > 1 THEN 1 ELSE 0 END) folios_multiples_meses
      FROM (
        SELECT LTRIM(RTRIM(IDFOL)) IDFOL, COUNT(*) n,
               COUNT(DISTINCT CONVERT(varchar(7), FCN, 120)) meses
        FROM dbo.PV_CTR_FOL_FORM
        WHERE FCN >= '2026-01-01' AND FCN < '2027-01-01'
          AND UPPER(LTRIM(RTRIM(ISNULL(FORM,'')))) IN ('EFECTIVO','TRANSFERENCIA','DEPOSITO 3RO','CHEQUE')
        GROUP BY LTRIM(RTRIM(IDFOL))
      ) p`);
    console.log(JSON.stringify({ identity, ...result.recordset[0] }));
    if (process.argv.includes('--indices')) {
      const metadata = await pool.request().query(`SELECT OBJECT_NAME(i.object_id) tabla, i.name indice, c.name columna, ic.key_ordinal, ic.is_included_column
        FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
        JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
        WHERE i.object_id IN (OBJECT_ID('dbo.PV_CTR_FOL_FORM'),OBJECT_ID('dbo.PV_TICKET_LOG'),OBJECT_ID('dbo.PV_CTR_FOL_ASVR'))
        ORDER BY tabla,indice,ic.key_ordinal,ic.index_column_id`);
      console.log(JSON.stringify({ indices: metadata.recordset }));
      return;
    }
    if (process.argv.includes('--espacios')) {
      const spaces = await pool.request().query(`
        SELECT 'PV_CTR_FOL_FORM' tabla, COUNT_BIG(*) total, SUM(CASE WHEN IDFOL LIKE ' %' THEN 1 ELSE 0 END) iniciales FROM dbo.PV_CTR_FOL_FORM
        UNION ALL SELECT 'PV_CTR_FOL_ASVR', COUNT_BIG(*), SUM(CASE WHEN IDFOL LIKE ' %' THEN 1 ELSE 0 END) FROM dbo.PV_CTR_FOL_ASVR
        UNION ALL SELECT 'PV_TICKET_LOG', COUNT_BIG(*), SUM(CASE WHEN IDFOL LIKE ' %' THEN 1 ELSE 0 END) FROM dbo.PV_TICKET_LOG`);
      console.log(JSON.stringify({ espacios: spaces.recordset }));
      return;
    }
    const { VentasService } = require('../dist/modules/ventas/ventas.service');
    const source = { query: async (statement, params = []) => {
      if (!/^\s*(SELECT|WITH)\b/i.test(statement)) throw Error('Consulta no permitida');
      const request = pool.request();
      params.forEach((value, index) => request.input(String(index), value));
      return (await request.query(statement)).recordset;
    } };
    const access = { hasExplicitFrontTotal: async () => true };
    const service = new VentasService(source, access);
    const detail = await service.getDetalleProductosClientes({ desde: '2026-11-01', hasta: '2026-11-30', suc: 'DF01' }, { sub: 1, roleId: 0, username: 'fixture' });
    console.log(JSON.stringify({ detalleFilas: detail.filas.length, folios: new Set(detail.filas.map((row) => row.idfol)).size }));
    const candidates = await pool.request().query(`
      SELECT TOP 1 LTRIM(RTRIM(p.IDFOL)) idfol, UPPER(LTRIM(RTRIM(v.SUC))) suc,
             MIN(p.FCN) fecha
      FROM dbo.PV_CTR_FOL_FORM p
      JOIN dbo.PV_CTR_FOL_ASVR v ON LTRIM(RTRIM(v.IDFOL))=LTRIM(RTRIM(p.IDFOL))
      WHERE p.FCN >= '2026-01-01' AND p.FCN < '2027-01-01'
        AND UPPER(LTRIM(RTRIM(ISNULL(p.FORM,'')))) IN ('EFECTIVO','TRANSFERENCIA','DEPOSITO 3RO','CHEQUE')
        AND UPPER(LTRIM(RTRIM(ISNULL(v.ESTA,'')))) NOT IN ('ANULADO','ANULADA','CANCELADO','CANCELADA')
        AND UPPER(LTRIM(RTRIM(v.SUC))) = 'DF01'
        AND EXISTS (SELECT 1 FROM dbo.PV_TICKET_LOG l WHERE LTRIM(RTRIM(l.IDFOL))=LTRIM(RTRIM(v.IDFOL)) AND UPPER(LTRIM(RTRIM(ISNULL(l.DES,'')))) NOT LIKE '%ABONO A CREDITO%')
      GROUP BY LTRIM(RTRIM(p.IDFOL)), UPPER(LTRIM(RTRIM(v.SUC))) HAVING COUNT(*) > 1`);
    if (!candidates.recordset.length) throw Error('Sin folio multipago elegible DF01');
    const sample = candidates.recordset[0];
    const date = sample.fecha.toISOString().slice(0, 10);
    const sampleDetail = await service.getDetalleProductosClientes({ desde: date, hasta: date, suc: sample.suc }, { sub: 1, roleId: 0, username: 'fixture' });
    const matching = sampleDetail.filas.filter((row) => row.idfol === sample.idfol);
    const expected = await pool.request().input('idfol', sample.idfol).query(`
      SELECT SUM(COALESCE(CTD,0)) unidades,
             SUM(COALESCE(TRY_CONVERT(DECIMAL(18,2), REPLACE(REPLACE(CONVERT(VARCHAR(50),PVTAT),'$',''),',','')),0)) importe
      FROM dbo.PV_TICKET_LOG
      WHERE LTRIM(RTRIM(IDFOL))=@idfol AND UPPER(LTRIM(RTRIM(ISNULL(DES,'')))) NOT LIKE '%ABONO A CREDITO%'`);
    const actualUnits = matching.reduce((n, row) => n + row.unidades, 0);
    const actualAmount = matching.reduce((n, row) => n + row.importe, 0);
    const expectedRow = expected.recordset[0];
    if (!matching.length || Math.abs(actualUnits - Number(expectedRow.unidades)) > 0.001 || Math.abs(actualAmount - Number(expectedRow.importe)) > 0.01) throw Error('Conciliación de folio multipago falló');
    console.log(JSON.stringify({ multipagoConciliado: true, lineasDetalle: matching.length, unidades: actualUnits, importe: actualAmount }));
    const product = matching.find((row) => row.art);
    if (product) {
      const filtered = await service.getDetalleProductosClientes({ desde: date, hasta: date, suc: sample.suc, productoId: `ART:${product.art}` }, { sub: 1, roleId: 0, username: 'fixture' });
      if (!filtered.filas.length || filtered.filas.some((row) => row.art?.trim().toUpperCase() !== product.art.trim().toUpperCase())) throw Error('Filtro de producto no coincide');
      const clientMatrix = await service.getMatrizClientes({ desde: date, hasta: date, suc: sample.suc, productoId: `ART:${product.art}` }, { sub: 1, roleId: 0, username: 'fixture' });
      const clientUnits = clientMatrix.filas.reduce((sum, row) => sum + row.totalUnidades, 0);
      const detailUnits = filtered.filas.reduce((sum, row) => sum + row.unidades, 0);
      console.log(JSON.stringify({ filtroProductoValido: true, filas: filtered.filas.length, clientesUnidades: clientUnits, detalleUnidades: detailUnits }));
    }
    const { VentasExcelService } = require('../dist/modules/ventas/ventas-excel.service');
    const ExcelJS = require('exceljs');
    const buffer = await new VentasExcelService(service).generate('productos', { desde: date, hasta: date, suc: sample.suc }, { sub: 1, roleId: 0, username: 'fixture' });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const summary = workbook.getWorksheet('Resumen por unidades');
    const detailSheet = workbook.getWorksheet('Detalle por unidades');
    if (!summary || !detailSheet) throw Error('Excel incompleto');
    console.log(JSON.stringify({ excelHojas: workbook.worksheets.map((sheet) => sheet.name), excelBytes: buffer.length }));
    const rawRows = [];
    detailSheet.eachRow((row) => {
      if (row.number > 8 && row.getCell(2).value !== null) rawRows.push(row);
    });
    const expectedTotal = sampleDetail.filas.reduce((sum, row) => sum + row.unidades, 0);
    const excelTotal = rawRows.reduce((sum, row) => sum + Number(row.getCell(8).value || 0), 0);
    if (Math.abs(excelTotal - expectedTotal) > 0.001) throw Error('Unidades Excel no coinciden con detalle');
    const expectedAmount = sampleDetail.filas.reduce((sum, row) => sum + row.importe, 0);
    const excelAmount = rawRows.reduce((sum, row) => sum + Number(row.getCell(9).value || 0), 0);
    const expectedFolios = new Set(sampleDetail.filas.map((row) => row.idfol).filter(Boolean)).size;
    if (Math.abs(excelAmount - expectedAmount) > 0.01 || Number(summary.getCell('B14').value) !== expectedFolios) throw Error('Importe o folios Excel no coinciden con detalle');
    console.log(JSON.stringify({ excelUnidadesConciliadas: true, excelImporteConciliado: true, excelFoliosConciliados: true, filas: rawRows.length }));
    const matrix = await service.getMatrizProductos({ desde: date, hasta: date, suc: sample.suc }, { sub: 1, roleId: 0, username: 'fixture' });
    const matrixUnits = matrix.filas.reduce((sum, row) => sum + Number(row.totalUnidades || 0), 0);
    const matrixAmount = matrix.filas.reduce((sum, row) => sum + Number(row.totalVenta || 0), 0);
    const clientsMatrix = await service.getMatrizClientes({ desde: date, hasta: date, suc: sample.suc }, { sub: 1, roleId: 0, username: 'fixture' });
    const clientUnits = clientsMatrix.filas.reduce((sum, row) => sum + Number(row.totalUnidades || 0), 0);
    console.log(JSON.stringify({ matrizUnidades: matrixUnits, detalleUnidades: expectedTotal, diferencia: matrixUnits - expectedTotal, matrizImporte: matrixAmount, detalleImporte: expectedAmount, matrizClientesUnidades: clientUnits }));
    const comparisonQuery = { desde: '2026-01-01', hasta: '2026-12-31', suc: 'DF01', granularidad: 'ANUAL', periodos: '2026-01,2026-11', excluirMeses: '1' };
    const comparison = await service.getMatrizProductos(comparisonQuery, { sub: 1, roleId: 0, username: 'fixture' });
    const comparisonDetail = await service.getDetalleProductosClientes({ ...comparisonQuery, desde: comparison.filtros.desde, hasta: comparison.filtros.hasta, periodos: comparison.filtros.periodos.join(',') }, { sub: 1, roleId: 0, username: 'fixture' });
    const comparisonUnits = comparison.filas.reduce((sum, row) => sum + Number(row.totalUnidades || 0), 0);
    const comparisonDetailUnits = comparisonDetail.filas.reduce((sum, row) => sum + row.unidades, 0);
    if (Math.abs(comparisonUnits - comparisonDetailUnits) > 0.001 || comparisonDetail.filas.some((row) => row.periodo !== '2026-11')) throw Error('Comparación de periodos no concilia');
    console.log(JSON.stringify({ periodosComparados: true, excluirMes: true, filas: comparisonDetail.filas.length, unidades: comparisonUnits }));
    const yearQuery = { desde: '2026-01-01', hasta: '2026-12-31', suc: 'DF01', granularidad: 'ANUAL', compararAnios: '2025,2026' };
    const years = await service.getMatrizProductos(yearQuery, { sub: 1, roleId: 0, username: 'fixture' });
    const yearsDetail = await service.getDetalleProductosClientes({ ...yearQuery, desde: years.filtros.desde, hasta: years.filtros.hasta }, { sub: 1, roleId: 0, username: 'fixture' });
    const yearUnits = years.filas.reduce((sum, row) => sum + Number(row.totalUnidades || 0), 0);
    const yearDetailUnits = yearsDetail.filas.reduce((sum, row) => sum + row.unidades, 0);
    if (Math.abs(yearUnits - yearDetailUnits) > 0.001) throw Error('Años comparados no concilian');
    const clientBuffer = await new VentasExcelService(service).generate('clientes', { desde: date, hasta: date, suc: sample.suc }, { sub: 1, roleId: 0, username: 'fixture' });
    const clientWorkbook = new ExcelJS.Workbook();
    await clientWorkbook.xlsx.load(clientBuffer);
    const clientSheet = clientWorkbook.getWorksheet('Detalle por unidades');
    if (!clientSheet) throw Error('Excel de clientes carece de detalle');
    let clientSheetUnits = 0;
    clientSheet.eachRow((row) => { if (row.number > 8) clientSheetUnits += Number(row.getCell(8).value || 0); });
    if (Math.abs(clientSheetUnits - expectedTotal) > 0.001) throw Error('Excel clientes no concilia unidades');
    console.log(JSON.stringify({ anosComparados: true, unidades: yearUnits, excelClientesConciliado: true, excelClientesHojas: clientWorkbook.worksheets.length }));
    for (const username of ['5001', 'freddymh06']) {
      const assigned = (await pool.request().input('username', username).query(`SELECT DISTINCT UPPER(LTRIM(RTRIM(SUC))) SUC FROM dbo.USR_MOD_SUC WHERE UPPER(LTRIM(RTRIM(USUARIO)))=UPPER(@username) AND ACTIVO=1 AND UPPER(LTRIM(RTRIM(MODULO)))='MOD_VENTAS' AND SUC <> '000'`)).recordset.map((row) => row.SUC);
      if (!assigned.length) throw Error(`Sin asignación DEV para ${username}`);
      const limited = new VentasService(source, { hasExplicitFrontTotal: async () => false });
      const limitedDetail = await limited.getDetalleProductosClientes({ desde: date, hasta: date }, { sub: 1, roleId: 1, username });
      if (limitedDetail.filas.some((row) => !assigned.includes(row.suc))) throw Error(`Alcance inválido para ${username}`);
      console.log(JSON.stringify({ usuario: username, sucursalesAsignadas: assigned.length, filas: limitedDetail.filas.length, alcanceValido: true }));
    }
    const { DataSource } = require('typeorm');
    const { AccessService } = require('../dist/modules/access/access.service');
    const entities = ['mod-front', 'grupmod-front', 'grupmod-front-mod', 'rol-grupmod-front', 'usr-grupmod-front'].map((name) => Object.values(require('../dist/modules/me/entities/' + name + '.entity'))[0]);
    entities.push(require('../dist/modules/roles/rol.entity').RolEntity);
    const ds = new DataSource({ type: 'mssql', host: env.DB_HOST.trim(), port: 1434, database: env.DB_NAME, username: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, entities, synchronize: false, migrationsRun: false });
    await ds.initialize();
    try {
      const accessReal = new AccessService(null, null, null, null, ...entities.map((entity) => ds.getRepository(entity)));
      const users = await ds.query("SELECT IDUSUARIO, USERNAME, IDROL, SUC FROM dbo.USUARIO WHERE USERNAME IN ('5001','freddymh06')");
      for (const user of users) {
        const actor = { sub: user.IDUSUARIO, username: user.USERNAME, roleId: user.IDROL, suc: user.SUC };
        const flags = await accessReal.getEffectiveCrudPermissions(actor, 'MOD_VENTAS', 'MOD_VENTAS');
        console.log(JSON.stringify({ usuario: user.USERNAME, permisosEfectivos: flags }));
      }
      if (users.length !== 2) throw Error('Faltan usuarios DEV');
    } finally { await ds.destroy(); }
  } finally { await pool.close(); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
