import { acquirePsFolioMutex, acquirePsFolioMutexSet } from './ps-folio-mutex';

describe('PS folio mutex API wrapper', () => {
  it('calls helper in caller transaction with create identity and reads outputs', async () => {
    let capturedSql = '';
    let capturedParameters: unknown[] | undefined;
    const query = jest.fn(async (sql: string, parameters?: unknown[]) => {
      capturedSql = sql;
      capturedParameters = parameters;
      return [{ IDFOL_CURRENT: null, IDFOL_INITIAL: 'PS-NEW', EXISTE: 0 }];
    });

    await expect(
      acquirePsFolioMutex({ query }, 'PS-NEW', true, 'PS-ROOT'),
    ).resolves.toEqual({
      idfolCurrent: null,
      idfolInitial: 'PS-NEW',
      exists: false,
    });
    expect(capturedSql).toContain('EXEC dbo.sp_ps_folio_mutex_acquire');
    expect(capturedParameters).toEqual(['PS-NEW', 1, 'PS-ROOT']);
    expect(capturedSql).toContain('@IDFOLINICIAL_NUEVO=@2');
    expect(capturedSql).toContain('@EXISTE=@EXISTE OUTPUT');
  });

  it('returns current folio for alias and marks it as existing', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { IDFOL_CURRENT: 'PS-CURRENT', IDFOL_INITIAL: 'PS-ROOT', EXISTE: true },
      ]);

    await expect(acquirePsFolioMutex({ query }, 'PS-ROOT')).resolves.toEqual({
      idfolCurrent: 'PS-CURRENT',
      idfolInitial: 'PS-ROOT',
      exists: true,
    });
    expect(query).toHaveBeenCalledWith(expect.any(String), [
      'PS-ROOT',
      0,
      null,
    ]);
  });

  it('propagates SQL denial so caller transaction can roll back', async () => {
    const denial = new Error('PS_FOLIO_MUTEX_AMBIGUOUS');
    const query = jest.fn().mockRejectedValue(denial);
    await expect(acquirePsFolioMutex({ query }, 'AMBIGUOUS')).rejects.toBe(
      denial,
    );
  });

  it('passes multiple folios to the deterministic SQL set helper', async () => {
    const query = jest.fn().mockResolvedValue([
      { REQUEST_ID: 1, IDFOL_CURRENT: 'CA-1', IDFOL_INITIAL: 'CA-ROOT', EXISTIA: 1 },
      { REQUEST_ID: 2, IDFOL_CURRENT: 'VF-2', IDFOL_INITIAL: 'VF-ROOT', EXISTIA: true },
    ]);
    const result = await acquirePsFolioMutexSet({ query }, [
      { requestId: 1, idfolInput: ' CA-ROOT ' },
      { requestId: 2, idfolInput: 'VF-2' },
    ]);
    expect(query.mock.calls[0][0]).toContain('sp_ps_folio_mutex_acquire_set');
    expect(query.mock.calls[0][1]).toEqual([1, 'CA-ROOT', 0, null, 2, 'VF-2', 0, null]);
    expect(result.get(1)).toEqual({ idfolCurrent: 'CA-1', idfolInitial: 'CA-ROOT', exists: true });
    expect(result.get(2)).toEqual({ idfolCurrent: 'VF-2', idfolInitial: 'VF-ROOT', exists: true });
  });
});
