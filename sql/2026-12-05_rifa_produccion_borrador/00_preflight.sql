-- SOLO LECTURA. Ejecutar inmediatamente antes de preparar cualquier aplicación.
SET NOCOUNT ON;
IF DB_NAME()<>N'IOELOCAL' OR @@SERVERNAME<>N'dd7842d7ba7e'
  THROW 57200,'Servidor o base distintos del destino aprobado',1;
IF NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=DB_ID() AND state_desc='ONLINE' AND recovery_model_desc='FULL')
  THROW 57201,'Base fuera de linea o modelo de recuperacion distinto',1;
IF OBJECT_ID('dbo.PROMO_CAB','U') IS NULL OR OBJECT_ID('dbo.PROMO_REGLA_CRITERIO','U') IS NULL
  OR OBJECT_ID('dbo.DAT_FORM','U') IS NULL OR OBJECT_ID('dbo.DAT_ART','U') IS NULL
  OR OBJECT_ID('dbo.DAT_DET_JRQ_SVR','U') IS NULL OR OBJECT_ID('dbo.PV_TICKET_LOG','U') IS NULL
  OR OBJECT_ID('dbo.PV_CTR_FOL_ASVR','U') IS NULL OR OBJECT_ID('dbo.PV_CTR_FOL_FORM','U') IS NULL
  OR OBJECT_ID('dbo.DAT_CTRL_CTAS','U') IS NULL OR OBJECT_ID('dbo.DAT_SUC','U') IS NULL
  OR OBJECT_ID('dbo.EMPRESA','U') IS NULL OR OBJECT_ID('dbo.fn_ioe_business_datetime') IS NULL
  THROW 57202,'Faltan dependencias base',1;
IF EXISTS(SELECT 1 FROM sys.objects WHERE schema_id=SCHEMA_ID('dbo') AND name IN (
  'PROMO_RIFA_CONFIG','PROMO_RIFA_FORMA','PROMO_RIFA_EVENTO','PROMO_RIFA_FOLIO',
  'PROMO_RIFA_CONSECUTIVO','PROMO_RIFA_LINEA','PROMO_RIFA_REVISION',
  'sp_promo_rifa_emitir','sp_promo_rifa_devolucion',
  'DAT_CFG_DEF','EMPRESA_CFG','EMPRESA_CFG_AUDIT','PV_CRED_FECHA_AUDIT','PV_CRED_ABONO_REL',
  'IOE_CREDITOS_RELEASE_CFG','fn_creditos_config_efectiva','sp_creditos_config_get',
  'sp_creditos_config_set','sp_creditos_config_sucursal_set','sp_ps_creditos_preparar','sp_ps_creditos_confirmar'))
  OR COL_LENGTH('dbo.PV_CTR_FOL_ASVR','FCNPGOCRED') IS NOT NULL
  OR COL_LENGTH('dbo.DAT_SUC','IDEMPRESA') IS NOT NULL OR COL_LENGTH('dbo.DAT_SUC','CRED_PAGO_PARCIAL') IS NOT NULL
  OR COL_LENGTH('dbo.DAT_SUC','CFG_VERSION') IS NOT NULL
  THROW 57203,'Esquema existente o parcial; preparar delta',1;
IF ISNULL(CONVERT(varchar(64),HASHBYTES('SHA2_256',CONVERT(varbinary(max),OBJECT_DEFINITION(OBJECT_ID('dbo.sp_ps_pago_finalize')))),2),'')
  <> '3AB11EA5DD9796E6FEDBE07E99A7A79C566776061CDC9D4B3B8BF93B6CCFB144'
  THROW 57204,'Definicion productiva del cierre cambio; volver a comparar',1;
IF ISNULL(CONVERT(varchar(64),HASHBYTES('SHA2_256',CONVERT(varbinary(max),OBJECT_DEFINITION(OBJECT_ID('dbo.trg_pv_ctr_fol_asvr_homologacion')))),2),'')
  <> '98FE8BB3872BCC21600A7950E359B203461B68A650523332657160DC0159AACA'
  THROW 57208,'Trigger de folios cambio; revisar actualizacion de fecha',1;
IF NOT EXISTS(SELECT 1 FROM dbo.EMPRESA WHERE idempresa=1 AND razon_social=N'IOE BUSINESS')
  OR (SELECT COUNT(*) FROM dbo.EMPRESA)<>1
  THROW 57205,'Empresa productiva cambio; revisar asignacion',1;
DECLARE @suc table(SUC nvarchar(10) PRIMARY KEY);
INSERT @suc VALUES('000'),('DF01'),('DF02'),('DF03'),('DF04'),('DF05'),('DF06'),('DF10'),('DF14'),('DF16'),('DF24'),('OM01');
IF EXISTS(SELECT SUC FROM dbo.DAT_SUC EXCEPT SELECT SUC FROM @suc)
  OR EXISTS(SELECT SUC FROM @suc EXCEPT SELECT SUC FROM dbo.DAT_SUC)
  THROW 57206,'Lista productiva de sucursales cambio; revisar asignacion',1;
IF NOT EXISTS(SELECT 1 FROM dbo.DAT_CMOV WHERE RELACION='CR' AND TIPO='ABONO' AND CMOV=601)
  OR NOT EXISTS(SELECT 1 FROM dbo.DAT_CMOV WHERE RELACION='CR' AND TIPO='CARGO' AND CMOV=602)
  OR NOT EXISTS(SELECT 1 FROM dbo.DAT_CAT_CTAS WHERE RELACION='CR' AND CTA='101001002')
  OR EXISTS(SELECT 1 FROM dbo.DAT_CAT_CTAS WHERE RELACION='CR' AND (CTA IS NULL OR CTA<>'101001002'))
  THROW 57207,'Mapeo contable de credito distinto; revisar',1;
SELECT @@SERVERNAME SERVIDOR,DB_NAME() BASE, SYSUTCDATETIME() CORTE_UTC,
  (SELECT COUNT(*) FROM dbo.DAT_SUC) SUCURSALES,
  (SELECT COUNT(*) FROM dbo.EMPRESA) EMPRESAS,
  CONVERT(varchar(64),HASHBYTES('SHA2_256',CONVERT(varbinary(max),OBJECT_DEFINITION(OBJECT_ID('dbo.sp_ps_pago_finalize')))),2) HASH_CIERRE;
