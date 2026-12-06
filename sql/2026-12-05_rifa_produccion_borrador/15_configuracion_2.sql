-- Aplicar únicamente con preflight, respaldo externo verificado y transacción controlada.
CREATE OR ALTER PROCEDURE dbo.sp_creditos_config_get @IDEMPRESA int
AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS(SELECT 1 FROM dbo.EMPRESA WHERE idempresa=@IDEMPRESA) THROW 53400,'Empresa inexistente.',1;
  SELECT e.*,d.ETIQUETA,d.SEGMENTO,d.COLUMNA_SUC FROM dbo.EMPRESA_CFG e
    JOIN dbo.DAT_CFG_DEF d ON d.CLAVE=e.CLAVE WHERE e.IDEMPRESA=@IDEMPRESA;
  SELECT s.[DESC],c.* FROM dbo.DAT_SUC s CROSS APPLY dbo.fn_creditos_config_efectiva(s.SUC) c
    WHERE s.IDEMPRESA=@IDEMPRESA ORDER BY s.SUC;
END;
