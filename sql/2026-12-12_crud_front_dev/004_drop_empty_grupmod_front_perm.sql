SET XACT_ABORT ON;
BEGIN TRY
  IF OBJECT_ID(N'tempdb..#CRUD_FRONT_DEV_ROLLBACK_AUTH') IS NULL
    THROW 51249, 'Schema rollback requires runner authorization.', 1;
  IF (SELECT COUNT(*) FROM #CRUD_FRONT_DEV_ROLLBACK_AUTH) <> 1
     OR EXISTS (SELECT 1 FROM #CRUD_FRONT_DEV_ROLLBACK_AUTH
                WHERE table_created_by_apply <> 1
                   OR group_created_by_apply <> 1
                   OR read_permission_created_by_apply <> 1
                   OR edit_group_id <= 0)
    THROW 51248, 'Schema rollback runner authorization is invalid.', 1;

  BEGIN TRANSACTION;

  IF DB_NAME() <> N'IOEDESARROLLO' OR @@SERVERNAME <> N'dd7842d7ba7e'
    THROW 51240, 'Refusing schema rollback outside verified IOEDESARROLLO.', 1;

  DECLARE @ExpectedEditGroupId int;
  SELECT @ExpectedEditGroupId = edit_group_id FROM #CRUD_FRONT_DEV_ROLLBACK_AUTH;
  IF EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT
             WHERE IDGRUPMOD_FRONT = @ExpectedEditGroupId
                OR NOMBRE = N'VENTAS - EDICIÓN DE PROYECCIONES')
    THROW 51242, 'Projection-edit group still exists; inspect before dropping the table.', 1;

  IF OBJECT_ID(N'dbo.GRUPMOD_FRONT_PERM', N'U') IS NOT NULL
  BEGIN
    IF EXISTS (SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM)
      THROW 51241, 'GRUPMOD_FRONT_PERM still contains permissions; inspect and migrate before dropping.', 1;
    DROP TABLE dbo.GRUPMOD_FRONT_PERM;
  END;

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
