/*
  2026-03-21
  Pago de servicios: la primera referencia ligada define ORIGEN_AUT.
  - Si aún no hay referencias (ORD) en el ticket, se permite cambiar CA <-> VF
    para adoptar el origen de la primera referencia.
  - Si ya existen referencias, se conserva el origen previamente fijado y se
    bloquea la mezcla CA/VF.
*/

IF OBJECT_ID(N'dbo.sp_ps_folio_mutex_acquire_set', N'P') IS NULL
   OR OBJECT_ID(N'dbo.sp_ps_folio_mutex_acquire', N'P') IS NULL
   OR OBJECT_ID(N'dbo.TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD', N'TR') IS NULL
   OR TYPE_ID(N'dbo.PS_FOLIO_MUTEX_INPUT') IS NULL
   OR COL_LENGTH(N'dbo.PV_CTR_FOL_ASVR', N'IDFOL_MUTEX_KEY') IS NULL
   OR COL_LENGTH(N'dbo.PV_CTR_FOL_ASVR', N'IDFOLINICIAL_MUTEX_KEY') IS NULL
   OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR') AND name = N'UX_PV_CTR_FOL_ASVR_IDFOL_MUTEX_KEY' AND is_unique = 1 AND is_disabled = 0)
   OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.PV_CTR_FOL_ASVR') AND name = N'UX_PV_CTR_FOL_ASVR_IDFOLINICIAL_MUTEX_KEY' AND is_unique = 1 AND is_disabled = 0)
   OR EXISTS (SELECT 1 FROM sys.triggers WHERE object_id = OBJECT_ID(N'dbo.TR_PV_CTR_FOL_ASVR_PS_MUTEX_GUARD') AND is_disabled = 1)
  THROW 57500, N'Instalar y verificar sql/2026-12-21_ps_folio_mutex_helpers.sql antes de aplicar este overlay.', 1;
GO
CREATE OR ALTER PROCEDURE dbo.sp_ps_ticket_set_reference_folio
  @IDFOL_ACTUAL NVARCHAR(255),
  @TICKET_LINE_ID NVARCHAR(255),
  @IDFOL_REF NVARCHAR(255),
  @USER NVARCHAR(255) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  DECLARE @startedTran BIT = 0;
  DECLARE @idfolNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@IDFOL_ACTUAL, '')));
  DECLARE @artNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@TICKET_LINE_ID, '')));
  DECLARE @idfolRefNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@IDFOL_REF, '')));
  DECLARE @preIdfolCurrent NVARCHAR(255);
  DECLARE @refIdfolCurrent NVARCHAR(255);
  DECLARE @sourceAut NVARCHAR(255);
  DECLARE @sourceOrigin VARCHAR(2);
  DECLARE @newOrigin VARCHAR(2);
  DECLARE @refExists BIT = 0;
  DECLARE @mutexInputs dbo.PS_FOLIO_MUTEX_INPUT;
  DECLARE @mutexResult TABLE (REQUEST_ID INT PRIMARY KEY, IDFOL_CURRENT NVARCHAR(255), IDFOL_INITIAL NVARCHAR(255), EXISTIA BIT);
  DECLARE @existingRefs TABLE (REQUEST_ID INT IDENTITY(3,1) PRIMARY KEY, IDFOL_INPUT NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL UNIQUE);
  DECLARE @postRefs TABLE (IDFOL_INPUT NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY);
  DECLARE @resolvedOrigins TABLE (REQUEST_ID INT PRIMARY KEY, IDFOL_CURRENT NVARCHAR(255) NOT NULL, ORIGEN VARCHAR(2) NOT NULL);
  DECLARE @mutexCurrent NVARCHAR(255);
  DECLARE @mutexInitial NVARCHAR(255);
  DECLARE @mutexExists BIT = 0;
  DECLARE @lineUpc CHAR(2);
  DECLARE @relacion NVARCHAR(40);
  DECLARE @clienActual BIGINT;
  DECLARE @adeudoRef DECIMAL(18,4) = 0;
  DECLARE @reqfRef INT = 0;
  DECLARE @newReqfClass INT = 0;
  DECLARE @hasReqfNeg INT = 0;
  DECLARE @hasReqfZero INT = 0;

  IF @idfolNorm = '' OR @artNorm = '' OR @idfolRefNorm = ''
    THROW 57030, 'IDFOL_ACTUAL, TICKET_LINE_ID e IDFOL_REF son requeridos', 1;

  IF OBJECT_ID('dbo.DAT_CTRL_CTAS', 'U') IS NULL
    THROW 57031, 'No existe DAT_CTRL_CTAS para validar referencia de folio', 1;
  BEGIN TRY
    IF @@TRANCOUNT = 0
    BEGIN
      SET @startedTran = 1;
      BEGIN TRANSACTION;
    END;

    SELECT TOP 1 @preIdfolCurrent = LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))
    FROM dbo.PV_CTR_FOL_ASVR WITH (NOLOCK)
    WHERE IDFOL_MUTEX_KEY = UPPER(@idfolNorm) COLLATE Latin1_General_100_BIN2;
    IF @preIdfolCurrent IS NULL
    BEGIN
      SELECT TOP 1 @preIdfolCurrent = LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))
      FROM dbo.PV_CTR_FOL_ASVR WITH (NOLOCK)
      WHERE IDFOLINICIAL_MUTEX_KEY = UPPER(@idfolNorm) COLLATE Latin1_General_100_BIN2;
    END;
    IF NULLIF(@preIdfolCurrent, '') IS NULL
      THROW 57506, N'No existe folio PS para el identificador solicitado.', 1;

    INSERT INTO @existingRefs (IDFOL_INPUT)
    SELECT DISTINCT UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD)))) COLLATE Latin1_General_100_BIN2
    FROM dbo.PV_TICKET_LOG WITH (NOLOCK)
    WHERE IDFOL = @preIdfolCurrent
      AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD))), '') IS NOT NULL;

    INSERT INTO @mutexInputs (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
    VALUES (1, @idfolNorm, 0, NULL), (2, @idfolRefNorm, 1, NULL);
    INSERT INTO @mutexInputs (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
    SELECT REQUEST_ID, IDFOL_INPUT, 1, NULL FROM @existingRefs;

    INSERT INTO @mutexResult (REQUEST_ID, IDFOL_CURRENT, IDFOL_INITIAL, EXISTIA)
    EXEC dbo.sp_ps_folio_mutex_acquire_set @INPUTS = @mutexInputs;

    SELECT
      @idfolNorm = IDFOL_CURRENT,
      @mutexInitial = IDFOL_INITIAL,
      @mutexExists = EXISTIA
    FROM @mutexResult
    WHERE REQUEST_ID = 1;

    IF @mutexExists <> 1
      THROW 57506, N'No existe folio PS para el identificador solicitado.', 1;
    SELECT @refIdfolCurrent = IDFOL_CURRENT, @refExists = EXISTIA
    FROM @mutexResult WHERE REQUEST_ID = 2;
    IF @refExists <> 1
      THROW 57035, 'No se encontro adeudo para la referencia enviada', 1;
    INSERT INTO @postRefs (IDFOL_INPUT)
    SELECT DISTINCT UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD)))) COLLATE Latin1_General_100_BIN2
    FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)
    WHERE IDFOL = @idfolNorm
      AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD))), '') IS NOT NULL;
    IF EXISTS (SELECT IDFOL_INPUT FROM @existingRefs EXCEPT SELECT IDFOL_INPUT FROM @postRefs)
       OR EXISTS (SELECT IDFOL_INPUT FROM @postRefs EXCEPT SELECT IDFOL_INPUT FROM @existingRefs)
      THROW 57507, N'Cambiaron referencias del ticket durante mutex; reintente la operación.', 1;

    INSERT INTO @resolvedOrigins (REQUEST_ID, IDFOL_CURRENT, ORIGEN)
    SELECT result.REQUEST_ID, result.IDFOL_CURRENT,
      CASE
        WHEN UPPER(LTRIM(RTRIM(ISNULL(header.ORIGEN_AUT, '')))) IN ('CA', 'VF')
          THEN UPPER(LTRIM(RTRIM(ISNULL(header.ORIGEN_AUT, ''))))
        WHEN UPPER(LTRIM(RTRIM(ISNULL(header.AUT, '')))) IN ('DVF', 'VF')
          THEN 'VF'
        ELSE 'CA'
      END
    FROM @mutexResult AS result
    INNER JOIN dbo.PV_CTR_FOL_ASVR AS header WITH (UPDLOCK, HOLDLOCK)
      ON header.IDFOL = result.IDFOL_CURRENT
    WHERE result.EXISTIA = 1;

    SELECT @sourceAut = header.AUT,
      @sourceOrigin = CASE
        WHEN UPPER(LTRIM(RTRIM(ISNULL(header.ORIGEN_AUT, '')))) IN ('CA', 'VF')
          THEN UPPER(LTRIM(RTRIM(ISNULL(header.ORIGEN_AUT, ''))))
        WHEN UPPER(LTRIM(RTRIM(ISNULL(header.AUT, '')))) IN ('DVF', 'VF')
          THEN 'VF'
        ELSE 'CA'
      END
    FROM dbo.PV_CTR_FOL_ASVR AS header WITH (UPDLOCK, HOLDLOCK)
    WHERE header.IDFOL = @idfolNorm;

    SELECT @newOrigin = ORIGEN FROM @resolvedOrigins WHERE REQUEST_ID = 2;
    IF @newOrigin IS NULL OR @sourceOrigin IS NULL
      THROW 57041, 'No se pudo resolver el origen del folio de referencia', 1;
    IF EXISTS (SELECT 1 FROM @existingRefs) AND @sourceOrigin <> @newOrigin
      THROW 57042, 'No se permite mezclar referencias de distinto origen en el ticket', 1;
    IF EXISTS (
      SELECT 1 FROM @existingRefs AS priorRef
      INNER JOIN @resolvedOrigins AS priorOrigin ON priorOrigin.REQUEST_ID = priorRef.REQUEST_ID
      WHERE priorOrigin.ORIGEN <> @newOrigin
    )
      THROW 57042, 'No se permite mezclar referencias de distinto origen en el ticket', 1;
    IF @newOrigin <> 'CA'
       AND EXISTS (
         SELECT 1 FROM @existingRefs AS priorRef
         LEFT JOIN @mutexResult AS priorResult ON priorResult.REQUEST_ID = priorRef.REQUEST_ID
         WHERE ISNULL(priorResult.EXISTIA, 0) = 0
       )
      THROW 57042, 'No se permite mezclar referencias de distinto origen en el ticket', 1;

    IF NOT EXISTS (SELECT 1 FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK) WHERE IDFOL = @idfolNorm)
      THROW 57032, 'El ticket no contiene renglones para asignar referencia', 1;

    SELECT TOP 1 @lineUpc = UPPER(LTRIM(RTRIM(ISNULL(UPC, ''))))
    FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)
    WHERE IDFOL = @idfolNorm
      AND ART = @artNorm;

    IF @lineUpc IS NULL OR @lineUpc = ''
      THROW 57033, 'La linea de ticket seleccionada no existe', 1;

    SELECT TOP 1
      @clienActual = TRY_CONVERT(BIGINT, CLIEN)
    FROM dbo.PV_CTR_FOL_ASVR
    WHERE UPPER(LTRIM(RTRIM(ISNULL(IDFOL, '')))) = UPPER(@idfolNorm);

    IF @clienActual IS NULL OR @clienActual <= 1
      THROW 57034, 'Seleccione un cliente válido antes de asignar referencia', 1;

    ;WITH adeudoSel AS (
      SELECT
        LTRIM(RTRIM(ISNULL(CAST(c.IDFOL AS NVARCHAR(255)), ''))) AS IDFOL,
        LTRIM(RTRIM(ISNULL(CAST(c.NDOC AS NVARCHAR(255)), ''))) AS NDOC,
        ISNULL(rel.RELACION, '') AS RELACION,
        ROUND(SUM(ISNULL(TRY_CONVERT(DECIMAL(18,4), c.IMPT), 0)), 4) AS ADEUDO
      FROM dbo.DAT_CTRL_CTAS c
      OUTER APPLY (
        SELECT TOP 1
          UPPER(LTRIM(RTRIM(ISNULL(x.RELACION, '')))) AS RELACION
        FROM dbo.DAT_CAT_CTAS x
        WHERE UPPER(LTRIM(RTRIM(ISNULL(x.CTA, '')))) = UPPER(LTRIM(RTRIM(ISNULL(CAST(c.CTA AS NVARCHAR(50)), ''))))
          AND (
            UPPER(LTRIM(RTRIM(ISNULL(x.SUC, '')))) = UPPER(LTRIM(RTRIM(ISNULL(CAST(c.SUC AS NVARCHAR(10)), ''))))
            OR LTRIM(RTRIM(ISNULL(x.SUC, ''))) = ''
          )
        ORDER BY CASE
          WHEN UPPER(LTRIM(RTRIM(ISNULL(x.SUC, '')))) = UPPER(LTRIM(RTRIM(ISNULL(CAST(c.SUC AS NVARCHAR(10)), ''))))
            THEN 0 ELSE 1
        END
      ) rel
      WHERE TRY_CONVERT(BIGINT, c.CLIENT) = @clienActual
      GROUP BY
        c.IDFOL,
        c.NDOC,
        rel.RELACION
    ),
    adeudoRefSel AS (
      SELECT
        UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))) AS RELACION,
        ROUND(SUM(ISNULL(ADEUDO, 0)), 4) AS ADEUDO,
        MAX(CASE WHEN UPPER(LTRIM(RTRIM(ISNULL(IDFOL, '')))) = UPPER(@idfolRefNorm) THEN 1 ELSE 0 END) AS MATCH_IDFOL
      FROM adeudoSel
      WHERE
        UPPER(LTRIM(RTRIM(ISNULL(IDFOL, '')))) = UPPER(@idfolRefNorm)
        OR UPPER(LTRIM(RTRIM(ISNULL(NDOC, '')))) = UPPER(@idfolRefNorm)
      GROUP BY
        UPPER(LTRIM(RTRIM(ISNULL(RELACION, ''))))
    )
    SELECT TOP 1
      @relacion = UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))),
      @adeudoRef = ADEUDO
    FROM adeudoRefSel
    ORDER BY
      CASE WHEN UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))) = @lineUpc THEN 0 ELSE 1 END,
      MATCH_IDFOL DESC,
      ADEUDO ASC;

    IF @relacion IS NULL OR @relacion = ''
      THROW 57035, 'No se encontro adeudo para la referencia enviada', 1;

    IF ISNULL(@adeudoRef, 0) >= 0
      THROW 57040, 'La referencia seleccionada no tiene adeudo pendiente', 1;

    IF @lineUpc <> @relacion
      THROW 57036, 'La referencia no corresponde al tipo de servicio del ticket', 1;

    IF EXISTS (
      SELECT 1
      FROM dbo.PV_TICKET_LOG
      WHERE IDFOL = @idfolNorm
        AND ART <> @artNorm
        AND UPPER(LTRIM(RTRIM(ISNULL(ORD, '')))) = UPPER(@idfolRefNorm)
    )
      THROW 57037, 'La referencia ya fue asignada a otra linea del ticket', 1;

    SELECT TOP 1 @reqfRef = TRY_CONVERT(INT, REQF)
    FROM dbo.PV_CTR_FOL_ASVR
    WHERE UPPER(LTRIM(RTRIM(ISNULL(IDFOL, '')))) = UPPER(@idfolRefNorm);

    IF @reqfRef IS NULL
      SET @reqfRef = 0;

    SET @newReqfClass = CASE WHEN @reqfRef = -1 THEN -1 ELSE 0 END;

    SELECT
      @hasReqfNeg = MAX(CASE WHEN ISNULL(r.REF_REQF, 0) = -1 THEN 1 ELSE 0 END),
      @hasReqfZero = MAX(CASE WHEN ISNULL(r.REF_REQF, 0) <> -1 THEN 1 ELSE 0 END)
    FROM dbo.PV_TICKET_LOG t
    OUTER APPLY (
      SELECT TOP 1 TRY_CONVERT(INT, x.REQF) AS REF_REQF
      FROM dbo.PV_CTR_FOL_ASVR x
      WHERE UPPER(LTRIM(RTRIM(ISNULL(x.IDFOL, '')))) = UPPER(LTRIM(RTRIM(ISNULL(t.ORD, ''))))
    ) r
    WHERE t.IDFOL = @idfolNorm
      AND LTRIM(RTRIM(ISNULL(t.ORD, ''))) <> ''
      AND t.ART <> @artNorm;

    IF @newReqfClass = -1 AND ISNULL(@hasReqfZero, 0) = 1
      THROW 57038, 'No se permite mezclar referencias con y sin factura en el ticket', 1;

    IF @newReqfClass = 0 AND ISNULL(@hasReqfNeg, 0) = 1
      THROW 57039, 'No se permite mezclar referencias con y sin factura en el ticket', 1;

    UPDATE dbo.PV_TICKET_LOG
    SET ORD = @idfolRefNorm
    WHERE IDFOL = @idfolNorm
      AND ART = @artNorm;

    UPDATE dbo.PV_CTR_FOL_ASVR
    SET ORIGEN_AUT = @newOrigin
    WHERE IDFOL = @idfolNorm;

    IF @startedTran = 1 AND @@TRANCOUNT > 0
      COMMIT TRANSACTION;

    SELECT
      @idfolNorm AS IDFOL,
      @artNorm AS ART,
      @lineUpc AS UPC,
      @idfolRefNorm AS ORD,
      @reqfRef AS REQF_REF;
  END TRY
  BEGIN CATCH
    IF @startedTran = 1 AND @@TRANCOUNT > 0
      ROLLBACK TRANSACTION;
    THROW;
  END CATCH
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_ps_ticket_set_reference_gasto
  @IDFOL_ACTUAL NVARCHAR(255),
  @TICKET_LINE_ID NVARCHAR(255),
  @REFGASTO NVARCHAR(120),
  @USER NVARCHAR(255) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  DECLARE @startedTran BIT = 0;
  DECLARE @idfolNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@IDFOL_ACTUAL, '')));
  DECLARE @mutexCurrent NVARCHAR(255);
  DECLARE @mutexInitial NVARCHAR(255);
  DECLARE @mutexExists BIT = 0;
  DECLARE @preIdfolCurrent NVARCHAR(255);
  DECLARE @sourceOrigin VARCHAR(2);
  DECLARE @artNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@TICKET_LINE_ID, '')));
  DECLARE @refNorm NVARCHAR(120) = LTRIM(RTRIM(ISNULL(@REFGASTO, '')));
  DECLARE @lineUpc CHAR(2);
  DECLARE @resolvedRef NVARCHAR(120);
  DECLARE @mutexInputs dbo.PS_FOLIO_MUTEX_INPUT;
  DECLARE @mutexResult TABLE (REQUEST_ID INT PRIMARY KEY, IDFOL_CURRENT NVARCHAR(255), IDFOL_INITIAL NVARCHAR(255), EXISTIA BIT);
  DECLARE @existingRefs TABLE (REQUEST_ID INT IDENTITY(2,1) PRIMARY KEY, IDFOL_INPUT NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL UNIQUE);
  DECLARE @postRefs TABLE (IDFOL_INPUT NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY);
  DECLARE @resolvedOrigins TABLE (REQUEST_ID INT PRIMARY KEY, ORIGEN VARCHAR(2) NOT NULL);

  IF @idfolNorm = '' OR @artNorm = '' OR @refNorm = ''
    THROW 57040, 'IDFOL_ACTUAL, TICKET_LINE_ID y REFGASTO son requeridos', 1;

  BEGIN TRY
    IF @@TRANCOUNT = 0
    BEGIN
      SET @startedTran = 1;
      BEGIN TRANSACTION;
    END;

    SELECT TOP 1 @preIdfolCurrent = LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))
    FROM dbo.PV_CTR_FOL_ASVR WITH (NOLOCK)
    WHERE IDFOL_MUTEX_KEY = UPPER(@idfolNorm) COLLATE Latin1_General_100_BIN2;
    IF @preIdfolCurrent IS NULL
    BEGIN
      SELECT TOP 1 @preIdfolCurrent = LTRIM(RTRIM(CONVERT(NVARCHAR(255), IDFOL)))
      FROM dbo.PV_CTR_FOL_ASVR WITH (NOLOCK)
      WHERE IDFOLINICIAL_MUTEX_KEY = UPPER(@idfolNorm) COLLATE Latin1_General_100_BIN2;
    END;
    IF NULLIF(@preIdfolCurrent, '') IS NULL
      THROW 57506, N'No existe folio PS para el identificador solicitado.', 1;

    INSERT INTO @existingRefs (IDFOL_INPUT)
    SELECT DISTINCT UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD)))) COLLATE Latin1_General_100_BIN2
    FROM dbo.PV_TICKET_LOG WITH (NOLOCK)
    WHERE IDFOL = @preIdfolCurrent
      AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD))), '') IS NOT NULL;

    INSERT INTO @mutexInputs (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
    VALUES (1, @idfolNorm, 0, NULL);
    INSERT INTO @mutexInputs (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
    SELECT REQUEST_ID, IDFOL_INPUT, 1, NULL FROM @existingRefs;
    INSERT INTO @mutexResult (REQUEST_ID, IDFOL_CURRENT, IDFOL_INITIAL, EXISTIA)
    EXEC dbo.sp_ps_folio_mutex_acquire_set @INPUTS = @mutexInputs;
    SELECT @mutexCurrent = IDFOL_CURRENT, @mutexInitial = IDFOL_INITIAL, @mutexExists = EXISTIA
    FROM @mutexResult WHERE REQUEST_ID = 1;
    IF @mutexExists <> 1
      THROW 57506, N'No existe folio PS para el identificador solicitado.', 1;
    SET @idfolNorm = @mutexCurrent;

    INSERT INTO @postRefs (IDFOL_INPUT)
    SELECT DISTINCT UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD)))) COLLATE Latin1_General_100_BIN2
    FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)
    WHERE IDFOL = @idfolNorm
      AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD))), '') IS NOT NULL;
    IF EXISTS (SELECT IDFOL_INPUT FROM @existingRefs EXCEPT SELECT IDFOL_INPUT FROM @postRefs)
       OR EXISTS (SELECT IDFOL_INPUT FROM @postRefs EXCEPT SELECT IDFOL_INPUT FROM @existingRefs)
      THROW 57507, N'Cambiaron referencias del ticket durante mutex; reintente la operación.', 1;

    INSERT INTO @resolvedOrigins (REQUEST_ID, ORIGEN)
    SELECT result.REQUEST_ID,
      CASE
        WHEN UPPER(LTRIM(RTRIM(ISNULL(header.ORIGEN_AUT, '')))) IN ('CA', 'VF')
          THEN UPPER(LTRIM(RTRIM(ISNULL(header.ORIGEN_AUT, ''))))
        WHEN UPPER(LTRIM(RTRIM(ISNULL(header.AUT, '')))) IN ('DVF', 'VF')
          THEN 'VF'
        ELSE 'CA'
      END
    FROM @mutexResult AS result
    INNER JOIN dbo.PV_CTR_FOL_ASVR AS header WITH (UPDLOCK, HOLDLOCK)
      ON header.IDFOL = result.IDFOL_CURRENT
    WHERE result.EXISTIA = 1;

    SELECT @sourceOrigin = CASE
      WHEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, '')))) IN ('CA', 'VF') THEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, ''))))
      WHEN UPPER(LTRIM(RTRIM(ISNULL(AUT, '')))) IN ('DVF', 'VF') THEN 'VF'
      ELSE 'CA'
    END
    FROM dbo.PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)
    WHERE IDFOL = @idfolNorm;
    IF @sourceOrigin IS NULL
      THROW 57506, N'No existe folio PS para el identificador solicitado.', 1;
    IF EXISTS (SELECT 1 FROM @existingRefs) AND @sourceOrigin <> 'CA'
      THROW 57044, 'No se permite mezclar referencias de distinto origen en el ticket', 1;
    IF EXISTS (SELECT 1 FROM @resolvedOrigins WHERE REQUEST_ID > 1 AND ORIGEN <> 'CA')
      THROW 57044, 'No se permite mezclar referencias de distinto origen en el ticket', 1;

    SELECT TOP 1 @lineUpc = UPPER(LTRIM(RTRIM(ISNULL(UPC, ''))))
    FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)
    WHERE IDFOL = @idfolNorm
      AND ART = @artNorm;

    IF @lineUpc IS NULL OR @lineUpc = ''
      THROW 57041, 'La linea de ticket seleccionada no existe', 1;

    IF @lineUpc IN ('AP', 'AD', 'CR')
      THROW 57042, 'El tipo de servicio no admite referencia de gasto', 1;

    IF TRY_CONVERT(INT, @refNorm) IS NOT NULL
    BEGIN
      SELECT TOP 1 @resolvedRef = LTRIM(RTRIM(ISNULL(REFGASTO, '')))
      FROM dbo.DAT_REF_GTO
      WHERE IDR = TRY_CONVERT(INT, @refNorm);
    END

    IF @resolvedRef IS NULL OR @resolvedRef = ''
    BEGIN
      SELECT TOP 1 @resolvedRef = LTRIM(RTRIM(ISNULL(REFGASTO, '')))
      FROM dbo.DAT_REF_GTO
      WHERE UPPER(LTRIM(RTRIM(ISNULL(REFGASTO, '')))) = UPPER(@refNorm);
    END

    IF @resolvedRef IS NULL OR @resolvedRef = ''
      THROW 57043, 'La referencia de gasto no existe', 1;

    UPDATE dbo.PV_TICKET_LOG
    SET ORD = @resolvedRef
    WHERE IDFOL = @idfolNorm
      AND ART = @artNorm;

    UPDATE dbo.PV_CTR_FOL_ASVR
    SET ORIGEN_AUT = 'CA'
    WHERE IDFOL = @idfolNorm;

    IF @startedTran = 1 AND @@TRANCOUNT > 0
      COMMIT TRANSACTION;

    SELECT
      @idfolNorm AS IDFOL,
      @artNorm AS ART,
      @lineUpc AS UPC,
      @resolvedRef AS ORD;
  END TRY
  BEGIN CATCH
    IF @startedTran = 1 AND @@TRANCOUNT > 0
      ROLLBACK TRANSACTION;
    THROW;
  END CATCH
END;
GO