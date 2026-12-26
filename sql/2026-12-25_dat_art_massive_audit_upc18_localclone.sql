-- Solo clon Docker local IOELOCAL. No ejecutar en .40 ni en producción.
-- Amplía columnas de auditoría de captura masiva; no modifica DAT_ART ni filas.
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 3000;

IF DB_NAME() <> N'IOELOCAL' OR @@SERVERNAME <> N'bd47dafbc94c'
  THROW 59100, 'Destino local Docker incorrecto', 1;

IF OBJECT_ID(N'dbo.DAT_ART_MASIVA_AUDIT', N'U') IS NULL
  THROW 59101, 'No existe dbo.DAT_ART_MASIVA_AUDIT', 1;

IF EXISTS (
  SELECT 1
  FROM (VALUES (N'UPC_ANTERIOR'), (N'UPC_NUEVO')) expected(name)
  LEFT JOIN sys.columns c
    ON c.object_id = OBJECT_ID(N'dbo.DAT_ART_MASIVA_AUDIT')
   AND c.name = expected.name
  LEFT JOIN sys.types t ON t.user_type_id = c.user_type_id
  WHERE c.column_id IS NULL
     OR t.name <> N'nvarchar'
     OR c.is_nullable <> 0
     OR c.max_length NOT IN (30, 36)
)
  THROW 59102, 'Columnas UPC de auditoría no coinciden con esquema 15/18', 1;

IF EXISTS (
  SELECT 1
  FROM sys.index_columns ic
  JOIN sys.columns c
    ON c.object_id = ic.object_id
   AND c.column_id = ic.column_id
  WHERE ic.object_id = OBJECT_ID(N'dbo.DAT_ART_MASIVA_AUDIT')
    AND c.name IN (N'UPC_ANTERIOR', N'UPC_NUEVO')
)
  THROW 59103, 'Índice depende de UPC de auditoría; revisar antes de alterar', 1;

BEGIN TRY
  BEGIN TRANSACTION;

  IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.DAT_ART_MASIVA_AUDIT')
      AND name = N'UPC_ANTERIOR' AND max_length = 30
  )
    ALTER TABLE dbo.DAT_ART_MASIVA_AUDIT ALTER COLUMN UPC_ANTERIOR nvarchar(18) NOT NULL;

  IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.DAT_ART_MASIVA_AUDIT')
      AND name = N'UPC_NUEVO' AND max_length = 30
  )
    ALTER TABLE dbo.DAT_ART_MASIVA_AUDIT ALTER COLUMN UPC_NUEVO nvarchar(18) NOT NULL;

  IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.DAT_ART_MASIVA_AUDIT')
      AND name IN (N'UPC_ANTERIOR', N'UPC_NUEVO')
      AND max_length <> 36
  )
    THROW 59104, 'Postflight UPC de auditoría falló', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
