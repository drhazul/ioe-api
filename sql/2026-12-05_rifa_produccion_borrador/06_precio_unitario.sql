-- Aplicar únicamente con preflight, respaldo externo verificado y transacción controlada.
SET XACT_ABORT ON;
IF DB_NAME() <> N'IOELOCAL' THROW 57001, 'Destino incorrecto', 1;
IF OBJECT_ID(N'dbo.PROMO_RIFA_LINEA',N'U') IS NULL OR COL_LENGTH('dbo.PROMO_RIFA_LINEA','PRECIO_UNITARIO') IS NOT NULL
  THROW 57034, 'Tabla ausente o columna ya existe', 1;
BEGIN TRANSACTION;
IF EXISTS (SELECT 1 FROM dbo.PROMO_RIFA_LINEA WITH (TABLOCKX,HOLDLOCK))
  THROW 57035, 'Existen instantáneas; definir migración de precios', 1;
ALTER TABLE dbo.PROMO_RIFA_LINEA ADD PRECIO_UNITARIO decimal(19,4) NOT NULL
  CONSTRAINT CK_PROMO_RIFA_LINEA_PRECIO CHECK (PRECIO_UNITARIO>=0);
COMMIT TRANSACTION;
