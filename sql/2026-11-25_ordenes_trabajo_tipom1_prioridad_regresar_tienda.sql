/*
  Al recibir en tienda, una incidencia de cambio de material (TIPOM=1)
  siempre debe regresar a flujo 9.1, aunque REEORD tenga una relación.
  Aplicar únicamente en IOEDESARROLLO o IOELOCAL; los scripts dev/prod
  versionados en la raíz contienen la misma regla para despliegues.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF DB_NAME() NOT IN (N'IOEDESARROLLO', N'IOELOCAL')
  THROW 59130, 'Este parche solo se permite en IOEDESARROLLO o IOELOCAL', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  DECLARE @spRegresar NVARCHAR(MAX) =
    OBJECT_DEFINITION(OBJECT_ID(N'dbo.sp_ordenes_trabajo_regresar_tienda_lote'));
  IF @spRegresar IS NULL
    THROW 59131, 'No existe dbo.sp_ordenes_trabajo_regresar_tienda_lote', 1;

  SET @spRegresar = REPLACE(@spRegresar, 'CREATE   PROCEDURE', 'CREATE OR ALTER PROCEDURE');
  SET @spRegresar = REPLACE(@spRegresar, 'CREATE PROCEDURE', 'CREATE OR ALTER PROCEDURE');

  DECLARE @caseStart INT = CHARINDEX(N'o.ESTSEGU = CASE', @spRegresar);
  DECLARE @tipom1 INT = CHARINDEX(N'WHEN TRY_CONVERT(INT, o.TIPOM) = 1 THEN 9.1', @spRegresar, @caseStart);
  DECLARE @branch NVARCHAR(100) = N'WHEN TRY_CONVERT(INT, o.TIPOM) = 1 THEN 9.1';

  IF @caseStart = 0 OR @tipom1 = 0
    THROW 59132, 'No se encontró la asignación de flujo para TIPOM=1', 1;

  /* Reubica TIPOM=1 al inicio del CASE y deja la operación idempotente. */
  SET @spRegresar = STUFF(@spRegresar, @tipom1, LEN(@branch), N'');
  SET @caseStart = CHARINDEX(N'o.ESTSEGU = CASE', @spRegresar);
  DECLARE @insertAt INT = CHARINDEX(N'CASE', @spRegresar, @caseStart) + LEN(N'CASE');
  SET @spRegresar = STUFF(
    @spRegresar,
    @insertAt,
    0,
    CHAR(13) + CHAR(10) + N'        WHEN TRY_CONVERT(INT, o.TIPOM) = 1 THEN 9.1'
  );

  EXEC sys.sp_executesql @spRegresar;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
