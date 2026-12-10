/*
  2026-12-03
  Clona para SUPDEINV la matriz operativa de DAT_JAO_ORD de INVJEF.
  Solo modifica reglas del rol Supervisor de Inventarios.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF NOT EXISTS (
  SELECT 1
  FROM dbo.ROL
  WHERE UPPER(LTRIM(RTRIM(CODIGO))) = 'SUPDEINV'
    AND ACTIVO = 1
)
  THROW 51031, 'El rol SUPDEINV no existe o esta inactivo.', 1;

IF NOT EXISTS (
  SELECT 1
  FROM dbo.DAT_JAO_ORD_FLUJO_VIS
  WHERE MODULO = N'DAT_JAO_ORD'
    AND PANEL_MODE = N'operativo'
    AND ROLE_CODE = N'INVJEF'
    AND ACTIVO = 1
)
  THROW 51032, 'No existe una matriz operativa activa para INVJEF.', 1;

INSERT dbo.DAT_JAO_ORD_FLUJO_VIS
  (MODULO, PANEL_MODE, ROLE_CODE, ESTA, SOLO_EXTERNO, ACTIVO, ORDEN, FCREG)
SELECT
  src.MODULO,
  src.PANEL_MODE,
  N'SUPDEINV',
  src.ESTA,
  src.SOLO_EXTERNO,
  src.ACTIVO,
  src.ORDEN,
  GETDATE()
FROM dbo.DAT_JAO_ORD_FLUJO_VIS src
WHERE src.MODULO = N'DAT_JAO_ORD'
  AND src.PANEL_MODE = N'operativo'
  AND src.ROLE_CODE = N'INVJEF'
  AND src.ACTIVO = 1
  AND NOT EXISTS (
    SELECT 1
    FROM dbo.DAT_JAO_ORD_FLUJO_VIS dst
    WHERE dst.MODULO = src.MODULO
      AND dst.PANEL_MODE = src.PANEL_MODE
      AND dst.ROLE_CODE = N'SUPDEINV'
      AND dst.ESTA = src.ESTA
  );

COMMIT TRANSACTION;
