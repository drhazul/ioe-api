-- Solo DEV. @modo ensayo, aplicar o revertir. @fecha ISO del lote.
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF DB_NAME()<>'IOEDESARROLLO' OR @@SERVERNAME<>'dd7842d7ba7e' OR @@TRANCOUNT<>0
 THROW 51000,'Destino o transaccion inesperados',1;
DECLARE @stamp datetime2(0)=TRY_CONVERT(datetime2(0),@fecha,126);
IF @stamp IS NULL OR @modo IS NULL OR @modo NOT IN ('ensayo','aplicar','revertir')
 THROW 51001,'Parametros invalidos',1;
DECLARE @map TABLE (grupo int, frente int, codigo varchar(30), backend varchar(30), escritura bit, PRIMARY KEY(grupo,frente));
INSERT @map VALUES
 (3,13,'DAT_JAA_TRAN','transferencias',1),
 (11006,13,'DAT_JAA_TRAN','transferencias',1),
 (13006,13,'DAT_JAA_TRAN','transferencias',1),
 (3,15006,'DAT_REP_TRAN','transferencias',0),
 (3,15007,'DAT_JAA_SUG','sugeridos',0),
 (13006,15007,'DAT_JAA_SUG','sugeridos',0),
 (3,16007,'DAT_ORD_COMP','sugeridos',1),
 (13006,16007,'DAT_ORD_COMP','sugeridos',1);
DECLARE @mods TABLE(id int PRIMARY KEY, codigo varchar(30) UNIQUE);
SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
BEGIN TRY
 BEGIN TRAN;
 IF @modo='revertir'
 BEGIN
  INSERT @mods SELECT IDMODULO,CODIGO FROM dbo.MODULO WITH(UPDLOCK,HOLDLOCK)
   WHERE FCNR=@stamp AND ACTIVO=1 AND ((CODIGO='transferencias' AND NOMBRE='Transferencias') OR (CODIGO='sugeridos' AND NOMBRE='Sugeridos y ordenes de compra'));
  IF @@ROWCOUNT<>2 THROW 51002,'Catalogo modificado',1;
  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO IN(SELECT id FROM @mods))<>8
    OR EXISTS(SELECT 1 FROM dbo.GRUPMOD_MODULO WHERE IDMODULO IN(SELECT id FROM @mods))
   THROW 51003,'Relaciones adicionales',1;
  DELETE p FROM dbo.GRUPMOD_FRONT_PERM p
   JOIN @mods b ON p.IDMODULO=b.id
   JOIN @map m ON m.backend=b.codigo AND m.grupo=p.IDGRUPMOD_FRONT AND m.frente=p.IDMOD_FRONT
   WHERE p.FCNR=@stamp AND p.ACTIVO=1 AND p.CAN_READ=1 AND p.CAN_CREATE=m.escritura
    AND p.CAN_UPDATE=m.escritura AND p.CAN_DELETE=m.escritura;
  IF @@ROWCOUNT<>8 THROW 51004,'Permisos modificados',1;
  DELETE FROM dbo.MODULO WHERE IDMODULO IN(SELECT id FROM @mods) AND FCNR=@stamp;
  IF @@ROWCOUNT<>2 THROW 51005,'No se retiro el lote',1;
 END
 ELSE
 BEGIN
  IF EXISTS(SELECT 1 FROM dbo.MODULO WITH(UPDLOCK,HOLDLOCK) WHERE UPPER(LTRIM(RTRIM(CODIGO))) IN ('TRANSFERENCIAS','SUGERIDOS'))
   THROW 51006,'Catalogo existente',1;
  IF (SELECT COUNT(*) FROM @map m JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=m.grupo AND gm.IDMOD_FRONT=m.frente
     JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=m.grupo AND g.ACTIVO=1
     JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=m.frente AND f.ACTIVO=1 AND f.CODIGO=m.codigo)<>8
   THROW 51007,'Vinculos Front distintos',1;
  INSERT dbo.MODULO(CODIGO,NOMBRE,ACTIVO,FCNR)
   OUTPUT INSERTED.IDMODULO, INSERTED.CODIGO INTO @mods
   VALUES ('transferencias','Transferencias',1,@stamp),('sugeridos','Sugeridos y ordenes de compra',1,@stamp);
  INSERT dbo.GRUPMOD_FRONT_PERM(IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,FCNR)
   SELECT m.grupo,m.frente,b.id,1,m.escritura,m.escritura,m.escritura,1,@stamp
   FROM @map m JOIN @mods b ON b.codigo=m.backend;
  IF @@ROWCOUNT<>8 THROW 51008,'Lote incompleto',1;
 END;
 SELECT id,codigo,@stamp FCNR,@modo modo FROM @mods;
 IF @modo='ensayo' ROLLBACK TRAN; ELSE COMMIT TRAN;
END TRY
BEGIN CATCH
 IF @@TRANCOUNT>0 ROLLBACK TRAN;
 THROW;
END CATCH;
