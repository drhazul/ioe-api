import { VentasService } from './ventas.service';
import { VentasPdfService } from './ventas-pdf.service';
import { VentasExcelService } from './ventas-excel.service';

describe('exportaciones de ventas con alcance parcial', () => {
  const actor = { sub: 7, roleId: 13008, username: 'operador', suc: 'DF02' } as any;
  const flags = {canRead:true,canCreate:false,canUpdate:false,canDelete:false};
  const access = {hasExplicitFrontTotal: async () => false, getEffectiveCrudPermissions:async()=>flags};
  const query = jest.fn(async (sql: string) => {
    if (/CREATE TABLE|MERGE|DELETE FROM|UPDATE dbo/i.test(sql)) throw new Error('Escritura en exportación');
    if (sql.includes('USR_MOD_SUC')) return [{ SUC: 'DF01' }];
    if (sql.includes('DAT_SUC')) return [{ SUC:'DF01', suc:'DF01', nombre:'A' }];
    return [];
  });
  const ventas = new VentasService({query} as any,access as any);
  const filters = {desde:'2026-01-01',hasta:'2026-01-01',suc:'DF01'};
  beforeEach(()=>query.mockClear());
  it('rechaza el detalle de una sucursal no asignada', async () => {
    await expect(ventas.getDetalleProductosClientes(
      { desde: '2026-01-01', hasta: '2026-01-31', suc: 'DF02' }, actor,
    )).rejects.toThrow('No autorizado para consultar ventas de otra sucursal');
    expect(query.mock.calls.some(([sql]) => sql.includes('WITH ClientesUnicos'))).toBe(false);
  });
  it.each(['general','clientes','productos','proyeccion'])('genera PDF y Excel para %s en sucursal asignada',async tipo=>{
    const pdf = new VentasPdfService(ventas);
    const excel = new VentasExcelService(ventas);
    for (const service of [excel,pdf]) {
      const result = tipo==='proyeccion'
        ? await service.generateProyeccion({anioObjetivo:2027,suc:'DF01'},actor)
        : await service.generate(tipo,filters,actor);
      const signature = service === pdf ? '%PDF' : 'PK';
      expect(result.subarray(0,signature.length).toString()).toBe(signature);
    }
    expect(query.mock.calls.some(([sql])=>sql.includes('USR_MOD_SUC'))).toBe(true);
    expect(query.mock.calls.some(([sql])=>/CREATE TABLE|MERGE/i.test(sql))).toBe(false);
  });
});
