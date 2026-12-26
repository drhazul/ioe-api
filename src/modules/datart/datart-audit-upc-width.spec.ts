import { BadRequestException } from '@nestjs/common';
import { DatArtService } from './datart.service';

describe('UPC en auditoría de carga masiva', () => {
  const service = new DatArtService({} as never, {} as never, {} as never);

  it('preserva el UPC anterior completo de 18 caracteres al mapear incidencias', () => {
    const [issue] = (service as any).mapIssues([
      {
        RENGLON: 3,
        SUC: 'DF24',
        ART: 'ART-1',
        UPC: '123456789012345678',
        ERROR_DETALLE: 'Conflicto de catálogo',
      },
    ]);

    expect(issue.upc).toBe('123456789012345678');
  });

  it('mantiene la captura masiva limitada a 15 caracteres', () => {
    expect((service as any).massiveKey('123456789012345', 15, 'UPC', 2)).toBe(
      '123456789012345',
    );
    expect(() =>
      (service as any).massiveKey('1234567890123456', 15, 'UPC', 2),
    ).toThrow(BadRequestException);
  });
});
