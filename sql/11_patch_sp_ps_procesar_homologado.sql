SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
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

CREATE OR ALTER PROCEDURE dbo.sp_ps_procesar
  @IDFOL NVARCHAR(255),
  @USER NVARCHAR(255) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  DECLARE @startedTran BIT = 0;
  DECLARE @idfolNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@IDFOL, '')));
  DECLARE @mutexCurrent NVARCHAR(255);
  DECLARE @mutexInitial NVARCHAR(255);
  DECLARE @mutexExists BIT = 0;
  DECLARE @fechaProceso DATETIME = CONVERT(DATETIME, ((SYSUTCDATETIME() AT TIME ZONE 'UTC') AT TIME ZONE 'Central Standard Time (Mexico)'));
  DECLARE @serviceType CHAR(2);
  DECLARE @total DECIMAL(18, 4);
  DECLARE @isCashOut BIT = 0;
  DECLARE @hasNonCashForm BIT = 0;

  IF @idfolNorm = ''
    THROW 57070, 'IDFOL es requerido', 1;

  BEGIN TRY
    IF @@TRANCOUNT = 0
    BEGIN
      SET @startedTran = 1;
      BEGIN TRANSACTION;
    END;
    EXEC dbo.sp_ps_folio_mutex_acquire
      @IDFOL_INPUT = @idfolNorm,
      @ALLOW_CREATE = 0,
      @IDFOL_CURRENT = @mutexCurrent OUTPUT,
      @IDFOL_INITIAL = @mutexInitial OUTPUT,
      @EXISTE = @mutexExists OUTPUT;
    IF @mutexExists <> 1
      THROW 57506, N'No existe folio PS para el identificador solicitado.', 1;
    SET @idfolNorm = @mutexCurrent;

    IF NOT EXISTS (SELECT 1 FROM dbo.PV_TICKET_LOG WHERE IDFOL = @idfolNorm)
      THROW 57071, 'El ticket no contiene renglones', 1;

    IF EXISTS (
      SELECT 1
      FROM dbo.PV_TICKET_LOG
      WHERE IDFOL = @idfolNorm
        AND LTRIM(RTRIM(ISNULL(ORD, ''))) = ''
    )
      THROW 57072, 'Todas las lineas deben tener referencia asignada (ORD)', 1;

    IF EXISTS (
      SELECT 1
      FROM dbo.PV_TICKET_LOG
      WHERE IDFOL = @idfolNorm
        AND TRY_CONVERT(DECIMAL(18,4), PVTA) IS NULL
    )
      THROW 57073, 'Todas las lineas deben tener PVTA capturado', 1;

    SELECT TOP 1 @serviceType = UPPER(LTRIM(RTRIM(ISNULL(UPC, ''))))
    FROM dbo.PV_TICKET_LOG
    WHERE IDFOL = @idfolNorm;

    SELECT @total = ROUND(SUM(
      ISNULL(TRY_CONVERT(DECIMAL(18,4), PVTA), 0)
      * ISNULL(TRY_CONVERT(DECIMAL(18,4), CTD), 0)
    ), 4)
    FROM dbo.PV_TICKET_LOG
    WHERE IDFOL = @idfolNorm;

    IF @total IS NULL OR @total <= 0
      THROW 57074, 'El total del ticket no es valido para procesar', 1;

    IF @serviceType IN ('DG', 'DC')
      SET @isCashOut = 1;

    UPDATE dbo.PV_CTR_FOL_ASVR
    SET
      IMPT = CASE WHEN @isCashOut = 1 THEN (@total * -1) ELSE @total END,
      FCNM = @fechaProceso
    WHERE IDFOL = @idfolNorm;

    IF @startedTran = 1 AND @@TRANCOUNT > 0
      COMMIT TRANSACTION;

    SELECT
      @idfolNorm AS IDFOL,
      @serviceType AS SERVICE_TYPE,
      @total AS TOTAL,
      CASE WHEN @isCashOut = 1 THEN (@total * -1) ELSE @total END AS IMPT,
      CAST(NULL AS NVARCHAR(40)) AS FPGO,
      CAST(1 AS BIT) AS GO_TO_PAGO;
  END TRY
  BEGIN CATCH
    IF @startedTran = 1 AND @@TRANCOUNT > 0
      ROLLBACK TRANSACTION;
    THROW;
  END CATCH
END;
GO