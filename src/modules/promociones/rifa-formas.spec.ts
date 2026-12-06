import { consultarFormasRifa } from './rifa-formas';

describe('lectura del catálogo de formas para rifa', () => {
  it('resuelve formas exactas sin inferir categoría por ASPEL', async () => {
    const query = jest.fn().mockResolvedValue([
      { FORM: 'EFECTIVO', ASPEL: 1 },
      { FORM: 'TARJETA CREDITO', ASPEL: 4 },
    ]);
    const rows = await consultarFormasRifa({ query }, [
      ' efectivo ',
      'TARJETA CREDITO',
    ]);
    expect(rows.get('EFECTIVO')).toEqual({ forma: 'EFECTIVO', aspel: 1 });
    expect(rows.get('TARJETA CREDITO')).toEqual({
      forma: 'TARJETA CREDITO',
      aspel: 4,
    });
  });
  it('rechaza forma inexistente o duplicada', async () => {
    await expect(
      consultarFormasRifa({ query: jest.fn().mockResolvedValue([]) }, [
        'EFECTIVO',
      ]),
    ).rejects.toThrow('no encontrada');
    await expect(
      consultarFormasRifa(
        {
          query: jest.fn().mockResolvedValue([
            { FORM: 'EFECTIVO', ASPEL: 1 },
            { FORM: ' efectivo ', ASPEL: 1 },
          ]),
        },
        ['EFECTIVO'],
      ),
    ).rejects.toThrow('duplicada');
  });
});
