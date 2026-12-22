SET XACT_ABORT ON;
SET NOCOUNT ON;

-- Safe default: ensayo rolls back. Change @modo only for the authorized DEV action.
DECLARE @modo nvarchar(10) = N'ensayo'; -- ensayo | aplicar | revertir
DECLARE @fecha nvarchar(30) = N'2026-12-18T23:16:42';
DECLARE @stamp datetime2(0) = TRY_CONVERT(datetime2(0), @fecha, 126);

IF DB_NAME() <> N'IOEDESARROLLO' OR @@SERVERNAME <> N'dd7842d7ba7e' OR @@TRANCOUNT <> 0
  THROW 51000, 'Destino/transaccion inesperados; solo IOEDESARROLLO dd7842d7ba7e.', 1;
IF @stamp IS NULL OR @modo NOT IN (N'ensayo', N'aplicar', N'revertir')
  THROW 51001, 'Parametros invalidos.', 1;

SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
BEGIN TRY
  BEGIN TRAN;

  DECLARE @permissions TABLE (
    group_id int NOT NULL PRIMARY KEY,
    group_name nvarchar(100) NOT NULL,
    role_id int NOT NULL,
    can_read bit NOT NULL,
    can_create bit NOT NULL,
    can_update bit NOT NULL,
    can_delete bit NOT NULL
  );
  INSERT @permissions VALUES
    (3003, N'JEFE CONTA', 3002, 1, 0, 0, 0),
    (4003, N'SUPERVISOR', 4002, 1, 1, 1, 0);

  DECLARE @frontId int;
  SELECT @frontId = IDMOD_FRONT
  FROM dbo.MOD_FRONT WITH (UPDLOCK, HOLDLOCK)
  WHERE CODIGO = N'PV_ENTREGA_CG' AND ACTIVO = 1;
  IF @frontId IS NULL OR (SELECT COUNT(*) FROM dbo.MOD_FRONT WHERE CODIGO = N'PV_ENTREGA_CG' AND ACTIVO = 1) <> 1
    THROW 51002, 'Front PV_ENTREGA_CG inexistente, inactivo o duplicado.', 1;

  IF @modo = N'revertir'
  BEGIN
    DECLARE @rollbackModuleId int;
    SELECT @rollbackModuleId = IDMODULO
    FROM dbo.MODULO WITH (UPDLOCK, HOLDLOCK)
    WHERE CODIGO = N'caja-general' AND NOMBRE = N'Caja General' AND ACTIVO = 1 AND FCNR = @stamp;

    IF @rollbackModuleId IS NULL
      THROW 51003, 'No se encontro el modulo propio de esta migracion; rollback cancelado.', 1;

    IF EXISTS (
      SELECT 1 FROM dbo.GRUPMOD_MODULO WHERE IDMODULO = @rollbackModuleId
    ) OR (
      SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO = @rollbackModuleId
    ) <> 2
      THROW 51004, 'El modulo tiene dependencias adicionales; rollback cancelado.', 1;

    IF EXISTS (
      SELECT 1
      FROM dbo.GRUPMOD_FRONT_PERM p
      LEFT JOIN @permissions x ON x.group_id = p.IDGRUPMOD_FRONT
      WHERE p.IDMODULO = @rollbackModuleId
        AND (x.group_id IS NULL OR p.IDMOD_FRONT <> @frontId OR p.ACTIVO <> 1
          OR p.CAN_READ <> x.can_read OR p.CAN_CREATE <> x.can_create
          OR p.CAN_UPDATE <> x.can_update OR p.CAN_DELETE <> x.can_delete
          OR p.FCNR <> @stamp)
    ) OR EXISTS (
      SELECT 1 FROM @permissions x
      WHERE NOT EXISTS (
        SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM p
        WHERE p.IDMODULO = @rollbackModuleId AND p.IDGRUPMOD_FRONT = x.group_id
          AND p.IDMOD_FRONT = @frontId AND p.ACTIVO = 1
          AND p.CAN_READ = x.can_read AND p.CAN_CREATE = x.can_create
          AND p.CAN_UPDATE = x.can_update AND p.CAN_DELETE = x.can_delete
          AND p.FCNR = @stamp
      )
    )
      THROW 51005, 'Permisos cambiaron desde la migracion; rollback cancelado.', 1;

    DELETE dbo.GRUPMOD_FRONT_PERM
    WHERE IDMODULO = @rollbackModuleId AND IDMOD_FRONT = @frontId AND FCNR = @stamp;
    IF @@ROWCOUNT <> 2 THROW 51006, 'No se retiraron exactamente dos permisos.', 1;

    DELETE dbo.MODULO
    WHERE IDMODULO = @rollbackModuleId AND CODIGO = N'caja-general'
      AND NOMBRE = N'Caja General' AND ACTIVO = 1 AND FCNR = @stamp;
    IF @@ROWCOUNT <> 1 THROW 51007, 'No se retiro exactamente el modulo propio.', 1;

    IF EXISTS (SELECT 1 FROM dbo.MODULO WHERE CODIGO = N'caja-general')
      THROW 51008, 'Rollback no dejo el catalogo en preimagen.', 1;

    SELECT N'ROLLBACK_OK' AS resultado, @stamp AS FCNR;
  END
  ELSE
  BEGIN
    IF EXISTS (SELECT 1 FROM dbo.MODULO WITH (UPDLOCK, HOLDLOCK) WHERE CODIGO = N'caja-general')
      THROW 51009, 'MODULO caja-general ya existe; conciliar antes de continuar.', 1;

    IF EXISTS (
      SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM p
      JOIN @permissions x ON x.group_id = p.IDGRUPMOD_FRONT
      WHERE p.IDMOD_FRONT = @frontId
    )
      THROW 51010, 'Ya existe configuracion CRUD en estos grupos para PV_ENTREGA_CG.', 1;

    IF (SELECT COUNT(*)
        FROM @permissions x
        JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = x.group_id AND g.NOMBRE = x.group_name AND g.ACTIVO = 1
        JOIN dbo.ROL_GRUPMOD_FRONT r ON r.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND r.IDROL = x.role_id AND r.ACTIVO = 1
        JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT = @frontId) <> 2
      THROW 51011, 'Grupos/roles/enrolamiento Front difieren del preflight; migracion cancelada.', 1;

    IF EXISTS (
      SELECT 1 FROM @permissions x
      WHERE (SELECT COUNT(*) FROM dbo.ROL_GRUPMOD_FRONT r WHERE r.IDGRUPMOD_FRONT = x.group_id AND r.ACTIVO = 1) <> 1
    )
      THROW 51012, 'Un grupo tiene roles activos adicionales; migracion cancelada.', 1;

    INSERT dbo.MODULO (CODIGO, NOMBRE, ACTIVO, FCNR)
    VALUES (N'caja-general', N'Caja General', 1, @stamp);

    DECLARE @newModuleId int = CONVERT(int, SCOPE_IDENTITY());
    INSERT dbo.GRUPMOD_FRONT_PERM
      (IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO, CAN_READ, CAN_CREATE, CAN_UPDATE, CAN_DELETE, ACTIVO, FCNR)
    SELECT x.group_id, @frontId, @newModuleId, x.can_read, x.can_create, x.can_update, x.can_delete, 1, @stamp
    FROM @permissions x;

    IF @@ROWCOUNT <> 2
      THROW 51013, 'No se insertaron exactamente dos permisos CRUD.', 1;

    IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM
        WHERE IDMODULO = @newModuleId AND IDMOD_FRONT = @frontId AND ACTIVO = 1 AND FCNR = @stamp
          AND CAN_DELETE = 0) <> 2
      THROW 51014, 'Postflight CRUD no coincide.', 1;

    SELECT m.IDMODULO, m.CODIGO, m.NOMBRE, p.IDGRUPMOD_FRONT, p.CAN_READ, p.CAN_CREATE,
           p.CAN_UPDATE, p.CAN_DELETE, p.ACTIVO, p.FCNR
    FROM dbo.MODULO m JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMODULO = m.IDMODULO
    WHERE m.IDMODULO = @newModuleId ORDER BY p.IDGRUPMOD_FRONT;
  END;

  IF @modo = N'ensayo' ROLLBACK TRAN; ELSE COMMIT TRAN;
  SELECT @modo AS modo, @stamp AS FCNR, DB_NAME() AS db, @@SERVERNAME AS server;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRAN;
  THROW;
END CATCH;


