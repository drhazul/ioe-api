export type PsFolioMutexExecutor = {
  query(sql: string, parameters?: unknown[]): Promise<unknown[]>;
};

export type PsFolioMutexResult = {
  idfolCurrent: string | null;
  idfolInitial: string | null;
  exists: boolean;
};

export type PsFolioMutexSetInput = {
  requestId: number;
  idfolInput: string;
  allowCreate?: boolean;
  idfolInicialNuevo?: string | null;
};

/** Acquire PS folio's database mutex before API code reads or locks its rows. */
export async function acquirePsFolioMutex(
  executor: PsFolioMutexExecutor,
  idfolInput: string,
  allowCreate = false,
  idfolInicialNuevo?: string | null,
): Promise<PsFolioMutexResult> {
  const input = String(idfolInput ?? '').trim();
  if (!input) throw new Error('IDFOL requerido para bloquear folio PS');

  const rows = (await executor.query(
    `
    DECLARE @IDFOL_CURRENT NVARCHAR(255) = NULL;
    DECLARE @IDFOL_INITIAL NVARCHAR(255) = NULL;
    DECLARE @EXISTE BIT = 0;
    EXEC dbo.sp_ps_folio_mutex_acquire
      @IDFOL_INPUT=@0,
      @ALLOW_CREATE=@1,
      @IDFOL_CURRENT=@IDFOL_CURRENT OUTPUT,
      @IDFOL_INITIAL=@IDFOL_INITIAL OUTPUT,
      @EXISTE=@EXISTE OUTPUT,
      @IDFOLINICIAL_NUEVO=@2;
    SELECT @IDFOL_CURRENT AS IDFOL_CURRENT,
           @IDFOL_INITIAL AS IDFOL_INITIAL,
           @EXISTE AS EXISTE;
    `,
    [
      input,
      allowCreate ? 1 : 0,
      String(idfolInicialNuevo ?? '').trim() || null,
    ],
  )) as Array<Record<string, unknown>>;

  const row = rows[0] ?? {};
  const idfolCurrent =
    typeof row.IDFOL_CURRENT === 'string' ? row.IDFOL_CURRENT.trim() : '';
  const idfolInitial =
    typeof row.IDFOL_INITIAL === 'string' ? row.IDFOL_INITIAL.trim() : '';
  const exists = row.EXISTE === true || Number(row.EXISTE ?? 0) === 1;
  return {
    idfolCurrent: idfolCurrent || null,
    idfolInitial: idfolInitial || null,
    exists,
  };
}

/** Acquire multiple folio identities in the SQL helper's deterministic order. */
export async function acquirePsFolioMutexSet(
  executor: PsFolioMutexExecutor,
  inputs: PsFolioMutexSetInput[],
): Promise<Map<number, PsFolioMutexResult>> {
  if (inputs.length === 0) throw new Error('Se requiere al menos un folio para bloquear');
  const requestIds = new Set<number>();
  const parameters: unknown[] = [];
  const rows = inputs.map((input) => {
    const idfolInput = String(input.idfolInput ?? '').trim();
    if (!idfolInput || idfolInput.length > 255) {
      throw new Error('IDFOL inválido para bloquear folio PS');
    }
    if (!Number.isInteger(input.requestId) || input.requestId < 1 || requestIds.has(input.requestId)) {
      throw new Error('REQUEST_ID inválido o duplicado para bloquear folios PS');
    }
    requestIds.add(input.requestId);
    const offset = parameters.length;
    parameters.push(
      input.requestId,
      idfolInput,
      input.allowCreate ? 1 : 0,
      String(input.idfolInicialNuevo ?? '').trim() || null,
    );
    return `(@${offset}, @${offset + 1}, @${offset + 2}, @${offset + 3})`;
  });
  const resultRows = (await executor.query(
    `
    DECLARE @INPUTS dbo.PS_FOLIO_MUTEX_INPUT;
    INSERT INTO @INPUTS (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
    VALUES ${rows.join(', ')};
    DECLARE @RESULT TABLE (
      REQUEST_ID INT PRIMARY KEY,
      IDFOL_CURRENT NVARCHAR(255),
      IDFOL_INITIAL NVARCHAR(255),
      EXISTIA BIT NOT NULL
    );
    INSERT INTO @RESULT (REQUEST_ID, IDFOL_CURRENT, IDFOL_INITIAL, EXISTIA)
    EXEC dbo.sp_ps_folio_mutex_acquire_set @INPUTS = @INPUTS;
    SELECT REQUEST_ID, IDFOL_CURRENT, IDFOL_INITIAL, EXISTIA FROM @RESULT;
    `,
    parameters,
  )) as Array<Record<string, unknown>>;

  return new Map(
    resultRows.map((row) => {
      const requestId = Number(row.REQUEST_ID ?? row.request_id);
      const current = row.IDFOL_CURRENT ?? row.idfol_current;
      const initial = row.IDFOL_INITIAL ?? row.idfol_initial;
      const exists = row.EXISTIA ?? row.existia;
      return [
        requestId,
        {
          idfolCurrent: typeof current === 'string' ? current.trim() || null : null,
          idfolInitial: typeof initial === 'string' ? initial.trim() || null : null,
          exists: exists === true || Number(exists ?? 0) === 1,
        },
      ];
    }),
  );
}
