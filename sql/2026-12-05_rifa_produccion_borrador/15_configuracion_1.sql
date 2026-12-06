-- Aplicar únicamente con preflight, respaldo externo verificado y transacción controlada.
/* Integracion inicial para IOELOCAL. Ejecutar batches GO individualmente.
   Permisos HTTP y UI quedan para integracion de aplicacion; no se otorgan GRANT.
*/
CREATE OR ALTER FUNCTION dbo.fn_creditos_config_efectiva(@SUC nvarchar(10))
RETURNS TABLE AS RETURN
  SELECT s.SUC,s.IDEMPRESA,e.MODO,e.VALOR_BIT VALOR_EMPRESA,s.CRED_PAGO_PARCIAL VALOR_SUCURSAL,
    CONVERT(bit,CASE WHEN e.MODO='EMPRESA' THEN e.VALOR_BIT ELSE COALESCE(s.CRED_PAGO_PARCIAL,e.VALOR_BIT) END) PERMITIR_PARCIAL,
    e.VERSION VERSION_EMPRESA,s.CFG_VERSION VERSION_SUCURSAL
  FROM dbo.DAT_SUC s JOIN dbo.EMPRESA_CFG e ON e.IDEMPRESA=s.IDEMPRESA
  WHERE s.SUC=@SUC AND e.CLAVE='CRED_PERMITIR_PARCIALIDADES';
