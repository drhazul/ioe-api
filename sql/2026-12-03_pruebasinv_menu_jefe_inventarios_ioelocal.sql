/*
  Corrige el menu de pruebasinv en IOELOCAL.
  Desactiva solo su asignacion individual de grupo para que herede el menu
  completo del rol invjef (JEFE INV), que coincide con IOEDESARROLLO.
*/
IF DB_NAME() <> N'IOELOCAL'
  THROW 59240, 'Este ajuste solo se permite en IOELOCAL.', 1;

SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRY
  BEGIN TRANSACTION;

  DECLARE @userId INT;
  DECLARE @roleId INT;
  DECLARE @groupId INT;

  SELECT @userId = u.IDUSUARIO, @roleId = r.IDROL
  FROM dbo.USUARIO u
  JOIN dbo.ROL r ON r.IDROL = u.IDROL
  WHERE UPPER(LTRIM(RTRIM(u.USERNAME))) = N'PRUEBASINV'
    AND LOWER(LTRIM(RTRIM(r.CODIGO))) = N'invjef'
    AND UPPER(LTRIM(RTRIM(r.NOMBRE))) = N'JEFE DE INVENTARIOS';

  IF @userId IS NULL OR @roleId IS NULL
    THROW 59241, 'pruebasinv no tiene el rol invjef esperado en IOELOCAL.', 1;

  SELECT @groupId = g.IDGRUPMOD_FRONT
  FROM dbo.USR_GRUPMOD_FRONT ug
  JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = ug.IDGRUPMOD_FRONT
  WHERE ug.IDUSUARIO = @userId
    AND ug.ACTIVO = 1
    AND UPPER(LTRIM(RTRIM(g.NOMBRE))) =
        N'ENCSUC_DF01_CONSULTAS_CAT_MB51_MB52';

  IF @groupId IS NULL
    THROW 59242, 'No se encontro la asignacion individual activa esperada.', 1;

  IF NOT EXISTS (
    SELECT 1
    FROM dbo.ROL_GRUPMOD_FRONT rg
    JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT = rg.IDGRUPMOD_FRONT
    JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT = g.IDGRUPMOD_FRONT
    JOIN dbo.MOD_FRONT m ON m.IDMOD_FRONT = gm.IDMOD_FRONT
    WHERE rg.IDROL = @roleId
      AND rg.ACTIVO = 1
      AND g.ACTIVO = 1
      AND m.ACTIVO = 1
      AND UPPER(LTRIM(RTRIM(g.NOMBRE))) = N'JEFE INV'
      AND UPPER(LTRIM(RTRIM(m.CODIGO))) = N'DAT_JAO_ORD'
  )
    THROW 59243, 'El grupo de rol JEFE INV no contiene DAT_JAO_ORD activo.', 1;

  UPDATE dbo.USR_GRUPMOD_FRONT
  SET ACTIVO = 0
  WHERE IDUSUARIO = @userId
    AND IDGRUPMOD_FRONT = @groupId
    AND ACTIVO = 1;

  COMMIT TRANSACTION;

  SELECT N'IOELOCAL' AS BASE, N'PRUEBASINV' AS USUARIO,
         N'INVJEF' AS ROL, @groupId AS GRUPO_INDIVIDUAL_DESACTIVADO;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
