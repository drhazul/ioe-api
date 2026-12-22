SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF DB_NAME() <> N'IOEDESARROLLO' OR @@SERVERNAME <> N'dd7842d7ba7e'
    THROW 51210, 'Refusing access seed outside verified IOEDESARROLLO.', 1;

  DECLARE @FrontId int, @BackendId int, @ReadGroupId int;
  DECLARE @FreddyId int, @User5001Id int, @EditGroupId int;
  DECLARE @Count int;

  SELECT @Count = COUNT(*) FROM dbo.MOD_FRONT
    WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1;
  IF @Count <> 1 THROW 51211, 'Expected one active MOD_VENTAS front module.', 1;
  SELECT @FrontId = IDMOD_FRONT FROM dbo.MOD_FRONT
    WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1;

  SELECT @Count = COUNT(*) FROM dbo.MODULO
    WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1;
  IF @Count <> 1 THROW 51212, 'Expected one active MOD_VENTAS backend module.', 1;
  SELECT @BackendId = IDMODULO FROM dbo.MODULO
    WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1;

  SELECT @Count = COUNT(*)
  FROM dbo.GRUPMOD_FRONT g
  INNER JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT
  WHERE g.IDGRUPMOD_FRONT = 13008 AND g.NOMBRE = N'JEFE VENTAS'
    AND g.ACTIVO = 1 AND gm.IDMOD_FRONT = @FrontId;
  IF @Count <> 1 THROW 51213, 'Expected active Front group 13008 JEFE VENTAS with MOD_VENTAS.', 1;
  SET @ReadGroupId = 13008;

  SELECT @Count = COUNT(*) FROM dbo.USUARIO
    WHERE USERNAME = N'freddymh06' AND IDROL = 15011 AND ESTATUS = N'ACTIVO';
  IF @Count <> 1 THROW 51214, 'Expected active freddymh06 with role 15011.', 1;
  SELECT @FreddyId = IDUSUARIO FROM dbo.USUARIO
    WHERE USERNAME = N'freddymh06' AND IDROL = 15011 AND ESTATUS = N'ACTIVO';

  SELECT @Count = COUNT(*) FROM dbo.USUARIO
    WHERE USERNAME = N'5001' AND IDROL = 12008 AND ESTATUS = N'ACTIVO';
  IF @Count <> 1 THROW 51215, 'Expected active user 5001 with role 12008.', 1;
  SELECT @User5001Id = IDUSUARIO FROM dbo.USUARIO
    WHERE USERNAME = N'5001' AND IDROL = 12008 AND ESTATUS = N'ACTIVO';

  IF NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT
                 WHERE IDUSUARIO = @FreddyId AND IDGRUPMOD_FRONT = @ReadGroupId AND ACTIVO = 1)
     OR NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT
                    WHERE IDUSUARIO = @User5001Id AND IDGRUPMOD_FRONT = @ReadGroupId AND ACTIVO = 1)
    THROW 51216, 'Expected both users to retain active read-group enrollment.', 1;

  IF EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM
             WHERE IDGRUPMOD_FRONT = @ReadGroupId AND IDMOD_FRONT = @FrontId
               AND IDMODULO = @BackendId
               AND (CAN_READ <> 1 OR CAN_CREATE <> 0 OR CAN_UPDATE <> 0 OR CAN_DELETE <> 0 OR ACTIVO <> 1))
    THROW 51217, 'Existing read-group permission differs from the expected read-only mask.', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM
                 WHERE IDGRUPMOD_FRONT = @ReadGroupId AND IDMOD_FRONT = @FrontId
                   AND IDMODULO = @BackendId)
    INSERT dbo.GRUPMOD_FRONT_PERM
      (IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO, CAN_READ, CAN_CREATE, CAN_UPDATE, CAN_DELETE, ACTIVO)
    VALUES (@ReadGroupId, @FrontId, @BackendId, 1, 0, 0, 0, 1);

  SELECT @Count = COUNT(*) FROM dbo.GRUPMOD_FRONT
    WHERE NOMBRE = N'VENTAS - EDICIÓN DE PROYECCIONES';
  IF @Count <> 0 THROW 51218, 'Projection-edit group already exists; refusing to reuse it.', 1;
  INSERT dbo.GRUPMOD_FRONT (NOMBRE, ACTIVO)
  VALUES (N'VENTAS - EDICIÓN DE PROYECCIONES', 1);
  SET @EditGroupId = CONVERT(int, SCOPE_IDENTITY());

  IF EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_MOD WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDMOD_FRONT <> @FrontId)
     OR EXISTS (SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT = @EditGroupId)
     OR EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDUSUARIO <> @FreddyId)
    THROW 51220, 'Projection-edit group already has unrelated modules or enrollments.', 1;
  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT = @EditGroupId) > 1
    THROW 51226, 'Projection-edit group already has unrelated CRUD mappings.', 1;

  IF NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_MOD
                 WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDMOD_FRONT = @FrontId)
    INSERT dbo.GRUPMOD_FRONT_MOD (IDGRUPMOD_FRONT, IDMOD_FRONT)
    VALUES (@EditGroupId, @FrontId);

  IF EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM
             WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDMOD_FRONT = @FrontId
               AND IDMODULO = @BackendId
               AND (CAN_READ <> 1 OR CAN_CREATE <> 1 OR CAN_UPDATE <> 1 OR CAN_DELETE <> 0 OR ACTIVO <> 1))
    THROW 51221, 'Existing projection-edit permission differs from expected R/C/U mask.', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM
                 WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDMOD_FRONT = @FrontId
                   AND IDMODULO = @BackendId)
    INSERT dbo.GRUPMOD_FRONT_PERM
      (IDGRUPMOD_FRONT, IDMOD_FRONT, IDMODULO, CAN_READ, CAN_CREATE, CAN_UPDATE, CAN_DELETE, ACTIVO)
    VALUES (@EditGroupId, @FrontId, @BackendId, 1, 1, 1, 0, 1);

  IF NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT
                 WHERE IDUSUARIO = @FreddyId AND IDGRUPMOD_FRONT = @EditGroupId AND ACTIVO = 1)
    INSERT dbo.USR_GRUPMOD_FRONT (IDUSUARIO, IDGRUPMOD_FRONT, ACTIVO)
    VALUES (@FreddyId, @EditGroupId, 1);
  IF EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT
             WHERE IDUSUARIO = @FreddyId AND IDGRUPMOD_FRONT = @EditGroupId AND ACTIVO <> 1)
    THROW 51222, 'Projection-edit enrollment for freddymh06 exists but is inactive.', 1;

  DECLARE @User5001Groups table (IDGRUPMOD_FRONT int PRIMARY KEY);
  INSERT @User5001Groups (IDGRUPMOD_FRONT)
  SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT
  WHERE IDUSUARIO = @User5001Id AND ACTIVO = 1;
  IF @@ROWCOUNT = 0
    INSERT @User5001Groups (IDGRUPMOD_FRONT)
    SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT
    WHERE IDROL = 12008 AND ACTIVO = 1;

  DECLARE @FreddyGroups table (IDGRUPMOD_FRONT int PRIMARY KEY);
  INSERT @FreddyGroups (IDGRUPMOD_FRONT)
  SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT
  WHERE IDUSUARIO = @FreddyId AND ACTIVO = 1;
  IF @@ROWCOUNT = 0
    INSERT @FreddyGroups (IDGRUPMOD_FRONT)
    SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT
    WHERE IDROL = 15011 AND ACTIVO = 1;

  IF EXISTS
  (
    SELECT 1
    FROM @User5001Groups eg
    INNER JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT = eg.IDGRUPMOD_FRONT
    WHERE p.ACTIVO = 1
      AND p.IDMODULO = @BackendId AND (p.CAN_CREATE = 1 OR p.CAN_UPDATE = 1 OR p.CAN_DELETE = 1)
  )
    THROW 51223, 'User 5001 would receive write permission through an active Front group.', 1;
  IF EXISTS (SELECT 1 FROM @User5001Groups WHERE IDGRUPMOD_FRONT = 0)
    THROW 51225, 'User 5001 has ACCESO_TOTAL; preserve consultation-only before seeding.', 1;

  IF NOT EXISTS
  (
    SELECT 1
    FROM @FreddyGroups eg
    INNER JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDGRUPMOD_FRONT = eg.IDGRUPMOD_FRONT
    WHERE p.ACTIVO = 1
      AND p.IDMODULO = @BackendId AND p.CAN_READ = 1 AND p.CAN_CREATE = 1 AND p.CAN_UPDATE = 1
  )
    THROW 51224, 'freddymh06 did not receive expected R/C/U through active Front groups.', 1;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
