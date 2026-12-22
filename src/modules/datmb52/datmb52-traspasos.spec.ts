import { Datmb52Service } from './datmb52.service';

describe('DAT MB52 fallback traspasos', () => {
  it.each([true, false])('incluye stock de traspasos solo cuando tabla existe: %s', async (exists) => {
    const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: exists ? 1 : null }]).mockResolvedValueOnce([]);
    const access = { resolve: jest.fn().mockResolvedValue(['DF01']), select: jest.fn().mockReturnValue(['DF01']), check: jest.fn() };
    const service = new Datmb52Service({ query } as any, access as any);
    await service.resumen({} as any, {} as any);
    expect(query.mock.calls[2][0].includes('UNION ALL SELECT SUC, ART, ALMACEN, CTDA, CTOT FROM dbo.TRASPASO_STOCK_ALMACEN')).toBe(exists);
    expect(query.mock.calls[2][1]).toEqual(['DF01', null, null]);
  });
});
