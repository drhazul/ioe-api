import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SaveRifaConfigDto } from './save-rifa-config.dto';

describe('configuración monetaria de rifa', () => {
  it('acepta mínimo independiente y cantidad positiva por folio', async () => {
    const dto = plainToInstance(SaveRifaConfigDto, {
      MONTO_MINIMO: 2000,
      IMPORTE_POR_FOLIO: 500,
    });
    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([
    { MONTO_MINIMO: -1, IMPORTE_POR_FOLIO: 500 },
    { MONTO_MINIMO: 0, IMPORTE_POR_FOLIO: 0 },
    { MONTO_MINIMO: 0, IMPORTE_POR_FOLIO: 1.001 },
    { MONTO_MINIMO: 0, IMPORTE_POR_FOLIO: 99999999999999 },
    { MONTO_MINIMO: null, IMPORTE_POR_FOLIO: 500 },
  ])('rechaza importes inválidos: %p', async (input) => {
    const errors = await validate(plainToInstance(SaveRifaConfigDto, input));
    expect(errors.length).toBeGreaterThan(0);
  });
});
