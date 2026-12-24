import { BadRequestException, ConflictException } from '@nestjs/common';
import { DatArtService } from './datart.service';

describe('captura UPC de cotizaciones', () => {
  let service: DatArtService;
  let qb: any;
  beforeEach(() => {
    qb = { where: jest.fn(), andWhere: jest.fn(), orderBy: jest.fn(), addOrderBy: jest.fn(), take: jest.fn(), getMany: jest.fn() };
    for (const name of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'take']) qb[name].mockReturnValue(qb);
    service = new DatArtService({} as any, { createQueryBuilder: () => qb } as any, {} as any);
  });
  it.each(['0015100090', '07858102172', '001234567890123456', 'ABC1234567'])('busca UPC completo %s', async (code) => {
    qb.getMany.mockResolvedValue([{ UPC: code }]);
    await expect(service.findQuickUpc('df01', code)).resolves.toEqual([{ UPC: code }]);
    expect(qb.where).toHaveBeenCalledWith('art.SUC = :suc', { suc: 'DF01' });
    expect(qb.andWhere).toHaveBeenCalledWith('art.UPC = :upc', { upc: code });
    expect(qb.andWhere).toHaveBeenCalledWith('(art.BLOQ IS NULL OR art.BLOQ <> -1)');
    expect(qb.take).toHaveBeenCalledWith(2);
  });
  it('mantiene búsqueda por prefijo de 12 y rechaza ambigüedad', async () => {
    qb.getMany.mockResolvedValue([{ ART: '1' }, { ART: '2' }]);
    await expect(service.findQuickUpc('DF01', '123456789012')).rejects.toBeInstanceOf(ConflictException);
    expect(qb.andWhere).toHaveBeenCalledWith('LEFT(art.UPC, 12) = :upc', { upc: '123456789012' });
  });
  it('rechaza entrada inválida', async () => {
    await expect(service.findQuickUpc('DF01', '123')).rejects.toBeInstanceOf(BadRequestException);
  });
  it('descarta automáticamente el dígito 13 en backend', async () => {
    qb.getMany.mockResolvedValue([{ UPC: '123456789012' }]);
    await service.findQuickUpc('DF01', '1234567890123');
    expect(qb.andWhere).toHaveBeenCalledWith('LEFT(art.UPC, 12) = :upc', { upc: '123456789012' });
  });
});
