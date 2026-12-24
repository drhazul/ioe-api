-- Exclusivo IOEDESARROLLO. Ampliación sin truncar valores; no usar en producción.
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 3000;
IF DB_NAME() <> N'IOEDESARROLLO' OR @@SERVERNAME <> N'dd7842d7ba7e'
  THROW 59001, 'Destino DEV incorrecto', 1;
IF NOT EXISTS (SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id=c.user_type_id
  WHERE c.object_id=OBJECT_ID(N'dbo.DAT_ART') AND c.name=N'UPC' AND t.name=N'nvarchar'
    AND c.max_length=30 AND c.is_nullable=0)
  THROW 59002, 'Esquema UPC previo distinto al esperado', 1;
IF EXISTS (SELECT 1 FROM sys.foreign_key_columns f JOIN sys.columns c
  ON c.object_id=f.referenced_object_id AND c.column_id=f.referenced_column_id
  WHERE f.referenced_object_id=OBJECT_ID(N'dbo.DAT_ART') AND c.name=N'UPC')
  THROW 59003, 'FK hacia DAT_ART.UPC requiere revisión', 1;
BEGIN TRY
  BEGIN TRANSACTION;
  ALTER TABLE dbo.DAT_ART ALTER COLUMN UPC nvarchar(18) NOT NULL;
  IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id=OBJECT_ID(N'dbo.DAT_ART') AND name=N'UPC' AND max_length=36 AND is_nullable=0)
    THROW 59004, 'Postflight UPC falló', 1;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
