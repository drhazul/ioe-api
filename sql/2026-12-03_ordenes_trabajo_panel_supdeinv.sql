/*
  Permite que SUPDEINV consuma en DAT_JAO_ORD la misma cola operativa de
  autorizacion de Inventarios que INVJEF. No modifica reglas de otros roles.
  Conserva el procedimiento instalado y reemplaza solo sus tres predicados
  especificos de ANALISTA_INV/INVJEF.
*/
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF DB_NAME() NOT IN (N'IOELOCAL', N'IOEDESARROLLO')
  THROW 59230, 'Este ajuste solo se permite en IOELOCAL o IOEDESARROLLO.', 1;

DECLARE @definition NVARCHAR(MAX) = OBJECT_DEFINITION(
  OBJECT_ID(N'dbo.sp_ordenes_trabajo_panel', N'P')
);
DECLARE @inventoryStatusPredicate NVARCHAR(200) =
  N'ELSE IF @ROLE_CODE IN (''ANALISTA_INV'', ''INVJEF'')';
DECLARE @inventoryQueuePredicate NVARCHAR(200) =
  N'@ROLE_CODE NOT IN (''ANALISTA_INV'', ''INVJEF'')';
DECLARE @createPosition INT;
DECLARE @statusCount INT;
DECLARE @queueCount INT;

IF @definition IS NULL
  THROW 59231, 'No existe dbo.sp_ordenes_trabajo_panel.', 1;

SET @statusCount =
  (LEN(@definition) - LEN(REPLACE(@definition, @inventoryStatusPredicate, N''))) /
  LEN(@inventoryStatusPredicate);
SET @queueCount =
  (LEN(@definition) - LEN(REPLACE(@definition, @inventoryQueuePredicate, N''))) /
  LEN(@inventoryQueuePredicate);

IF @statusCount <> 1 OR @queueCount <> 2
  THROW 59232, 'El procedimiento no tiene la estructura esperada; no se modifico.', 1;

IF CHARINDEX(N'SUPDEINV', UPPER(@definition)) > 0
  THROW 59233, 'El procedimiento ya contiene SUPDEINV; no se modifico.', 1;

SET @definition = REPLACE(
  @definition,
  @inventoryStatusPredicate,
  N'ELSE IF @ROLE_CODE IN (''ANALISTA_INV'', ''INVJEF'', ''SUPDEINV'')'
);
SET @definition = REPLACE(
  @definition,
  @inventoryQueuePredicate,
  N'@ROLE_CODE NOT IN (''ANALISTA_INV'', ''INVJEF'', ''SUPDEINV'')'
);

SET @createPosition = CHARINDEX(N'CREATE', UPPER(@definition));
IF @createPosition = 0
  THROW 59234, 'No se identifico CREATE en la definicion del procedimiento.', 1;
SET @definition = STUFF(@definition, @createPosition, 6, N'ALTER');

BEGIN TRY
  BEGIN TRANSACTION;
  EXEC sys.sp_executesql @definition;

  IF CHARINDEX(
    N'SUPDEINV',
    UPPER(OBJECT_DEFINITION(OBJECT_ID(N'dbo.sp_ordenes_trabajo_panel', N'P')))
  ) = 0
    THROW 59235, 'No se verifico SUPDEINV en el procedimiento actualizado.', 1;

  COMMIT TRANSACTION;
  SELECT DB_NAME() AS DATABASE_NAME, N'SUPDEINV habilitado' AS RESULT;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
