-- Solo IOEDESARROLLO. @modo ensayo, aplicar o revertir.
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF DB_NAME()<>'IOEDESARROLLO' OR @@SERVERNAME<>'dd7842d7ba7e' OR @@TRANCOUNT<>0
 THROW 51000,'Destino o transaccion inesperados',1;
IF @modo IS NULL OR @modo NOT IN ('ensayo','aplicar','revertir') THROW 51001,'Modo invalido',1;
DECLARE @before varchar(64)='1249EC5E7D1E29691AB02D30F8CE7608C39A11B0EAF8AE0CC4601388E1546E91';
DECLARE @needle nvarchar(max)=N'AND ISNULL(m.REQUIERE_EVIDENCIA, 0) = 1';
DECLARE @replacement nvarchar(max)=@needle+N'
      AND ISNULL(d.EVI_M, '''') NOT LIKE ''data:image/_%;base64,_%''';
BEGIN TRY
 BEGIN TRAN;
 DECLARE @def nvarchar(max)=OBJECT_DEFINITION(OBJECT_ID('dbo.sp_merma_solicitar_autorizacion'));
 IF @def IS NULL THROW 51002,'Falta procedimiento',1;
 SET @def=REPLACE(@def,'CREATE PROCEDURE','CREATE   PROCEDURE');
 IF @modo='revertir'
 BEGIN
  IF CHARINDEX(@replacement,@def)=0 THROW 51006,'No se encontro el cambio',1;
  SET @def=REPLACE(@def,@replacement,@needle);
 END;
 IF CONVERT(varchar(64),HASHBYTES('SHA2_256',@def),2)<>@before THROW 51003,'Definicion inesperada',1;
 SET @def=REPLACE(@def,'CREATE   PROCEDURE','ALTER PROCEDURE');
 IF @modo<>'revertir' SET @def=REPLACE(@def,@needle,@replacement);
 IF CHARINDEX('ALTER PROCEDURE',@def)=0 OR (@modo<>'revertir' AND CHARINDEX(@replacement,@def)=0)
  THROW 51004,'Parche incompleto',1;
 EXEC sys.sp_executesql @def;
 DECLARE @post nvarchar(max)=OBJECT_DEFINITION(OBJECT_ID('dbo.sp_merma_solicitar_autorizacion'));
 IF @post IS NULL OR HASHBYTES('SHA2_256',@post)<>HASHBYTES('SHA2_256',REPLACE(@def,'ALTER PROCEDURE','CREATE PROCEDURE'))
  THROW 51005,'Postimagen inesperada',1;
 SELECT @modo modo,CONVERT(varchar(64),HASHBYTES('SHA2_256',@post),2) huella;
 IF @modo='ensayo' ROLLBACK TRAN; ELSE COMMIT TRAN;
END TRY
BEGIN CATCH
 IF @@TRANCOUNT>0 ROLLBACK TRAN;
 THROW;
END CATCH;
