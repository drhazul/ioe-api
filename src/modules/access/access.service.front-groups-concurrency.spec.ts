import { ConflictException } from '@nestjs/common';
import { AccessService } from './access.service';
import { GrupmodFrontModEntity } from '../me/entities/grupmod-front-mod.entity';

describe('concurrencia al asignar módulos Front', () => {
  it('serializa escrituras del mismo grupo y rechaza segundo snapshot obsoleto', async () => {
    let relationIds = [1, 2];
    let transactionTail = Promise.resolve();
    const manager = {
      findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }),
      find: jest.fn().mockImplementation(async () =>
        relationIds.map((id) => ({ IDMOD_FRONT: id })),
      ),
      query: jest.fn().mockResolvedValue([{ total: 0 }]),
      delete: jest.fn().mockImplementation(async (_entity, criteria) => {
        const removed = criteria.IDMOD_FRONT.value as number[];
        relationIds = relationIds.filter((id) => !removed.includes(id));
      }),
      create: jest.fn((_entity, row) => row),
      save: jest.fn().mockImplementation(async (_entity, rows) => {
        relationIds.push(...rows.map((row) => row.IDMOD_FRONT));
      }),
    };
    const relationRepo = {
      manager: {
        transaction: jest.fn((callback) => {
          const result = transactionTail.then(() => callback(manager));
          transactionTail = result.then(
            () => undefined,
            () => undefined,
          );
          return result;
        }),
      },
    };
    const service = new AccessService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {
        find: jest.fn().mockResolvedValue(
          [1, 2, 3, 4].map((id) => ({ IDMOD_FRONT: id })),
        ),
      } as any,
      {
        findOne: jest.fn().mockResolvedValue({ IDGRUPMOD_FRONT: 7 }),
      } as any,
      relationRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const results = await Promise.allSettled([
      service.setGrupoFrontMods(7, {
        idModFront: [1, 3],
        expectedIdModFront: [1, 2],
      }),
      service.setGrupoFrontMods(7, {
        idModFront: [1, 4],
        expectedIdModFront: [1, 2],
      }),
    ]);

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<unknown> =>
        result.status === 'fulfilled',
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect((rejected[0].reason as ConflictException).getStatus()).toBe(409);
    expect(manager.findOne).toHaveBeenCalledTimes(2);
    expect(
      manager.findOne.mock.calls.every(
        ([, options]) => options.lock.mode === 'pessimistic_write',
      ),
    ).toBe(true);
    expect(manager.delete).toHaveBeenCalledTimes(1);
    expect(manager.save).toHaveBeenCalledTimes(1);
    expect(relationIds).toEqual([1, 3]);
    expect(manager.save).toHaveBeenCalledWith(GrupmodFrontModEntity, [
      { IDGRUPMOD_FRONT: 7, IDMOD_FRONT: 3 },
    ]);
  });
});
