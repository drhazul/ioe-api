SET XACT_ABORT ON;
GO

IF OBJECT_ID('dbo.TRASPASO_STOCK_ALMACEN', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.TRASPASO_STOCK_ALMACEN
  (
    ID BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TRASPASO_STOCK_ALMACEN PRIMARY KEY,
    DOC NVARCHAR(30) NOT NULL,
    ART NVARCHAR(50) NOT NULL,
    SUC NVARCHAR(20) NOT NULL,
    ALMACEN NVARCHAR(20) NOT NULL,
    CTDA DECIMAL(18,4) NOT NULL,
    CTOT DECIMAL(18,4) NOT NULL,
    FCND DATETIME2(0) NOT NULL CONSTRAINT DF_TRASPASO_STOCK_ALMACEN_FCND DEFAULT (SYSDATETIME()),
    CONSTRAINT UQ_TRASPASO_STOCK_ALMACEN_DOC_ART_UBICACION
      UNIQUE (DOC, ART, SUC, ALMACEN)
  );
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_dat_mb52_resumen
  @sucs NVARCHAR(MAX) = NULL,
  @almacenes NVARCHAR(MAX) = NULL,
  @arts NVARCHAR(MAX) = NULL
AS
BEGIN
  SET NOCOUNT ON;

  SELECT
    M.SUC,
    M.ART,
    MAX(A.DES) AS DES,
    M.ALMACEN,
    SUM(ISNULL(M.CTDA, 0)) AS STOCK_TOTAL_CTDA,
    SUM(ISNULL(M.CTOT, 0)) AS COSTO_TOTAL_CTOT
  FROM (
    SELECT SUC, ART, ALMACEN, CTDA, CTOT FROM dbo.DAT_MB51
    UNION ALL
    SELECT SUC, ART, ALMACEN, CTDA, CTOT FROM dbo.TRASPASO_STOCK_ALMACEN
  ) M
  LEFT JOIN (
    SELECT SUC, ART, MAX(DES) AS DES
    FROM dbo.DAT_ART
    GROUP BY SUC, ART
  ) A ON A.SUC = M.SUC AND A.ART = M.ART
  WHERE (
      @sucs IS NULL OR EXISTS (
        SELECT 1 FROM string_split(@sucs, ',') s
        WHERE LTRIM(RTRIM(s.value)) = M.SUC
      )
    )
    AND (
      @almacenes IS NULL OR EXISTS (
        SELECT 1 FROM string_split(@almacenes, ',') s
        WHERE LTRIM(RTRIM(s.value)) = M.ALMACEN
      )
    )
    AND (
      @arts IS NULL OR EXISTS (
        SELECT 1 FROM string_split(@arts, ',') s
        WHERE LTRIM(RTRIM(s.value)) = M.ART
      )
    )
  GROUP BY M.SUC, M.ART, M.ALMACEN
  ORDER BY M.SUC ASC, M.ART ASC, M.ALMACEN ASC;
END;
GO

-- Regulariza el documento de verificación 00000002, que ya aparece COMPLETADO
-- aunque no tenía fecha de contabilización ni ajuste de existencias.
BEGIN TRY
  BEGIN TRANSACTION;

  DECLARE @doc NVARCHAR(30) = '00000002';
  DECLARE @estatus NVARCHAR(30), @sucSal NVARCHAR(20), @almSal NVARCHAR(20),
          @sucEnt NVARCHAR(20), @almEnt NVARCHAR(20);

  SELECT @estatus = UPPER(LTRIM(RTRIM(ESTATUS))),
         @sucSal = UPPER(LTRIM(RTRIM(SUC_SAL))),
         @almSal = UPPER(LTRIM(RTRIM(ALM_SAL))),
         @sucEnt = UPPER(LTRIM(RTRIM(SUC_ENT))),
         @almEnt = UPPER(LTRIM(RTRIM(ALM_ENT)))
  FROM dbo.TRASPASO_CTRL_DOCPRE WITH (UPDLOCK, HOLDLOCK)
  WHERE DOC = @doc;

  IF @estatus IS NULL THROW 51001, 'No existe el documento 00000002.', 1;
  IF @estatus <> 'COMPLETADO' THROW 51002, 'El documento 00000002 no está COMPLETADO; se omitió la regularización.', 1;
  IF @sucSal <> @sucEnt THROW 51003, 'El documento 00000002 tiene sucursales distintas y requiere revisión manual.', 1;

  IF NOT EXISTS (SELECT 1 FROM dbo.TRASPASO_STOCK_ALMACEN WHERE DOC = @doc)
  BEGIN
    IF EXISTS (
      SELECT 1 FROM dbo.DAT_MB51
      WHERE TXT LIKE '%TRASPASO APP DOC 00000002%'
    ) THROW 51004, 'El documento ya tiene movimientos en MB51; no se duplicará el ajuste.', 1;

    IF EXISTS (
      SELECT 1
      FROM dbo.TRASPASO_DET_ART d
      OUTER APPLY (
        SELECT SUM(m.CTDA) AS EXISTENCIA
        FROM dbo.DAT_MB51 m
        WHERE m.SUC = @sucSal AND m.ALMACEN = @almSal AND m.ART = d.ART
      ) stock
      WHERE d.DOC = @doc
      GROUP BY d.ART, stock.EXISTENCIA
      HAVING SUM(ISNULL(d.CTD, 0)) > ISNULL(stock.EXISTENCIA, 0)
    ) THROW 51005, 'Existencia insuficiente en origen; no se regularizó el documento.', 1;

    INSERT INTO dbo.TRASPASO_STOCK_ALMACEN (DOC, ART, SUC, ALMACEN, CTDA, CTOT, FCND)
    SELECT @doc, d.ART, loc.SUC, loc.ALMACEN,
           SUM(loc.SIGNO * ABS(ISNULL(d.CTD, 0))),
           SUM(loc.SIGNO * ABS(ISNULL(d.TOTAL, 0))), SYSDATETIME()
    FROM dbo.TRASPASO_DET_ART d
    CROSS JOIN (VALUES (@sucSal, @almSal, -1), (@sucEnt, @almEnt, 1)) loc(SUC, ALMACEN, SIGNO)
    WHERE d.DOC = @doc AND ISNULL(d.CTD, 0) > 0
    GROUP BY d.ART, loc.SUC, loc.ALMACEN;
  END;

  UPDATE dbo.TRASPASO_DET_ART
  SET FCN_CONT = COALESCE(FCN_CONT, SYSDATETIME()), ESTATUS = 'COMPLETADO'
  WHERE DOC = @doc;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
GO
