SET XACT_ABORT ON;
SET NOCOUNT ON;

-- Safe default: ensayo rolls back. Use guarded runner to set mode/target.
DECLARE @modo nvarchar(10) = N'ensayo'; -- ensayo | aplicar | revertir
DECLARE @fecha nvarchar(30) = N'2026-12-19T06:19:26';
DECLARE @stamp datetime2(0) = TRY_CONVERT(datetime2(0), @fecha, 126);

IF DB_NAME() <> N'IOEDESARROLLO' OR @@SERVERNAME <> N'dd7842d7ba7e' OR @@TRANCOUNT <> 0
  THROW 51100, 'Destino/transaccion inesperados; solo IOEDESARROLLO dd7842d7ba7e.', 1;
IF @stamp IS NULL OR @modo NOT IN (N'ensayo', N'aplicar', N'revertir')
  THROW 51101, 'Parametros invalidos.', 1;

SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
BEGIN TRY
  BEGIN TRAN;

  DECLARE @frontId int;
  SELECT @frontId = IDMOD_FRONT
  FROM dbo.MOD_FRONT WITH (UPDLOCK, HOLDLOCK)
  WHERE CODIGO = N'DAT_CONS_CTAS' AND ACTIVO = 1;
  IF @frontId IS NULL OR (SELECT COUNT(*) FROM dbo.MOD_FRONT WHERE CODIGO=N'DAT_CONS_CTAS' AND ACTIVO=1) <> 1
    THROW 51102, 'Front DAT_CONS_CTAS inexistente, inactivo o duplicado.', 1;

  DECLARE @umsBefore int = (SELECT COUNT(*) FROM dbo.USR_MOD_SUC WITH (UPDLOCK, HOLDLOCK) WHERE MODULO=N'DAT_CONS_CTAS' AND ACTIVO=1);
  IF @umsBefore <> 18
    THROW 51103, 'La preimagen UMS de DAT_CONS_CTAS cambió; conciliar antes de continuar.', 1;

  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT g WITH (UPDLOCK, HOLDLOCK)
      JOIN dbo.ROL_GRUPMOD_FRONT r ON r.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
      WHERE g.IDGRUPMOD_FRONT=3003 AND g.NOMBRE=N'JEFE CONTA' AND g.ACTIVO=1
        AND r.IDROL=3002 AND r.ACTIVO=1) <> 1
    THROW 51104, 'Grupo/rol JEFE CONTA ya no coincide con el preflight.', 1;
  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_MOD WITH (UPDLOCK, HOLDLOCK)
      WHERE IDGRUPMOD_FRONT=3003 AND IDMOD_FRONT=@frontId) <> 1
    THROW 51105, 'Vinculo grupo 3003 / DAT_CONS_CTAS cambió.', 1;

  IF @modo = N'revertir'
  BEGIN
    DECLARE @moduleId int;
    SELECT @moduleId=IDMODULO FROM dbo.MODULO WITH (UPDLOCK,HOLDLOCK)
    WHERE CODIGO=N'ctrl-ctas' AND NOMBRE=N'Control de Cuentas - Consulta' AND ACTIVO=1 AND FCNR=@stamp;
    IF @moduleId IS NULL THROW 51106, 'No se encontro modulo propio de esta migracion; rollback cancelado.', 1;
    IF EXISTS (SELECT 1 FROM dbo.GRUPMOD_MODULO WHERE IDMODULO=@moduleId)
      THROW 51107, 'El modulo tiene dependencias Backend adicionales; rollback cancelado.', 1;
    IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@moduleId) <> 1
      THROW 51108, 'El modulo tiene dependencias CRUD adicionales; rollback cancelado.', 1;
    IF NOT EXISTS (
      SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM
      WHERE IDGRUPMOD_FRONT=3003 AND IDMOD_FRONT=@frontId AND IDMODULO=@moduleId
        AND CAN_READ=1 AND CAN_CREATE=0 AND CAN_UPDATE=0 AND CAN_DELETE=0
        AND ACTIVO=1 AND FCNR=@stamp
    ) THROW 51109, 'Permiso R-only o sello cambió; rollback cancelado.', 1;

    DELETE dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT=3003 AND IDMOD_FRONT=@frontId AND IDMODULO=@moduleId AND FCNR=@stamp;
    IF @@ROWCOUNT <> 1 THROW 51110, 'No se retiró exactamente un permiso.', 1;
    DELETE dbo.MODULO WHERE IDMODULO=@moduleId AND CODIGO=N'ctrl-ctas'
      AND NOMBRE=N'Control de Cuentas - Consulta' AND ACTIVO=1 AND FCNR=@stamp;
    IF @@ROWCOUNT <> 1 THROW 51111, 'No se retiró exactamente el módulo propio.', 1;
    IF EXISTS (SELECT 1 FROM dbo.MODULO WHERE CODIGO=N'ctrl-ctas')
      THROW 51112, 'Rollback no dejó el catálogo en preimagen.', 1;
  END
  ELSE
  BEGIN
    IF EXISTS (SELECT 1 FROM dbo.MODULO WITH (UPDLOCK,HOLDLOCK) WHERE CODIGO=N'ctrl-ctas')
      THROW 51113, 'MODULO ctrl-ctas ya existe; conciliar antes de continuar.', 1;
    IF EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WITH (UPDLOCK,HOLDLOCK)
      WHERE IDGRUPMOD_FRONT=3003 AND IDMOD_FRONT=@frontId)
      THROW 51114, 'Ya existe configuración CRUD para grupo 3003 / DAT_CONS_CTAS.', 1;

    INSERT dbo.MODULO(CODIGO,NOMBRE,ACTIVO,FCNR)
    VALUES(N'ctrl-ctas',N'Control de Cuentas - Consulta',1,@stamp);
    DECLARE @newId int=CONVERT(int,SCOPE_IDENTITY());
    INSERT dbo.GRUPMOD_FRONT_PERM
      (IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO,FCNR)
    VALUES(3003,@frontId,@newId,1,0,0,0,1,@stamp);
    IF @@ROWCOUNT <> 1 THROW 51115, 'No se insertó exactamente un permiso R-only.', 1;
    IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM
        WHERE IDGRUPMOD_FRONT=3003 AND IDMOD_FRONT=@frontId AND IDMODULO=@newId
          AND CAN_READ=1 AND CAN_CREATE=0 AND CAN_UPDATE=0 AND CAN_DELETE=0 AND ACTIVO=1 AND FCNR=@stamp) <> 1
      THROW 51116, 'Postflight CRUD no coincide.', 1;
    IF (SELECT COUNT(*) FROM dbo.USR_MOD_SUC WHERE MODULO=N'DAT_CONS_CTAS' AND ACTIVO=1) <> @umsBefore
      THROW 51117, 'USR_MOD_SUC cambió inesperadamente.', 1;

    SELECT m.IDMODULO,m.CODIGO,m.NOMBRE,p.IDGRUPMOD_FRONT,p.CAN_READ,p.CAN_CREATE,
           p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO,p.FCNR
    FROM dbo.MODULO m JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMODULO=m.IDMODULO
    WHERE m.IDMODULO=@newId;
  END;

  IF @modo=N'ensayo' ROLLBACK TRAN; ELSE COMMIT TRAN;
  SELECT @modo AS modo,@stamp AS FCNR,DB_NAME() AS db,@@SERVERNAME AS server,
         @umsBefore AS ums_rows_before;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT>0 ROLLBACK TRAN;
  THROW;
END CATCH;
