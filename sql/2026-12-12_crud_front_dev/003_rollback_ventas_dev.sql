SET XACT_ABORT ON;
BEGIN TRY
  IF OBJECT_ID(N'tempdb..#CRUD_FRONT_DEV_ROLLBACK_AUTH') IS NULL
    THROW 51229, 'Rollback script requires runner authorization.', 1;
  IF (SELECT COUNT(*) FROM #CRUD_FRONT_DEV_ROLLBACK_AUTH) <> 1
     OR EXISTS (SELECT 1 FROM #CRUD_FRONT_DEV_ROLLBACK_AUTH
                WHERE table_created_by_apply <> 1
                   OR group_created_by_apply <> 1
                   OR read_permission_created_by_apply <> 1
                   OR edit_group_id <= 0)
    THROW 51228, 'Rollback runner authorization is invalid.', 1;

  BEGIN TRANSACTION;

  IF DB_NAME() <> N'IOEDESARROLLO' OR @@SERVERNAME <> N'dd7842d7ba7e'
    THROW 51230, 'Refusing access rollback outside verified IOEDESARROLLO.', 1;

  DECLARE @FrontId int, @BackendId int, @FreddyId int, @ReadGroupId int;
  DECLARE @EditGroupId int, @ExpectedEditGroupId int, @Count int;
  SELECT @ExpectedEditGroupId = edit_group_id FROM #CRUD_FRONT_DEV_ROLLBACK_AUTH;
  SELECT @FrontId = IDMOD_FRONT FROM dbo.MOD_FRONT
    WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1;
  SELECT @BackendId = IDMODULO FROM dbo.MODULO
    WHERE CODIGO = N'MOD_VENTAS' AND ACTIVO = 1;
  SELECT @FreddyId = IDUSUARIO FROM dbo.USUARIO
    WHERE USERNAME = N'freddymh06' AND IDROL = 15011 AND ESTATUS = N'ACTIVO';
  SELECT @EditGroupId = IDGRUPMOD_FRONT FROM dbo.GRUPMOD_FRONT
    WHERE NOMBRE = N'VENTAS - EDICIÓN DE PROYECCIONES';
  SET @ReadGroupId = 13008;

  IF @FrontId IS NULL OR @BackendId IS NULL OR @FreddyId IS NULL OR @EditGroupId IS NULL
     OR @EditGroupId <> @ExpectedEditGroupId
    THROW 51231, 'Expected DEV seed objects are missing; inspect before rollback.', 1;
  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT
      WHERE NOMBRE = N'VENTAS - EDICIÓN DE PROYECCIONES') <> 1
    THROW 51232, 'Projection-edit group is not unique; inspect before rollback.', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT
                 WHERE IDGRUPMOD_FRONT = @EditGroupId
                   AND NOMBRE = N'VENTAS - EDICIÓN DE PROYECCIONES' AND ACTIVO = 1)
    THROW 51235, 'Projection-edit group changed since migration; rollback stopped.', 1;
  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM) <> 2
    THROW 51236, 'Permission table changed since migration; rollback stopped.', 1;

  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_MOD WHERE IDGRUPMOD_FRONT = @EditGroupId) <> 1
     OR NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_MOD
                    WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDMOD_FRONT = @FrontId)
     OR EXISTS (SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT = @EditGroupId)
     OR (SELECT COUNT(*) FROM dbo.USR_GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT = @EditGroupId) <> 1
     OR NOT EXISTS (SELECT 1 FROM dbo.USR_GRUPMOD_FRONT
                    WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDUSUARIO = @FreddyId AND ACTIVO = 1)
     OR (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT = @EditGroupId) <> 1
     OR NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM
                    WHERE IDGRUPMOD_FRONT = @EditGroupId AND IDMOD_FRONT = @FrontId
                      AND IDMODULO = @BackendId AND CAN_READ = 1 AND CAN_CREATE = 1
                      AND CAN_UPDATE = 1 AND CAN_DELETE = 0 AND ACTIVO = 1)
    THROW 51233, 'Projection-edit seed changed since migration; rollback stopped.', 1;

  IF (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM
      WHERE IDGRUPMOD_FRONT = @ReadGroupId AND IDMOD_FRONT = @FrontId AND IDMODULO = @BackendId) <> 1
     OR NOT EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM
                    WHERE IDGRUPMOD_FRONT = @ReadGroupId AND IDMOD_FRONT = @FrontId
                      AND IDMODULO = @BackendId AND CAN_READ = 1 AND CAN_CREATE = 0
                      AND CAN_UPDATE = 0 AND CAN_DELETE = 0 AND ACTIVO = 1)
    THROW 51234, 'Read-only group permission changed since migration; rollback stopped.', 1;

  DELETE dbo.USR_GRUPMOD_FRONT
    WHERE IDUSUARIO = @FreddyId AND IDGRUPMOD_FRONT = @EditGroupId;
  DELETE dbo.GRUPMOD_FRONT_PERM WHERE IDGRUPMOD_FRONT = @EditGroupId;
  DELETE dbo.GRUPMOD_FRONT_MOD WHERE IDGRUPMOD_FRONT = @EditGroupId;
  DELETE dbo.GRUPMOD_FRONT WHERE IDGRUPMOD_FRONT = @EditGroupId;
  DELETE dbo.GRUPMOD_FRONT_PERM
    WHERE IDGRUPMOD_FRONT = @ReadGroupId AND IDMOD_FRONT = @FrontId AND IDMODULO = @BackendId;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
