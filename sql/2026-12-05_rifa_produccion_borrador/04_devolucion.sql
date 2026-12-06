-- Aplicar únicamente con preflight, respaldo externo verificado y transacción controlada.
-- Solo IOELOCAL; el llamador debe compartir transacción de devolución.
CREATE OR ALTER PROCEDURE dbo.sp_promo_rifa_devolucion
  @ID_PROM int,
  @IDFOL_ORIGEN nvarchar(255),
  @IDFOL_DEVOLUCION nvarchar(255),
  @IMPORTE_RESTANTE decimal(19,2),
  @FECHA_COMERCIAL datetime2(3)
AS
BEGIN
  SET NOCOUNT ON;
  IF DB_NAME() <> N'IOELOCAL' THROW 57001, 'Destino incorrecto', 1;
  IF @@TRANCOUNT=0 THROW 57020, 'Se requiere transacción de devolución', 1;
  IF @ID_PROM IS NULL OR @ID_PROM<=0 OR NULLIF(LTRIM(RTRIM(@IDFOL_ORIGEN)),'') IS NULL OR NULLIF(LTRIM(RTRIM(@IDFOL_DEVOLUCION)),'') IS NULL OR @IMPORTE_RESTANTE IS NULL OR @IMPORTE_RESTANTE<0 OR @FECHA_COMERCIAL IS NULL
    THROW 57021, 'Parámetros de devolución de rifa inválidos', 1;
  DECLARE @lock int, @resource nvarchar(255)=CONCAT('promo-rifa:',@ID_PROM);
  EXEC @lock=sys.sp_getapplock @Resource=@resource, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
  IF @lock<0 THROW 57022, 'No se pudo reservar promoción de rifa', 1;

  DECLARE @existing bigint,@oldOrigen nvarchar(255),@oldImporte decimal(19,2),@oldFecha datetime2(3);
  SELECT @existing=ID_EVENTO,@oldOrigen=IDFOL_ORIGEN,@oldImporte=IMPORTE_ELEGIBLE,@oldFecha=FECHA_COMERCIAL
  FROM dbo.PROMO_RIFA_EVENTO WITH (UPDLOCK,HOLDLOCK)
  WHERE ID_PROM=@ID_PROM AND TIPO='DEVOLUCION' AND IDFOL_EVENTO=@IDFOL_DEVOLUCION;
  IF @existing IS NOT NULL
  BEGIN
    IF @oldOrigen<>@IDFOL_ORIGEN OR @oldImporte<>@IMPORTE_RESTANTE OR @oldFecha<>@FECHA_COMERCIAL
      THROW 57023, 'Devolución de rifa repetida con contenido diferente', 1;
    SELECT @existing AS ID_EVENTO, CAST(1 AS bit) AS REPETIDO;
    RETURN;
  END;

  DECLARE @minimo decimal(19,2),@porFolio decimal(19,2),@activos int,@objetivo decimal(19,0),@anular int,@idEvento bigint;
  SELECT TOP 1 @minimo=MONTO_MINIMO,@porFolio=IMPORTE_POR_FOLIO
  FROM dbo.PROMO_RIFA_EVENTO WITH (UPDLOCK,HOLDLOCK)
  WHERE ID_PROM=@ID_PROM AND IDFOL_ORIGEN=@IDFOL_ORIGEN AND TIPO IN ('VENTA','CREDITO')
  ORDER BY ID_EVENTO;
  IF @porFolio IS NULL THROW 57024, 'No existe emisión de rifa para la venta', 1;
  IF EXISTS (SELECT 1 FROM dbo.PROMO_RIFA_EVENTO WHERE ID_PROM=@ID_PROM AND IDFOL_ORIGEN=@IDFOL_ORIGEN AND TIPO IN ('VENTA','CREDITO') AND (MONTO_MINIMO<>@minimo OR IMPORTE_POR_FOLIO<>@porFolio))
    THROW 57025, 'Las emisiones tienen reglas distintas; revisar antes de anular', 1;
  SELECT @activos=COUNT(*)
  FROM dbo.PROMO_RIFA_FOLIO fol WITH (UPDLOCK,HOLDLOCK)
  JOIN dbo.PROMO_RIFA_EVENTO emi ON emi.ID_EVENTO=fol.ID_EVENTO_EMISION AND emi.ID_PROM=fol.ID_PROM
  WHERE fol.ID_PROM=@ID_PROM AND emi.IDFOL_ORIGEN=@IDFOL_ORIGEN AND fol.ESTADO='ACTIVO';
  SET @objetivo=CASE WHEN @IMPORTE_RESTANTE<@minimo THEN 0 ELSE FLOOR(@IMPORTE_RESTANTE/@porFolio) END;
  SET @anular=CASE WHEN @objetivo>=@activos THEN 0 ELSE @activos-CONVERT(int,@objetivo) END;
  INSERT dbo.PROMO_RIFA_EVENTO(ID_PROM,TIPO,IDFOL_ORIGEN,IDFOL_EVENTO,IMPORTE_ELEGIBLE,MONTO_MINIMO,IMPORTE_POR_FOLIO,CANTIDAD,FECHA_COMERCIAL)
  VALUES(@ID_PROM,'DEVOLUCION',@IDFOL_ORIGEN,@IDFOL_DEVOLUCION,@IMPORTE_RESTANTE,@minimo,@porFolio,@anular,@FECHA_COMERCIAL);
  SET @idEvento=SCOPE_IDENTITY();
  ;WITH ultimos AS (
    SELECT TOP (@anular) fol.ESTADO,fol.ID_EVENTO_ANULACION
    FROM dbo.PROMO_RIFA_FOLIO fol
    JOIN dbo.PROMO_RIFA_EVENTO emi ON emi.ID_EVENTO=fol.ID_EVENTO_EMISION AND emi.ID_PROM=fol.ID_PROM
    WHERE fol.ID_PROM=@ID_PROM AND emi.IDFOL_ORIGEN=@IDFOL_ORIGEN AND fol.ESTADO='ACTIVO'
    ORDER BY fol.CONSECUTIVO DESC
  )
  UPDATE ultimos SET ESTADO='ANULADO',ID_EVENTO_ANULACION=@idEvento;
  IF @@ROWCOUNT<>@anular THROW 57026, 'Cantidad de folios anulados inconsistente', 1;
  SELECT @idEvento AS ID_EVENTO,CAST(0 AS bit) AS REPETIDO;
END;
