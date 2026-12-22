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

ALTER PROCEDURE dbo.sp_pvctrfolasvr_create
  @SUC NVARCHAR(255),
  @OPV NVARCHAR(255),
  @TER NVARCHAR(255) = NULL,
  @CLIEN INT = 1,
  @ESTA NVARCHAR(255) = N'PENDIENTE',
  @AUT NVARCHAR(255) = N'CP',
  @REQF INT = 0,
  @IDFOL_OUT NVARCHAR(255) OUTPUT,
  @TRA_OUT INT OUTPUT
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  DECLARE @sucTrim NVARCHAR(255) = LTRIM(RTRIM(@SUC));
  DECLARE @opvTrim NVARCHAR(255) = LTRIM(RTRIM(@OPV));
  DECLARE @autNorm NVARCHAR(255) = UPPER(LTRIM(RTRIM(ISNULL(@AUT, 'CP'))));
  DECLARE @estaNorm NVARCHAR(255) = UPPER(LTRIM(RTRIM(ISNULL(@ESTA, 'PENDIENTE'))));
  DECLARE @origenAut VARCHAR(2);
  DECLARE @folioTipo VARCHAR(2);
  DECLARE @folioVisible NVARCHAR(255);
  DECLARE @folioConsec INT;
  DECLARE @mutexCurrent NVARCHAR(255);
  DECLARE @mutexInitial NVARCHAR(255);
  DECLARE @mutexExists BIT = 0;
  DECLARE @processNow DATETIME = CAST(
    SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)'
    AS DATETIME
  );
  DECLARE @today DATE = CONVERT(DATE, @processNow);

  IF (@sucTrim IS NULL OR @sucTrim = N'')
  BEGIN
    RAISERROR('SUC requerida', 16, 1);
    RETURN;
  END

  IF (@opvTrim IS NULL OR @opvTrim = N'')
  BEGIN
    RAISERROR('OPV requerida', 16, 1);
    RETURN;
  END

  IF @estaNorm IN ('EDITANDO','DEV PEND','PAGADO2','') SET @estaNorm = 'PENDIENTE';
  IF @estaNorm LIKE 'PAGADO%' SET @estaNorm = 'PAGADO';
  IF @estaNorm LIKE 'TRANSMIT%' SET @estaNorm = 'TRANSMITIR';
  IF @estaNorm NOT IN ('PENDIENTE','PAGADO','TRANSMITIR') SET @estaNorm = 'PENDIENTE';

  SET @folioTipo = CASE
    WHEN @autNorm IN ('CP', 'CA', 'VF') THEN @autNorm
    ELSE 'CP'
  END;

  SET @origenAut = CASE
    WHEN @autNorm IN ('DCA','CA','DC','DG') THEN 'CA'
    WHEN @autNorm IN ('DVF','VF') THEN 'VF'
    WHEN @autNorm = 'CP' THEN 'CA'
    ELSE 'CA'
  END;

  BEGIN TRY
    BEGIN TRAN;

    EXEC dbo.sp_pv_next_visible_folio
      @SUC = @sucTrim,
      @TIPO_FOLIO = @folioTipo,
      @FECHA = @today,
      @IDFOL_OUT = @folioVisible OUTPUT,
      @CONSEC_OUT = @folioConsec OUTPUT;

    IF ISNULL(LTRIM(RTRIM(@folioVisible)), '') = ''
      THROW 57110, 'No se pudo generar folio visible para PV_CTR_FOL_ASVR', 1;

    EXEC dbo.sp_ps_folio_mutex_acquire
      @IDFOL_INPUT = @folioVisible,
      @ALLOW_CREATE = 1,
      @IDFOL_CURRENT = @mutexCurrent OUTPUT,
      @IDFOL_INITIAL = @mutexInitial OUTPUT,
      @EXISTE = @mutexExists OUTPUT,
      @IDFOLINICIAL_NUEVO = @folioVisible;
    IF @mutexExists = 1
      THROW 57508, N'El folio candidato ya existe o es alias.', 1;
    SET @folioVisible = @mutexCurrent;

    SET @IDFOL_OUT = @folioVisible;
    SET @TRA_OUT = ISNULL(@folioConsec, 0);

    INSERT INTO dbo.PV_CTR_FOL_ASVR (
      IDFOL, CLIEN, DOC, FCN, SUC, TER, TRA, OPV, ESTA,
      IMPT, FPGO, IMPP, AUT, REQF, FCNM, OPVM, MOD, IDFOLORIG,
      IDFOLINICIAL, ORIGEN_AUT
    )
    VALUES (
      @IDFOL_OUT, @CLIEN, NULL, @processNow, @sucTrim, @TER,
      CAST(@TRA_OUT AS NVARCHAR(255)), @opvTrim, @estaNorm,
      NULL, NULL, NULL, @autNorm, @REQF, @processNow, @opvTrim,
      NULL, NULL, @IDFOL_OUT, @origenAut
    );

    COMMIT;

    SELECT @IDFOL_OUT AS IDFOL, @TRA_OUT AS TRA, @origenAut AS ORIGEN_AUT;
  END TRY
  BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    DECLARE @msg NVARCHAR(4000) = ERROR_MESSAGE();
    RAISERROR(@msg, 16, 1);
  END CATCH
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_ps_folio_create
  @SUC VARCHAR(4),
  @TER NVARCHAR(50) = NULL,
  @OPV NVARCHAR(255),
  @USER NVARCHAR(255) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  DECLARE @startedTran BIT = 0;
  DECLARE @sucNorm VARCHAR(4) = UPPER(LTRIM(RTRIM(ISNULL(@SUC, ''))));
  DECLARE @terNorm NVARCHAR(50) = NULLIF(LTRIM(RTRIM(ISNULL(@TER, ''))), '');
  DECLARE @opvNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@OPV, '')));
  DECLARE @idfol NVARCHAR(255);
  DECLARE @mutexCurrent NVARCHAR(255);
  DECLARE @mutexInitial NVARCHAR(255);
  DECLARE @mutexExists BIT = 0;
  DECLARE @nextTra INT;
  DECLARE @instanteUtc DATETIME2(7) = SYSUTCDATETIME();
  DECLARE @fechaProceso DATETIME = CONVERT(DATETIME, ((@instanteUtc AT TIME ZONE 'UTC') AT TIME ZONE 'Central Standard Time (Mexico)'));
  DECLARE @fechaProcesoDate DATE = CONVERT(DATE, @fechaProceso);

  IF @sucNorm = ''
    THROW 57001, 'SUC es requerido', 1;

  IF @opvNorm = ''
    THROW 57002, 'OPV es requerido', 1;

  BEGIN TRY
    IF @@TRANCOUNT = 0
    BEGIN
      SET @startedTran = 1;
      BEGIN TRANSACTION;
    END;

    EXEC dbo.sp_pv_next_visible_folio
      @SUC = @sucNorm,
      @TIPO_FOLIO = 'CP',
      @FECHA = @fechaProcesoDate,
      @IDFOL_OUT = @idfol OUTPUT,
      @CONSEC_OUT = @nextTra OUTPUT;

    IF ISNULL(LTRIM(RTRIM(@idfol)), '') = ''
      THROW 57003, 'No se pudo generar folio CP para Pago de Servicios', 1;

    EXEC dbo.sp_ps_folio_mutex_acquire
      @IDFOL_INPUT = @idfol,
      @ALLOW_CREATE = 1,
      @IDFOL_CURRENT = @mutexCurrent OUTPUT,
      @IDFOL_INITIAL = @mutexInitial OUTPUT,
      @EXISTE = @mutexExists OUTPUT,
      @IDFOLINICIAL_NUEVO = @idfol;
    IF @mutexExists = 1
      THROW 57508, N'El folio PS candidato ya existe o ya es alias.', 1;
    SET @idfol = @mutexCurrent;

    INSERT INTO dbo.PV_CTR_FOL_ASVR (
      IDFOL,
      CLIEN,
      FCN,
      SUC,
      TER,
      TRA,
      OPV,
      ESTA,
      IMPT,
      FPGO,
      IMPP,
      AUT,
      REQF,
      FCNM,
      OPVM,
      IDFOLINICIAL,
      ORIGEN_AUT
    )
    VALUES (
      @idfol,
      1,
      @fechaProceso,
      @sucNorm,
      @terNorm,
      CAST(@nextTra AS NVARCHAR(20)),
      @opvNorm,
      'PENDIENTE',
      0,
      NULL,
      0,
      'PS',
      0,
      @fechaProceso,
      @opvNorm,
      @idfol,
      'CA'
    );

    IF @startedTran = 1 AND @@TRANCOUNT > 0
      COMMIT TRANSACTION;

    SELECT
      @idfol AS IDFOL,
      @sucNorm AS SUC,
      CAST(@nextTra AS NVARCHAR(20)) AS TRA,
      @opvNorm AS OPV,
      'PENDIENTE' AS ESTA,
      'CA' AS ORIGEN_AUT;
  END TRY
  BEGIN CATCH
    IF @startedTran = 1 AND @@TRANCOUNT > 0
      ROLLBACK TRANSACTION;
    THROW;
  END CATCH
END;
GO
