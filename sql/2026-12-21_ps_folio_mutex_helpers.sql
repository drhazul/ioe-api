SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

DECLARE @mutexEngineVersion NVARCHAR(128) = CONVERT(NVARCHAR(128), SERVERPROPERTY('ProductVersion'));
DECLARE @mutexEngineMajor INT = TRY_CONVERT(INT, PARSENAME(@mutexEngineVersion, 4));
DECLARE @mutexEngineBuild INT = TRY_CONVERT(INT, PARSENAME(@mutexEngineVersion, 2));
IF @mutexEngineMajor IS NULL
   OR @mutexEngineMajor < 13
   OR (@mutexEngineMajor = 13 AND @mutexEngineBuild < 4001)
  THROW 57500, N'El mutex PS requiere SQL Server 2016 SP1 o posterior.', 1;
GO

/*
  PS folio identity mutex and structural guards.
  Source-only migration. Run only after target/version/schema preflight.
  Does not rewrite existing business rows.
*/

IF OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR', N'U') IS NULL
  THROW 57500, N'No existe dbo.PV_CTR_FOL_ASVR para instalar el mutex PS.', 1;

IF COL_LENGTH(N'dbo.PV_CTR_FOL_ASVR', N'IDFOL') IS NULL
   OR COL_LENGTH(N'dbo.PV_CTR_FOL_ASVR', N'IDFOLINICIAL') IS NULL
  THROW 57500, N'Faltan IDFOL/IDFOLINICIAL en dbo.PV_CTR_FOL_ASVR.', 1;

IF EXISTS (
  SELECT 1
  FROM dbo.PV_CTR_FOL_ASVR
  WHERE IDFOL IS NULL
     OR NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))) COLLATE Latin1_General_100_BIN2, N'') IS NULL
)
  THROW 57500, N'IDFOL contiene valor vacío; se requiere conciliación previa.', 1;

IF EXISTS (
  SELECT NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))) COLLATE Latin1_General_100_BIN2, N'')
  FROM dbo.PV_CTR_FOL_ASVR
  GROUP BY NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))) COLLATE Latin1_General_100_BIN2, N'')
  HAVING COUNT_BIG(*) > 1
)
  THROW 57500, N'IDFOL normalizado contiene duplicados; se requiere conciliación previa.', 1;

IF EXISTS (
  SELECT NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOLINICIAL)))) COLLATE Latin1_General_100_BIN2, N'')
  FROM dbo.PV_CTR_FOL_ASVR
  WHERE IDFOLINICIAL IS NOT NULL
  GROUP BY NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOLINICIAL)))) COLLATE Latin1_General_100_BIN2, N'')
  HAVING COUNT_BIG(*) > 1
)
  THROW 57500, N'IDFOLINICIAL normalizado contiene duplicados; se requiere conciliación previa.', 1;

DECLARE @idfolInicialInvalidCount BIGINT;
SELECT @idfolInicialInvalidCount = COUNT_BIG(*)
FROM dbo.PV_CTR_FOL_ASVR
WHERE IDFOLINICIAL IS NULL
   OR NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOLINICIAL)))) COLLATE Latin1_General_100_BIN2, N'') IS NULL;
IF @idfolInicialInvalidCount > 0
  THROW 57500, N'IDFOLINICIAL contiene NULL/vacío; se requiere conciliación previa.', 1;

IF EXISTS (
  SELECT 1
  FROM dbo.PV_CTR_FOL_ASVR AS currentFolio
  INNER HASH JOIN dbo.PV_CTR_FOL_ASVR AS aliasFolio
    ON NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), currentFolio.IDFOL)))) COLLATE Latin1_General_100_BIN2, N'')
     = NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), aliasFolio.IDFOLINICIAL)))) COLLATE Latin1_General_100_BIN2, N'')
   AND currentFolio.IDFOL <> aliasFolio.IDFOL
)
  THROW 57500, N'IDFOL/IDFOLINICIAL cruza entre filas; se requiere conciliación previa.', 1;
GO

IF COL_LENGTH(N'dbo.PV_CTR_FOL_ASVR', N'IDFOL_MUTEX_KEY') IS NULL
BEGIN
  ALTER TABLE dbo.PV_CTR_FOL_ASVR
    ADD IDFOL_MUTEX_KEY AS
      NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))) COLLATE Latin1_General_100_BIN2, N'') PERSISTED;
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.computed_columns
  WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND name = N'IDFOL_MUTEX_KEY'
)
  THROW 57500, N'IDFOL_MUTEX_KEY existe como columna no calculada.', 1;

IF EXISTS (
  SELECT 1
  FROM sys.computed_columns
  WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND name = N'IDFOL_MUTEX_KEY'
    AND (
      is_persisted <> 1
      OR ISNULL(COLUMNPROPERTY(object_id, name, 'IsDeterministic'), 0) <> 1
      OR ISNULL(COLUMNPROPERTY(object_id, name, 'IsPrecise'), 0) <> 1
      OR definition IS NULL
      OR UPPER(REPLACE(REPLACE(REPLACE(REPLACE(definition, N' ', N''), CHAR(9), N''), N'[', N''), N']', N''))
         <> N'(NULLIF((UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255),IDFOL)))))COLLATELATIN1_GENERAL_100_BIN2,N' + NCHAR(39) + NCHAR(39) + N'))'
    )
)
  THROW 57500, N'IDFOL_MUTEX_KEY existe con expresión o persistencia inesperada.', 1;
GO

IF COL_LENGTH(N'dbo.PV_CTR_FOL_ASVR', N'IDFOLINICIAL_MUTEX_KEY') IS NULL
BEGIN
  ALTER TABLE dbo.PV_CTR_FOL_ASVR
    ADD IDFOLINICIAL_MUTEX_KEY AS
      NULLIF(UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOLINICIAL)))) COLLATE Latin1_General_100_BIN2, N'') PERSISTED;
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.computed_columns
  WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND name = N'IDFOLINICIAL_MUTEX_KEY'
)
  THROW 57500, N'IDFOLINICIAL_MUTEX_KEY existe como columna no calculada.', 1;

IF EXISTS (
  SELECT 1
  FROM sys.computed_columns
  WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND name = N'IDFOLINICIAL_MUTEX_KEY'
    AND (
      is_persisted <> 1
      OR ISNULL(COLUMNPROPERTY(object_id, name, 'IsDeterministic'), 0) <> 1
      OR ISNULL(COLUMNPROPERTY(object_id, name, 'IsPrecise'), 0) <> 1
      OR definition IS NULL
      OR UPPER(REPLACE(REPLACE(REPLACE(REPLACE(definition, N' ', N''), CHAR(9), N''), N'[', N''), N']', N''))
         <> N'(NULLIF((UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255),IDFOLINICIAL)))))COLLATELATIN1_GENERAL_100_BIN2,N' + NCHAR(39) + NCHAR(39) + N'))'
    )
)
  THROW 57500, N'IDFOLINICIAL_MUTEX_KEY existe con expresión o persistencia inesperada.', 1;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND name = N'UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY'
)
BEGIN
  CREATE UNIQUE INDEX UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY
    ON dbo.PV_CTR_FOL_ASVR (IDFOL_MUTEX_KEY)
    WHERE IDFOL IS NOT NULL;
END;
GO

DECLARE @idfolMutexIndexId INT;
SELECT @idfolMutexIndexId = index_id
FROM sys.indexes
WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
  AND name = N'UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY';
IF @idfolMutexIndexId IS NULL
  THROW 57500, N'No se pudo verificar UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY.', 1;
IF EXISTS (
  SELECT 1
  FROM sys.indexes AS i
  WHERE i.object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND i.index_id = @idfolMutexIndexId
    AND (
      i.is_unique <> 1
      OR i.has_filter <> 1
      OR i.is_disabled <> 0
      OR i.is_hypothetical <> 0
      OR i.type <> 2
      OR UPPER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(i.filter_definition, N' ', N''), CHAR(9), N''), N'[', N''), N']', N''), N'(', N''), N')', N''))
         <> N'IDFOLISNOTNULL'
    )
)
  THROW 57500, N'UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY existe con unicidad/filtro inesperado.', 1;
IF (SELECT COUNT(*) FROM sys.index_columns WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR') AND index_id = @idfolMutexIndexId) <> 1
   OR NOT EXISTS (
     SELECT 1 FROM sys.index_columns
     WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
       AND index_id = @idfolMutexIndexId
       AND column_id = COLUMNPROPERTY(OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR'), N'IDFOL_MUTEX_KEY', 'ColumnId')
       AND key_ordinal = 1
       AND is_included_column = 0
   )
  THROW 57500, N'UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY existe con columnas inesperadas.', 1;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND name = N'UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY'
)
BEGIN
  CREATE UNIQUE INDEX UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY
    ON dbo.PV_CTR_FOL_ASVR (IDFOLINICIAL_MUTEX_KEY)
    WHERE IDFOLINICIAL IS NOT NULL;
END;
GO

DECLARE @idfolInitialMutexIndexId INT;
SELECT @idfolInitialMutexIndexId = index_id
FROM sys.indexes
WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
  AND name = N'UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY';
IF @idfolInitialMutexIndexId IS NULL
  THROW 57500, N'No se pudo verificar UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY.', 1;
IF EXISTS (
  SELECT 1
  FROM sys.indexes AS i
  WHERE i.object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
    AND i.index_id = @idfolInitialMutexIndexId
    AND (
      i.is_unique <> 1
      OR i.has_filter <> 1
      OR i.is_disabled <> 0
      OR i.is_hypothetical <> 0
      OR i.type <> 2
      OR UPPER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(i.filter_definition, N' ', N''), CHAR(9), N''), N'[', N''), N']', N''), N'(', N''), N')', N''))
         <> N'IDFOLINICIALISNOTNULL'
    )
)
  THROW 57500, N'UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY existe con unicidad/filtro inesperado.', 1;
IF (SELECT COUNT(*) FROM sys.index_columns WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR') AND index_id = @idfolInitialMutexIndexId) <> 1
   OR NOT EXISTS (
     SELECT 1 FROM sys.index_columns
     WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR')
       AND index_id = @idfolInitialMutexIndexId
       AND column_id = COLUMNPROPERTY(OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR'), N'IDFOLINICIAL_MUTEX_KEY', 'ColumnId')
       AND key_ordinal = 1
       AND is_included_column = 0
   )
  THROW 57500, N'UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY existe con columnas inesperadas.', 1;
GO

CREATE OR ALTER TRIGGER dbo.TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD
ON dbo.PV_CTR_FOL_ASVR
AFTER INSERT, UPDATE
AS
BEGIN
  SET NOCOUNT ON;

  IF EXISTS (SELECT 1 FROM deleted)
     AND NOT UPDATE(IDFOL)
     AND NOT EXISTS (
       SELECT 1
       FROM inserted AS newFolio
       INNER JOIN deleted AS oldFolio ON oldFolio.IDFOL = newFolio.IDFOL
       WHERE ISNULL(newFolio.IDFOLINICIAL_MUTEX_KEY, N'')
          <> ISNULL(oldFolio.IDFOLINICIAL_MUTEX_KEY, N'')
     )
    RETURN;

  DECLARE @mutexKeys TABLE (
    KEY_VALUE NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY
  );
  DECLARE @mutexKey NVARCHAR(255);
  DECLARE @mutexResource NVARCHAR(255);
  DECLARE @mutexResult INT;

  INSERT INTO @mutexKeys (KEY_VALUE)
  SELECT DISTINCT valuesToLock.KEY_VALUE
  FROM (
    SELECT IDFOL_MUTEX_KEY AS KEY_VALUE FROM inserted
    UNION
    SELECT IDFOLINICIAL_MUTEX_KEY FROM inserted
    UNION
    SELECT IDFOL_MUTEX_KEY FROM deleted
    UNION
    SELECT IDFOLINICIAL_MUTEX_KEY FROM deleted
  ) AS valuesToLock
  WHERE valuesToLock.KEY_VALUE IS NOT NULL;

  DECLARE mutex_value_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT KEY_VALUE
    FROM @mutexKeys
    ORDER BY KEY_VALUE COLLATE Latin1_General_100_BIN2;

  OPEN mutex_value_cursor;
  FETCH NEXT FROM mutex_value_cursor INTO @mutexKey;
  WHILE @@FETCH_STATUS = 0
  BEGIN
  SET @mutexResource = N'PS:FOLIO:VALUE:'
      + CONVERT(NVARCHAR(64), CONVERT(VARCHAR(64), HASHBYTES('SHA2_256', @mutexKey), 2));
    EXEC @mutexResult = sys.sp_getapplock
      @Resource = @mutexResource,
      @LockMode = N'Exclusive',
      @LockOwner = N'Transaction',
      @LockTimeout = 10000,
      @DbPrincipal = N'public';
    IF @mutexResult < 0
      THROW 57501, N'No se pudo adquirir mutex PS para validar identidad del folio.', 1;
    FETCH NEXT FROM mutex_value_cursor INTO @mutexKey;
  END;
  CLOSE mutex_value_cursor;
  DEALLOCATE mutex_value_cursor;

  IF EXISTS (
    SELECT 1
    FROM deleted AS oldFolio
    WHERE UPPER(LTRIM(RTRIM(ISNULL(oldFolio.AUT, N'')))) = N'PS'
      AND oldFolio.IDFOLINICIAL_MUTEX_KEY IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM inserted AS newFolio
        WHERE newFolio.IDFOLINICIAL_MUTEX_KEY = oldFolio.IDFOLINICIAL_MUTEX_KEY
          AND ISNULL(CONVERT(NVARCHAR(255), newFolio.IDFOLINICIAL), N'')
             = ISNULL(CONVERT(NVARCHAR(255), oldFolio.IDFOLINICIAL), N'')
      )
  )
    THROW 57502, N'IDFOLINICIAL es inmutable para folios PS.', 1;

  IF EXISTS (
    SELECT 1
    FROM inserted AS newFolio
    WHERE newFolio.IDFOL_MUTEX_KEY IS NULL
       OR (
         UPPER(LTRIM(RTRIM(ISNULL(newFolio.AUT, N'')))) = N'PS'
         AND newFolio.IDFOLINICIAL_MUTEX_KEY IS NULL
       )
  )
    THROW 57505, N'IDFOL o IDFOLINICIAL PS no puede ser vacío.', 1;

  IF EXISTS (
    SELECT 1
    FROM inserted AS newFolio
    INNER JOIN dbo.PV_CTR_FOL_ASVR AS otherFolio WITH (UPDLOCK, HOLDLOCK)
      ON otherFolio.IDFOL_MUTEX_KEY = newFolio.IDFOLINICIAL_MUTEX_KEY
    WHERE newFolio.IDFOLINICIAL_MUTEX_KEY IS NOT NULL
      AND otherFolio.IDFOL_MUTEX_KEY <> newFolio.IDFOL_MUTEX_KEY
  )
    THROW 57503, N'IDFOLINICIAL colisiona con IDFOL de otra fila.', 1;

  IF EXISTS (
    SELECT 1
    FROM inserted AS newFolio
    INNER JOIN dbo.PV_CTR_FOL_ASVR AS otherFolio WITH (UPDLOCK, HOLDLOCK)
      ON otherFolio.IDFOLINICIAL_MUTEX_KEY = newFolio.IDFOL_MUTEX_KEY
    WHERE newFolio.IDFOL_MUTEX_KEY IS NOT NULL
      AND otherFolio.IDFOL_MUTEX_KEY <> newFolio.IDFOL_MUTEX_KEY
  )
    THROW 57504, N'IDFOL colisiona con IDFOLINICIAL de otra fila.', 1;
END;
GO

IF TYPE_ID(N'dbo.PS_FOLIO_MUTEX_INPUT') IS NULL
BEGIN
  EXEC(N'CREATE TYPE dbo.PS_FOLIO_MUTEX_INPUT AS TABLE (
    REQUEST_ID INT NOT NULL PRIMARY KEY,
    IDFOL_INPUT NVARCHAR(255) NOT NULL,
    ALLOW_CREATE BIT NOT NULL,
    IDFOLINICIAL_NUEVO NVARCHAR(255) NULL
  );');
END;
ELSE
BEGIN
  DECLARE @mutexInputTypeObjectId INT;
  SELECT @mutexInputTypeObjectId = type_table_object_id
  FROM sys.table_types
  WHERE user_type_id = TYPE_ID(N'dbo.PS_FOLIO_MUTEX_INPUT');

  IF @mutexInputTypeObjectId IS NULL
     OR (SELECT COUNT(*) FROM sys.columns WHERE object_id = @mutexInputTypeObjectId) <> 4
     OR EXISTS (
       SELECT 1
       FROM (VALUES
         (1, N'REQUEST_ID', 56, 4, 0),
         (2, N'IDFOL_INPUT', 231, 510, 0),
         (3, N'ALLOW_CREATE', 104, 1, 0),
         (4, N'IDFOLINICIAL_NUEVO', 231, 510, 1)
       ) AS expected(column_id, name, system_type_id, max_length, is_nullable)
       LEFT JOIN sys.columns AS actual
         ON actual.object_id = @mutexInputTypeObjectId
        AND actual.column_id = expected.column_id
       WHERE actual.name <> expected.name
          OR actual.name IS NULL
          OR actual.system_type_id <> expected.system_type_id
          OR actual.max_length <> expected.max_length
          OR actual.is_nullable <> expected.is_nullable
     )
     OR NOT EXISTS (
       SELECT 1
       FROM sys.indexes AS typeIndex
       INNER JOIN sys.index_columns AS typeIndexColumn
         ON typeIndexColumn.object_id = typeIndex.object_id
        AND typeIndexColumn.index_id = typeIndex.index_id
       WHERE typeIndex.object_id = @mutexInputTypeObjectId
         AND typeIndex.is_primary_key = 1
         AND typeIndexColumn.column_id = COLUMNPROPERTY(@mutexInputTypeObjectId, N'REQUEST_ID', 'ColumnId')
         AND typeIndexColumn.key_ordinal = 1
         AND (SELECT COUNT(*) FROM sys.index_columns WHERE object_id = typeIndex.object_id AND index_id = typeIndex.index_id) = 1
     )
    THROW 57500, N'PS_FOLIO_MUTEX_INPUT existe con columnas o clave inesperadas.', 1;
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_ps_folio_mutex_acquire_set
  @INPUTS dbo.PS_FOLIO_MUTEX_INPUT READONLY
AS
BEGIN
  SET NOCOUNT ON;

  IF @@TRANCOUNT = 0
    THROW 57500, N'El mutex PS requiere transacción activa del llamador.', 1;
  IF NOT EXISTS (SELECT 1 FROM @INPUTS)
    THROW 57500, N'El conjunto de mutex PS está vacío.', 1;
  IF EXISTS (SELECT 1 FROM @INPUTS WHERE NULLIF(LTRIM(RTRIM(IDFOL_INPUT)), N'') IS NULL)
    THROW 57500, N'IDFOL_INPUT vacío en conjunto de mutex PS.', 1;
  IF EXISTS (
    SELECT 1 FROM @INPUTS
    WHERE IDFOLINICIAL_NUEVO IS NOT NULL
      AND NULLIF(LTRIM(RTRIM(IDFOLINICIAL_NUEVO)), N'') IS NULL
  )
    THROW 57500, N'IDFOLINICIAL_NUEVO inválido para conjunto de mutex PS.', 1;

  DECLARE @candidateValues TABLE (
    REQUEST_ID INT NOT NULL,
    KEY_KIND CHAR(1) NOT NULL,
    KEY_VALUE NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    PRIMARY KEY (REQUEST_ID, KEY_KIND)
  );
  INSERT INTO @candidateValues (REQUEST_ID, KEY_KIND, KEY_VALUE)
  SELECT REQUEST_ID, 'I', UPPER(LTRIM(RTRIM(IDFOL_INPUT))) COLLATE Latin1_General_100_BIN2
  FROM @INPUTS
  UNION ALL
  SELECT REQUEST_ID, 'N', UPPER(LTRIM(RTRIM(IDFOLINICIAL_NUEVO))) COLLATE Latin1_General_100_BIN2
  FROM @INPUTS
  WHERE IDFOLINICIAL_NUEVO IS NOT NULL;

  DECLARE @rawLockKeys TABLE (
    KEY_VALUE NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY
  );
  INSERT INTO @rawLockKeys (KEY_VALUE)
  SELECT DISTINCT KEY_VALUE FROM @candidateValues;

  DECLARE @lockKey NVARCHAR(255);
  DECLARE @resource NVARCHAR(255);
  DECLARE @lockResult INT;
  DECLARE raw_key_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT KEY_VALUE FROM @rawLockKeys ORDER BY KEY_VALUE COLLATE Latin1_General_100_BIN2;
  OPEN raw_key_cursor;
  FETCH NEXT FROM raw_key_cursor INTO @lockKey;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    SET @resource = N'PS:FOLIO:VALUE:'
      + CONVERT(NVARCHAR(64), CONVERT(VARCHAR(64), HASHBYTES('SHA2_256', @lockKey), 2));
    EXEC @lockResult = sys.sp_getapplock
      @Resource = @resource,
      @LockMode = N'Exclusive',
      @LockOwner = N'Transaction',
      @LockTimeout = 10000,
      @DbPrincipal = N'public';
    IF @lockResult < 0
      THROW 57501, N'No se pudo adquirir mutex PS de entrada.', 1;
    FETCH NEXT FROM raw_key_cursor INTO @lockKey;
  END;
  CLOSE raw_key_cursor;
  DEALLOCATE raw_key_cursor;

  DECLARE @matches TABLE (
    REQUEST_ID INT NOT NULL,
    KEY_KIND CHAR(1) NOT NULL,
    MATCH_KIND CHAR(1) NOT NULL,
    IDFOL_CURRENT NVARCHAR(255) NOT NULL,
    IDFOL_INITIAL NVARCHAR(255) NOT NULL,
    IDFOL_KEY NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    INITIAL_KEY NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @matches (REQUEST_ID, KEY_KIND, MATCH_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY)
  SELECT c.REQUEST_ID, c.KEY_KIND, 'D', CONVERT(NVARCHAR(255), h.IDFOL),
    CASE WHEN h.IDFOLINICIAL_MUTEX_KEY IS NULL THEN CONVERT(NVARCHAR(255), h.IDFOL) ELSE LTRIM(RTRIM(CONVERT(NVARCHAR(255), h.IDFOLINICIAL))) END,
    h.IDFOL_MUTEX_KEY, COALESCE(h.IDFOLINICIAL_MUTEX_KEY, h.IDFOL_MUTEX_KEY)
  FROM @candidateValues AS c
  INNER JOIN dbo.PV_CTR_FOL_ASVR AS h ON h.IDFOL_MUTEX_KEY = c.KEY_VALUE
  UNION ALL
  SELECT c.REQUEST_ID, c.KEY_KIND, 'A', CONVERT(NVARCHAR(255), h.IDFOL),
    CASE WHEN h.IDFOLINICIAL_MUTEX_KEY IS NULL THEN CONVERT(NVARCHAR(255), h.IDFOL) ELSE LTRIM(RTRIM(CONVERT(NVARCHAR(255), h.IDFOLINICIAL))) END,
    h.IDFOL_MUTEX_KEY, COALESCE(h.IDFOLINICIAL_MUTEX_KEY, h.IDFOL_MUTEX_KEY)
  FROM @candidateValues AS c
  INNER JOIN dbo.PV_CTR_FOL_ASVR AS h ON h.IDFOLINICIAL_MUTEX_KEY = c.KEY_VALUE;

  IF EXISTS (
    SELECT REQUEST_ID FROM @matches GROUP BY REQUEST_ID
    HAVING COUNT(DISTINCT IDFOL_KEY) > 1
  )
    THROW 57505, N'Alias PS ambiguo o colisión directa/alias entre filas.', 1;

  DECLARE @selected TABLE (
    REQUEST_ID INT NOT NULL,
    KEY_KIND CHAR(1) NOT NULL,
    IDFOL_CURRENT NVARCHAR(255) NOT NULL,
    IDFOL_INITIAL NVARCHAR(255) NOT NULL,
    IDFOL_KEY NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    INITIAL_KEY NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
    PRIMARY KEY (REQUEST_ID, KEY_KIND)
  );
  ;WITH ranked AS (
    SELECT REQUEST_ID, KEY_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY,
      ROW_NUMBER() OVER (PARTITION BY REQUEST_ID, KEY_KIND ORDER BY CASE WHEN MATCH_KIND = 'D' THEN 0 ELSE 1 END) AS rn
    FROM @matches
  )
  INSERT INTO @selected (REQUEST_ID, KEY_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY)
  SELECT REQUEST_ID, KEY_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY
  FROM ranked WHERE rn = 1;

  IF EXISTS (
    SELECT 1
    FROM @INPUTS AS i
    INNER JOIN @selected AS currentMatch
      ON currentMatch.REQUEST_ID = i.REQUEST_ID AND currentMatch.KEY_KIND = 'I'
    INNER JOIN @selected AS proposedInitialMatch
      ON proposedInitialMatch.REQUEST_ID = i.REQUEST_ID AND proposedInitialMatch.KEY_KIND = 'N'
    WHERE currentMatch.IDFOL_KEY <> proposedInitialMatch.IDFOL_KEY
  )
    THROW 57505, N'IDFOL y el IDFOLINICIAL propuesto resuelven folios distintos.', 1;

  DECLARE @resolved TABLE (
    REQUEST_ID INT NOT NULL PRIMARY KEY,
    ALLOW_CREATE BIT NOT NULL,
    EXISTIA BIT NOT NULL,
    IDFOL_CURRENT NVARCHAR(255) NOT NULL,
    IDFOL_INITIAL NVARCHAR(255) NOT NULL,
    INITIAL_KEY NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @resolved (REQUEST_ID, ALLOW_CREATE, EXISTIA, IDFOL_CURRENT, IDFOL_INITIAL, INITIAL_KEY)
  SELECT i.REQUEST_ID, i.ALLOW_CREATE,
    CONVERT(BIT, CASE WHEN inputMatch.REQUEST_ID IS NOT NULL OR initialMatch.REQUEST_ID IS NOT NULL THEN 1 ELSE 0 END),
    COALESCE(inputMatch.IDFOL_CURRENT, initialMatch.IDFOL_CURRENT, LTRIM(RTRIM(i.IDFOL_INPUT))),
    COALESCE(inputMatch.IDFOL_INITIAL, initialMatch.IDFOL_INITIAL,
      LTRIM(RTRIM(COALESCE(i.IDFOLINICIAL_NUEVO, i.IDFOL_INPUT)))),
    COALESCE(inputMatch.INITIAL_KEY, initialMatch.INITIAL_KEY,
      UPPER(LTRIM(RTRIM(COALESCE(i.IDFOLINICIAL_NUEVO, i.IDFOL_INPUT)))) COLLATE Latin1_General_100_BIN2)
  FROM @INPUTS AS i
  LEFT JOIN @selected AS inputMatch ON inputMatch.REQUEST_ID = i.REQUEST_ID AND inputMatch.KEY_KIND = 'I'
  LEFT JOIN @selected AS initialMatch ON initialMatch.REQUEST_ID = i.REQUEST_ID AND initialMatch.KEY_KIND = 'N';

  IF EXISTS (
    SELECT 1
    FROM @INPUTS AS i
    LEFT JOIN @selected AS inputMatch
      ON inputMatch.REQUEST_ID = i.REQUEST_ID AND inputMatch.KEY_KIND = 'I'
    WHERE i.ALLOW_CREATE = 0 AND inputMatch.REQUEST_ID IS NULL
  )
    THROW 57506, N'El IDFOL solicitado no existe como folio actual.', 1;

  IF EXISTS (
    SELECT 1 FROM @resolved WHERE ALLOW_CREATE = 0 AND EXISTIA = 0
  )
    THROW 57506, N'No existe folio PS para uno de los identificadores solicitados.', 1;

  DECLARE @stableLockKeys TABLE (
    KEY_VALUE NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY
  );
  INSERT INTO @stableLockKeys (KEY_VALUE)
  SELECT DISTINCT INITIAL_KEY FROM @resolved
  UNION
  SELECT DISTINCT UPPER(LTRIM(RTRIM(IDFOL_CURRENT))) COLLATE Latin1_General_100_BIN2
  FROM @resolved;

  DECLARE release_raw_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT KEY_VALUE FROM @rawLockKeys ORDER BY KEY_VALUE COLLATE Latin1_General_100_BIN2;
  OPEN release_raw_cursor;
  FETCH NEXT FROM release_raw_cursor INTO @lockKey;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    SET @resource = N'PS:FOLIO:VALUE:'
      + CONVERT(NVARCHAR(64), CONVERT(VARCHAR(64), HASHBYTES('SHA2_256', @lockKey), 2));
    EXEC @lockResult = sys.sp_releaseapplock
      @Resource = @resource,
      @LockOwner = N'Transaction',
      @DbPrincipal = N'public';
    IF @lockResult < 0
      THROW 57501, N'No se pudo liberar mutex PS de entrada.', 1;
    FETCH NEXT FROM release_raw_cursor INTO @lockKey;
  END;
  CLOSE release_raw_cursor;
  DEALLOCATE release_raw_cursor;

  DECLARE @finalLockKeys TABLE (
    KEY_VALUE NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY
  );
  INSERT INTO @finalLockKeys (KEY_VALUE)
  SELECT KEY_VALUE FROM @rawLockKeys
  UNION
  SELECT KEY_VALUE FROM @stableLockKeys;

  DECLARE stable_key_cursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT KEY_VALUE FROM @finalLockKeys ORDER BY KEY_VALUE COLLATE Latin1_General_100_BIN2;
  OPEN stable_key_cursor;
  FETCH NEXT FROM stable_key_cursor INTO @lockKey;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    SET @resource = N'PS:FOLIO:VALUE:'
      + CONVERT(NVARCHAR(64), CONVERT(VARCHAR(64), HASHBYTES('SHA2_256', @lockKey), 2));
    EXEC @lockResult = sys.sp_getapplock
      @Resource = @resource,
      @LockMode = N'Exclusive',
      @LockOwner = N'Transaction',
      @LockTimeout = 10000,
      @DbPrincipal = N'public';
    IF @lockResult < 0
      THROW 57501, N'No se pudo adquirir mutex PS por IDFOLINICIAL estable.', 1;
    FETCH NEXT FROM stable_key_cursor INTO @lockKey;
  END;
  CLOSE stable_key_cursor;
  DEALLOCATE stable_key_cursor;

  DELETE FROM @matches;
  INSERT INTO @matches (REQUEST_ID, KEY_KIND, MATCH_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY)
  SELECT c.REQUEST_ID, c.KEY_KIND, 'D', CONVERT(NVARCHAR(255), h.IDFOL),
    CASE WHEN h.IDFOLINICIAL_MUTEX_KEY IS NULL THEN CONVERT(NVARCHAR(255), h.IDFOL) ELSE LTRIM(RTRIM(CONVERT(NVARCHAR(255), h.IDFOLINICIAL))) END,
    h.IDFOL_MUTEX_KEY, COALESCE(h.IDFOLINICIAL_MUTEX_KEY, h.IDFOL_MUTEX_KEY)
  FROM @candidateValues AS c
  INNER JOIN dbo.PV_CTR_FOL_ASVR AS h WITH (UPDLOCK, HOLDLOCK) ON h.IDFOL_MUTEX_KEY = c.KEY_VALUE
  UNION ALL
  SELECT c.REQUEST_ID, c.KEY_KIND, 'A', CONVERT(NVARCHAR(255), h.IDFOL),
    CASE WHEN h.IDFOLINICIAL_MUTEX_KEY IS NULL THEN CONVERT(NVARCHAR(255), h.IDFOL) ELSE LTRIM(RTRIM(CONVERT(NVARCHAR(255), h.IDFOLINICIAL))) END,
    h.IDFOL_MUTEX_KEY, COALESCE(h.IDFOLINICIAL_MUTEX_KEY, h.IDFOL_MUTEX_KEY)
  FROM @candidateValues AS c
  INNER JOIN dbo.PV_CTR_FOL_ASVR AS h WITH (UPDLOCK, HOLDLOCK) ON h.IDFOLINICIAL_MUTEX_KEY = c.KEY_VALUE;

  IF EXISTS (
    SELECT REQUEST_ID FROM @matches GROUP BY REQUEST_ID
    HAVING COUNT(DISTINCT IDFOL_KEY) > 1
  )
    THROW 57505, N'Alias PS ambiguo o colisión directa/alias entre filas.', 1;

  DELETE FROM @selected;
  ;WITH ranked AS (
    SELECT REQUEST_ID, KEY_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY,
      ROW_NUMBER() OVER (PARTITION BY REQUEST_ID, KEY_KIND ORDER BY CASE WHEN MATCH_KIND = 'D' THEN 0 ELSE 1 END) AS rn
    FROM @matches
  )
  INSERT INTO @selected (REQUEST_ID, KEY_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY)
  SELECT REQUEST_ID, KEY_KIND, IDFOL_CURRENT, IDFOL_INITIAL, IDFOL_KEY, INITIAL_KEY
  FROM ranked WHERE rn = 1;

  IF EXISTS (
    SELECT 1
    FROM @INPUTS AS i
    INNER JOIN @selected AS currentMatch
      ON currentMatch.REQUEST_ID = i.REQUEST_ID AND currentMatch.KEY_KIND = 'I'
    INNER JOIN @selected AS proposedInitialMatch
      ON proposedInitialMatch.REQUEST_ID = i.REQUEST_ID AND proposedInitialMatch.KEY_KIND = 'N'
    WHERE currentMatch.IDFOL_KEY <> proposedInitialMatch.IDFOL_KEY
  )
    THROW 57505, N'IDFOL y el IDFOLINICIAL propuesto resuelven folios distintos.', 1;

  DECLARE @resolvedAfter TABLE (
    REQUEST_ID INT NOT NULL PRIMARY KEY,
    EXISTIA BIT NOT NULL,
    IDFOL_CURRENT NVARCHAR(255) NOT NULL,
    IDFOL_INITIAL NVARCHAR(255) NOT NULL,
    INITIAL_KEY NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @resolvedAfter (REQUEST_ID, EXISTIA, IDFOL_CURRENT, IDFOL_INITIAL, INITIAL_KEY)
  SELECT i.REQUEST_ID,
    CONVERT(BIT, CASE WHEN inputMatch.REQUEST_ID IS NOT NULL OR initialMatch.REQUEST_ID IS NOT NULL THEN 1 ELSE 0 END),
    COALESCE(inputMatch.IDFOL_CURRENT, initialMatch.IDFOL_CURRENT, LTRIM(RTRIM(i.IDFOL_INPUT))),
    COALESCE(inputMatch.IDFOL_INITIAL, initialMatch.IDFOL_INITIAL,
      LTRIM(RTRIM(COALESCE(i.IDFOLINICIAL_NUEVO, i.IDFOL_INPUT)))),
    COALESCE(inputMatch.INITIAL_KEY, initialMatch.INITIAL_KEY,
      UPPER(LTRIM(RTRIM(COALESCE(i.IDFOLINICIAL_NUEVO, i.IDFOL_INPUT)))) COLLATE Latin1_General_100_BIN2)
  FROM @INPUTS AS i
  LEFT JOIN @selected AS inputMatch ON inputMatch.REQUEST_ID = i.REQUEST_ID AND inputMatch.KEY_KIND = 'I'
  LEFT JOIN @selected AS initialMatch ON initialMatch.REQUEST_ID = i.REQUEST_ID AND initialMatch.KEY_KIND = 'N';

  IF EXISTS (
    SELECT 1
    FROM @resolved AS beforeLock
    INNER JOIN @resolvedAfter AS afterLock ON afterLock.REQUEST_ID = beforeLock.REQUEST_ID
    WHERE beforeLock.EXISTIA <> afterLock.EXISTIA
       OR beforeLock.INITIAL_KEY <> afterLock.INITIAL_KEY
  )
    THROW 57507, N'Cambió resolución de folio PS durante mutex; reintente la operación.', 1;

  IF EXISTS (
    SELECT 1
    FROM @INPUTS AS i
    LEFT JOIN @selected AS inputMatch
      ON inputMatch.REQUEST_ID = i.REQUEST_ID AND inputMatch.KEY_KIND = 'I'
    WHERE i.ALLOW_CREATE = 0 AND inputMatch.REQUEST_ID IS NULL
  )
    THROW 57506, N'El IDFOL solicitado no existe como folio actual.', 1;

  IF EXISTS (
    SELECT 1 FROM @resolvedAfter AS resolvedAfter
    INNER JOIN @INPUTS AS inputRow ON inputRow.REQUEST_ID = resolvedAfter.REQUEST_ID
    WHERE inputRow.ALLOW_CREATE = 0 AND resolvedAfter.EXISTIA = 0
  )
    THROW 57506, N'No existe folio PS para uno de los identificadores solicitados.', 1;

  SELECT REQUEST_ID, IDFOL_CURRENT, IDFOL_INITIAL, EXISTIA
  FROM @resolvedAfter
  ORDER BY REQUEST_ID;
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_ps_folio_mutex_acquire
  @IDFOL_INPUT NVARCHAR(255),
  @ALLOW_CREATE BIT,
  @IDFOL_CURRENT NVARCHAR(255) OUTPUT,
  @IDFOL_INITIAL NVARCHAR(255) OUTPUT,
  @EXISTE BIT OUTPUT,
  @IDFOLINICIAL_NUEVO NVARCHAR(255) = NULL
AS
BEGIN
  SET NOCOUNT ON;

  DECLARE @INPUTS dbo.PS_FOLIO_MUTEX_INPUT;
  DECLARE @RESULT TABLE (
    REQUEST_ID INT NOT NULL PRIMARY KEY,
    IDFOL_CURRENT NVARCHAR(255) NOT NULL,
    IDFOL_INITIAL NVARCHAR(255) NOT NULL,
    EXISTIA BIT NOT NULL
  );

  INSERT INTO @INPUTS (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
  VALUES (1, @IDFOL_INPUT, @ALLOW_CREATE, @IDFOLINICIAL_NUEVO);

  INSERT INTO @RESULT (REQUEST_ID, IDFOL_CURRENT, IDFOL_INITIAL, EXISTIA)
  EXEC dbo.sp_ps_folio_mutex_acquire_set @INPUTS = @INPUTS;

  SELECT
    @IDFOL_CURRENT = IDFOL_CURRENT,
    @IDFOL_INITIAL = IDFOL_INITIAL,
    @EXISTE = EXISTIA
  FROM @RESULT
  WHERE REQUEST_ID = 1;
END;
GO
