ALTER PROCEDURE dbo.sp_ordenes_trabajo_entregar_lote
  @IORDS NVARCHAR(MAX),
  @OBS NVARCHAR(255) = NULL,
  @FIRMA_CLIENTE NVARCHAR(MAX) = NULL,
  @USER NVARCHAR(255) = NULL,
  @IP NVARCHAR(100) = NULL,
  @IS_ADMIN BIT = 0,
  @ALLOWED_SUCS NVARCHAR(MAX) = NULL,
  @SUC NVARCHAR(10) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  DECLARE @processNow DATETIME = CONVERT(
    DATETIME,
    ((SYSUTCDATETIME() AT TIME ZONE 'UTC') AT TIME ZONE 'Central Standard Time (Mexico)')
  );

  DECLARE @firmaNorm NVARCHAR(MAX) = LTRIM(RTRIM(ISNULL(@FIRMA_CLIENTE, '')));
  IF ISNULL(@firmaNorm, '') = ''
    THROW 58218, 'Debe capturar firma digital para registrar la entrega', 1;

  DECLARE @ords TABLE (
    IORD NVARCHAR(255) NOT NULL PRIMARY KEY
  );

  INSERT INTO @ords (IORD)
  SELECT DISTINCT UPPER(LTRIM(RTRIM(ISNULL(value, ''))))
  FROM STRING_SPLIT(ISNULL(@IORDS, ''), ',')
  WHERE LTRIM(RTRIM(ISNULL(value, ''))) <> '';

  IF NOT EXISTS (SELECT 1 FROM @ords)
    THROW 58220, 'Debe enviar al menos una ORD en @IORDS', 1;

  DECLARE @allowed TABLE (SUC NVARCHAR(10) PRIMARY KEY);
  INSERT INTO @allowed (SUC)
  SELECT DISTINCT UPPER(LTRIM(RTRIM(value)))
  FROM STRING_SPLIT(ISNULL(@ALLOWED_SUCS, ''), ',')
  WHERE LTRIM(RTRIM(ISNULL(value, ''))) <> '';

  IF ISNULL(@IS_ADMIN, 0) <> 1 AND NOT EXISTS (SELECT 1 FROM @allowed)
    THROW 58224, 'El usuario no tiene sucursales autorizadas.', 1;

  DECLARE @target TABLE (
    IORD NVARCHAR(255) NOT NULL PRIMARY KEY,
    IDFOL NVARCHAR(255) NULL,
    SUC NVARCHAR(10) NULL,
    ESTSEGU FLOAT NULL
  );

  INSERT INTO @target (IORD, IDFOL, SUC, ESTSEGU)
  SELECT
    UPPER(LTRIM(RTRIM(ISNULL(o.IORD, '')))) AS IORD,
    o.IDFOL,
    o.SUC,
    TRY_CONVERT(FLOAT, o.ESTSEGU) AS ESTSEGU
  FROM dbo.PV_CTR_ORDS o
  LEFT JOIN dbo.DAT_LAB lab
    ON TRY_CONVERT(INT, lab.ID) = TRY_CONVERT(INT, o.LABOR)
  INNER JOIN @ords i
    ON UPPER(LTRIM(RTRIM(ISNULL(o.IORD, '')))) = i.IORD
  WHERE
    (
      @SUC IS NULL
      OR UPPER(LTRIM(RTRIM(ISNULL(o.SUC, '')))) = UPPER(@SUC)
      OR UPPER(LTRIM(RTRIM(ISNULL(lab.SUC, '')))) = UPPER(@SUC)
    )
    AND (
      @IS_ADMIN = 1
      OR UPPER(LTRIM(RTRIM(ISNULL(o.SUC, '')))) IN (SELECT SUC FROM @allowed)
      OR UPPER(LTRIM(RTRIM(ISNULL(lab.SUC, '')))) IN (SELECT SUC FROM @allowed)
    );

  IF EXISTS (
    SELECT 1
    FROM @ords i
    LEFT JOIN @target t ON t.IORD = i.IORD
    WHERE t.IORD IS NULL
  )
  BEGIN
    DECLARE @missingIords NVARCHAR(2000) = (
      SELECT STRING_AGG(i.IORD, ', ')
      FROM @ords i
      LEFT JOIN @target t ON t.IORD = i.IORD
      WHERE t.IORD IS NULL
    );
    DECLARE @missingMsg NVARCHAR(2048) = LEFT(
      CONCAT('ORD no encontrada o sin acceso por sucursal: ', ISNULL(@missingIords, '')),
      2048
    );
    THROW 58221, @missingMsg, 1;
  END;

  IF EXISTS (
    SELECT 1
    FROM @target t
    WHERE ISNULL(t.ESTSEGU, -1) <> 10
  )
  BEGIN
    DECLARE @invalidIords NVARCHAR(2000) = (
      SELECT STRING_AGG(t.IORD, ', ')
      FROM @target t
      WHERE ISNULL(t.ESTSEGU, -1) <> 10
    );
    DECLARE @invalidMsg NVARCHAR(2048) = LEFT(
      CONCAT('Solo se pueden entregar ORDs en estatus 10 (REGRESADO A TIENDA): ', ISNULL(@invalidIords, '')),
      2048
    );
    THROW 58222, @invalidMsg, 1;
  END;

  DECLARE @batchSuc NVARCHAR(10) = NULL;
  DECLARE @batchCount INT = 0;
  DECLARE @idEntrega BIGINT = NULL;
  DECLARE @folioEntrega NVARCHAR(255) = NULL;

  SELECT TOP 1
    @batchSuc = NULLIF(UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))), '')
  FROM @target
  ORDER BY IORD;

  SELECT @batchCount = COUNT(1)
  FROM @target;

  BEGIN TRY
    BEGIN TRANSACTION;

    DECLARE @created TABLE (ID_ENTREGA BIGINT);
    INSERT INTO dbo.PV_CTR_ORDS_ENTREGA (
      FOLIO_ENTREGA,
      SUC,
      OBS,
      FIRMA_CLIENTE,
      TOTAL_ORDS,
      USER_ALTA,
      FCN_ALTA,
      IP_ALTA
    )
    OUTPUT inserted.ID_ENTREGA INTO @created (ID_ENTREGA)
    VALUES (
      NULL,
      @batchSuc,
      NULLIF(LEFT(LTRIM(RTRIM(ISNULL(@OBS, ''))), 255), ''),
      @firmaNorm,
      @batchCount,
      @USER,
      @processNow,
      @IP
    );

    SELECT TOP 1 @idEntrega = ID_ENTREGA FROM @created;
    IF @idEntrega IS NULL
      THROW 58223, 'No se pudo crear folio de entrega', 1;

    SET @folioEntrega = CONCAT(
      'ENT-',
      COALESCE(NULLIF(@batchSuc, ''), 'GEN'),
      '-',
      CONVERT(VARCHAR(8), @processNow, 112),
      '-',
      RIGHT(REPLICATE('0', 6) + CAST(@idEntrega AS VARCHAR(20)), 6)
    );

    UPDATE dbo.PV_CTR_ORDS_ENTREGA
    SET FOLIO_ENTREGA = @folioEntrega
    WHERE ID_ENTREGA = @idEntrega;

    INSERT INTO dbo.PV_CTR_ORDS_ENTREGA_DET (
      IORD,
      ID_ENTREGA,
      USER_ALTA,
      IP_ALTA
    )
    SELECT
      t.IORD,
      @idEntrega,
      @USER,
      @IP
    FROM @target t;

    UPDATE o
    SET
      o.ESTSEGU = 11,
      o.ESTATUS = 2,
      o.FCNMOD = @processNow,
      o.FCNEN = @processNow,
      o.HR_ENT = @processNow,
      o.ID_ENTREGA = @idEntrega,
      o.FIRMA_CLIENTE = NULL,
      o.COMAD = CASE
        WHEN NULLIF(LEFT(LTRIM(RTRIM(ISNULL(@OBS, ''))), 255), '') IS NULL THEN o.COMAD
        ELSE LEFT(
          CONCAT(
            ISNULL(CAST(o.COMAD AS NVARCHAR(MAX)), ''),
            CASE
              WHEN LTRIM(RTRIM(ISNULL(CAST(o.COMAD AS NVARCHAR(MAX)), ''))) = ''
                THEN ''
              ELSE ' | '
            END,
            LEFT(LTRIM(RTRIM(ISNULL(@OBS, ''))), 255)
          ),
          2000
        )
      END
    FROM dbo.PV_CTR_ORDS o
    INNER JOIN @target t
      ON UPPER(LTRIM(RTRIM(ISNULL(o.IORD, '')))) = t.IORD;

    COMMIT TRANSACTION;
  END TRY
  BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
  END CATCH;

  SELECT
    o.IORD,
    o.IDFOL,
    o.ID_ENTREGA,
    ent.FOLIO_ENTREGA,
    ent.TOTAL_ORDS,
    o.SUC,
    o.ESTATUS,
    o.ESTSEGU,
    o.FCNMOD,
    @USER AS USER_ACTOR,
    @IP AS IP_ACTOR
  FROM dbo.PV_CTR_ORDS o
  INNER JOIN @target t
    ON UPPER(LTRIM(RTRIM(ISNULL(o.IORD, '')))) = t.IORD
  LEFT JOIN dbo.PV_CTR_ORDS_ENTREGA ent
    ON ent.ID_ENTREGA = o.ID_ENTREGA
  ORDER BY o.IORD;
END;
