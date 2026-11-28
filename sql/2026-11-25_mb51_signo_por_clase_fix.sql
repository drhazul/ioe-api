/*
  Corrige el signo de cantidades al transmitir PV_TICKET_LOG a DAT_MB51.
  CLSM=201 debe ser salida negativa; CLSM=202 debe ser entrada positiva.
  Normaliza CTD con ABS para no invertir accidentalmente cantidades negativas
  que ya vienen así desde PV_TICKET_LOG.

  Despliegue acotado: conserva el resto de la definición vigente del SP.
  No modifica movimientos históricos ni recalcula DAT_ART.STOCK.
*/
USE [IOELOCAL];
GO
SET NOCOUNT ON;

DECLARE @definition NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'dbo.sp_mb51_transmitir_folio'));
DECLARE @oldCtda NVARCHAR(100) = N'CTDA = ISNULL(b.CTD, 0) * @sign,';
DECLARE @oldCtot NVARCHAR(150) = N'CTOT = ISNULL(b.CTD, 0) * ISNULL(b.CTOP, 0) * @sign,';
DECLARE @newCtda NVARCHAR(120) = N'CTDA = ABS(ISNULL(b.CTD, 0)) * @sign,';
DECLARE @newCtot NVARCHAR(170) = N'CTOT = ABS(ISNULL(b.CTD, 0)) * ISNULL(b.CTOP, 0) * @sign,';
DECLARE @createAt INT;

IF @definition IS NULL
  THROW 59125, 'No existe dbo.sp_mb51_transmitir_folio en IOELOCAL.', 1;

IF CHARINDEX(@newCtda, @definition) > 0 AND CHARINDEX(@newCtot, @definition) > 0
BEGIN
  PRINT 'La regla de signo por clase ya está aplicada.';
  RETURN;
END;

IF CHARINDEX(@oldCtda, @definition) = 0 OR CHARINDEX(@oldCtot, @definition) = 0
  THROW 59126, 'La definición del SP no coincide con la versión esperada; no se modificó.', 1;

SET @definition = REPLACE(@definition, @oldCtda, @newCtda);
SET @definition = REPLACE(@definition, @oldCtot, @newCtot);
SET @createAt = CHARINDEX(N'CREATE PROCEDURE', UPPER(@definition));

IF @createAt = 0
  THROW 59127, 'No se pudo preparar ALTER PROCEDURE; no se modificó.', 1;

SET @definition = STUFF(@definition, @createAt, LEN(N'CREATE PROCEDURE'), N'ALTER PROCEDURE');
EXEC sys.sp_executesql @definition;

IF CHARINDEX(@newCtda, OBJECT_DEFINITION(OBJECT_ID(N'dbo.sp_mb51_transmitir_folio'))) = 0
   OR CHARINDEX(@newCtot, OBJECT_DEFINITION(OBJECT_ID(N'dbo.sp_mb51_transmitir_folio'))) = 0
  THROW 59128, 'No se pudo verificar la nueva regla de signo.', 1;

PRINT 'sp_mb51_transmitir_folio actualizado: CTDA y CTOT usan ABS(CTD) antes del signo de clase.';
GO
