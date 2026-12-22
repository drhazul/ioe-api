USE IOELOCAL;
SET NOCOUNT ON;
SET XACT_ABORT ON;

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
DECLARE @checkDefinition NVARCHAR(MAX);

SELECT @checkDefinition = cc.definition
FROM sys.check_constraints AS cc
WHERE cc.name = 'CK_PV_CTR_FOL_ASVR_ESTA_HOMOLOGADO'
  AND cc.parent_object_id = OBJECT_ID('dbo.PV_CTR_FOL_ASVR');

IF @checkDefinition IS NULL
  OR @checkDefinition NOT LIKE '%CERRADO_PS%'
BEGIN
  IF @checkDefinition IS NOT NULL
  BEGIN
    ALTER TABLE dbo.PV_CTR_FOL_ASVR
    DROP CONSTRAINT CK_PV_CTR_FOL_ASVR_ESTA_HOMOLOGADO;
  END;

  ALTER TABLE dbo.PV_CTR_FOL_ASVR WITH NOCHECK
  ADD CONSTRAINT CK_PV_CTR_FOL_ASVR_ESTA_HOMOLOGADO
  CHECK (ESTA IN ('PENDIENTE', 'PAGADO', 'CERRADO_PS', 'MB51PROCES', 'TRANSMITIR', 'ANULADO'));
END;

GO

CREATE OR ALTER TRIGGER dbo.trg_pv_ctr_fol_asvr_homologacion
ON dbo.PV_CTR_FOL_ASVR
AFTER INSERT, UPDATE
AS
BEGIN
  SET NOCOUNT ON;

  UPDATE t
  SET
    t.AUT = CASE
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.AUT, '')))) = 'PCR' THEN 'CR'
      ELSE UPPER(LTRIM(RTRIM(ISNULL(t.AUT, 'CP'))))
    END,
    t.ESTA = CASE
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, '')))) IN ('EDITANDO', 'DEV PEND', 'PAGADO2', '') THEN 'PENDIENTE'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, '')))) LIKE 'PAGADO%' THEN 'PAGADO'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, '')))) IN ('CERRADOPS', 'CERRADO PS') THEN 'CERRADO_PS'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, '')))) LIKE 'CERRADO_PS%' THEN 'CERRADO_PS'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, '')))) LIKE 'TRANSMIT%' THEN 'TRANSMITIR'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, '')))) = 'MB51PROCES' THEN 'MB51PROCES'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, '')))) LIKE 'ANULA%' THEN 'ANULADO'
      ELSE UPPER(LTRIM(RTRIM(ISNULL(t.ESTA, ''))))
    END,
    t.IDFOLINICIAL = ISNULL(NULLIF(LTRIM(RTRIM(t.IDFOLINICIAL)), ''), t.IDFOL),
    t.ORIGEN_AUT = CASE
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.AUT, '')))) IN ('DCA', 'CA', 'DC', 'DG') THEN 'CA'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.AUT, '')))) IN ('DVF', 'VF') THEN 'VF'
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.AUT, '')))) IN ('PS', 'CP') THEN ISNULL(NULLIF(UPPER(LTRIM(RTRIM(ISNULL(t.ORIGEN_AUT, '')))), ''), 'CA')
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.AUT, '')))) IN ('AD', 'AP', 'CR', 'PCR') THEN ISNULL(NULLIF(UPPER(LTRIM(RTRIM(ISNULL(t.ORIGEN_AUT, '')))), ''), 'CA')
      WHEN UPPER(LTRIM(RTRIM(ISNULL(t.ORIGEN_AUT, '')))) IN ('CA', 'VF') THEN UPPER(LTRIM(RTRIM(t.ORIGEN_AUT)))
      ELSE 'CA'
    END
  FROM dbo.PV_CTR_FOL_ASVR t
  INNER JOIN inserted i ON i.IDFOL = t.IDFOL;
END;

GO

CREATE OR ALTER PROCEDURE dbo.sp_ps_terminar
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

  IF @idfolNorm = ''
    THROW 57110, 'IDFOL es requerido', 1;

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

    UPDATE dbo.PV_CTR_FOL_ASVR
    SET ESTA = 'CERRADO_PS',
        FCNM = CONVERT(DATETIME, ((SYSUTCDATETIME() AT TIME ZONE 'UTC') AT TIME ZONE 'Central Standard Time (Mexico)'))
    WHERE IDFOL = @idfolNorm;

    IF @@ROWCOUNT = 0
      THROW 57111, 'El folio no existe', 1;

    IF OBJECT_ID('dbo.PV_CTR_FOL_FORMTMP', 'U') IS NOT NULL
    BEGIN
      DELETE FROM dbo.PV_CTR_FOL_FORMTMP
      WHERE IDFOL = @idfolNorm;
    END

    IF @startedTran = 1 AND @@TRANCOUNT > 0
      COMMIT TRANSACTION;

    SELECT
      @idfolNorm AS IDFOL,
      'CERRADO_PS' AS ESTA,
      CAST(1 AS BIT) AS OK;
  END TRY
  BEGIN CATCH
    IF @startedTran = 1 AND @@TRANCOUNT > 0
      ROLLBACK TRANSACTION;
    THROW;
  END CATCH
END;
GO


DECLARE @fechaProcesoMexico DATETIME = CONVERT(DATETIME, ((SYSUTCDATETIME() AT TIME ZONE 'UTC') AT TIME ZONE 'Central Standard Time (Mexico)'));

UPDATE h
SET
  h.ESTA = 'CERRADO_PS',
  h.FCNM = COALESCE(h.FCNM, @fechaProcesoMexico)
FROM dbo.PV_CTR_FOL_ASVR h
WHERE UPPER(LTRIM(RTRIM(ISNULL(h.ESTA, '')))) = 'TRANSMITIR'
  AND (
    UPPER(LTRIM(RTRIM(ISNULL(h.AUT, '')))) IN ('AD', 'AP', 'CR', 'DC', 'DG', 'DP', 'PS')
    OR EXISTS (
      SELECT 1
      FROM dbo.PV_TICKET_LOG t
      WHERE (
        t.IDFOL = h.IDFOL
        OR (
          LTRIM(RTRIM(ISNULL(h.IDFOLINICIAL, ''))) <> ''
          AND t.IDFOL = h.IDFOLINICIAL
        )
      )
        AND UPPER(LTRIM(RTRIM(ISNULL(t.UPC, '')))) IN ('AD', 'AP', 'CR', 'DC', 'DG', 'DP')
    )
  );

SELECT @@ROWCOUNT AS MigratedPsFoliosToCerradoPs;

GO
