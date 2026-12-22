import { ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { DatContCapService } from './datcontcap.service';

describe('idempotencia de capturas', () => {
  const user = { sub: 9, suc: 'DF01', roleId: 10 } as never;
  const dto = { cont: 'C1', suc: 'DF01', art: 'A1', almacen: '001', cantidad: 2, capturaUuid: 'uuid' } as never;
  const saved = { ID: 1, SUC: 'DF01', CONT: 'C1', ART: 'A1', UPC: '123', ALMACEN: '001', CANT: 2, TIPO_MOV: 'ADD', IDUSUARIO: 9, CAPTURA_UUID: 'uuid' };

  function setup(existing: object, collision = false) {
    const repo = { findOne: jest.fn().mockResolvedValue(existing) };
    const scoped = {
      findOne: jest.fn().mockResolvedValue(collision ? null : existing),
      create: jest.fn(x => x),
      save: jest.fn().mockRejectedValue(new QueryFailedError('INSERT', [], new Error('UQ_DAT_CONT_CAPTURA_UUID'))),
    };
    const runner = { connect: jest.fn(), startTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(), manager: { getRepository: () => scoped } };
    const service = new DatContCapService({ createQueryRunner: () => runner } as never, repo as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    jest.spyOn(service as any, 'resolveConteo').mockResolvedValue({ cont: 'C1', suc: 'DF01', ctrl: { ESTA: 'CAPTURA' } });
    jest.spyOn(service as any, 'resolveArticulo').mockResolvedValue({ art: 'A1', upc: '123' });
    jest.spyOn(service as any, 'validateArticuloEnConteo').mockResolvedValue(undefined);
    return { service, runner };
  }

  it.each([false, true])('acepta reintento idéntico, carrera=%s', async collision => {
    const { service, runner } = setup(saved, collision);
    await expect(service.capturar(dto, user)).resolves.toMatchObject({ id: 1, idempotent: true });
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  });

  it.each(['SUC', 'CONT', 'ART', 'UPC', 'ALMACEN', 'CANT', 'TIPO_MOV', 'IDUSUARIO'])('rechaza UUID con %s distinto', async field => {
    const { service } = setup({ ...saved, [field]: field === 'CANT' || field === 'IDUSUARIO' ? 99 : 'OTRO' });
    await expect(service.capturar(dto, user)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza captura ajena también después de colisión concurrente', async () => {
    const { service, runner } = setup({ ...saved, SUC: 'DF99' }, true);
    await expect(service.capturar(dto, user)).rejects.toBeInstanceOf(ConflictException);
    expect(runner.rollbackTransaction).toHaveBeenCalledTimes(1);
  });
});
