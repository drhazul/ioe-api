-- Aplicar únicamente con preflight, respaldo externo verificado y transacción controlada.
-- Crear en IOELOCAL. Requiere transacción del proceso comercial llamador.
CREATE OR ALTER PROCEDURE dbo.sp_promo_rifa_emitir
  @ID_PROM int,
  @TIPO varchar(20),
  @IDFOL_ORIGEN nvarchar(255),
  @IDFOL_EVENTO nvarchar(255),
  @IMPORTE_ELEGIBLE decimal(19,2),
  @FECHA_COMERCIAL datetime2(3)
AS
BEGIN
  SET NOCOUNT ON;
  IF DB_NAME() <> N'IOELOCAL' THROW 57001, 'Destino incorrecto', 1;
  IF @@TRANCOUNT = 0 THROW 57010, 'Se requiere transacción del proceso comercial', 1;
  IF @ID_PROM IS NULL OR @ID_PROM <= 0 OR @TIPO NOT IN ('VENTA','CREDITO') OR @TIPO IS NULL OR NULLIF(LTRIM(RTRIM(@IDFOL_ORIGEN)), '') IS NULL OR NULLIF(LTRIM(RTRIM(@IDFOL_EVENTO)), '') IS NULL OR @IMPORTE_ELEGIBLE IS NULL OR @IMPORTE_ELEGIBLE < 0 OR @FECHA_COMERCIAL IS NULL
    THROW 57011, 'Parámetros de emisión inválidos', 1;

  DECLARE @lock int, @resource nvarchar(255) = CONCAT('promo-rifa:', @ID_PROM);
  EXEC @lock = sys.sp_getapplock @Resource=@resource, @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000;
  IF @lock < 0 THROW 57012, 'No se pudo reservar consecutivo de rifa', 1;

  DECLARE @existente bigint, @oldOrigen nvarchar(255), @oldImporte decimal(19,2), @oldFecha datetime2(3);
  SELECT @existente=ID_EVENTO, @oldOrigen=IDFOL_ORIGEN, @oldImporte=IMPORTE_ELEGIBLE, @oldFecha=FECHA_COMERCIAL
  FROM dbo.PROMO_RIFA_EVENTO WITH (UPDLOCK,HOLDLOCK)
  WHERE ID_PROM=@ID_PROM AND TIPO=@TIPO AND IDFOL_EVENTO=@IDFOL_EVENTO
    AND (@TIPO<>'CREDITO' OR IDFOL_ORIGEN=@IDFOL_ORIGEN);
  IF @existente IS NOT NULL
  BEGIN
    IF @oldOrigen<>@IDFOL_ORIGEN OR @oldImporte<>@IMPORTE_ELEGIBLE OR @oldFecha<>@FECHA_COMERCIAL
      THROW 57013, 'Evento de rifa repetido con contenido diferente', 1;
    SELECT @existente AS ID_EVENTO, CAST(1 AS bit) AS REPETIDO;
    RETURN;
  END;

  DECLARE @minimo decimal(19,2), @porFolio decimal(19,2), @cantidad decimal(19,0), @idEvento bigint, @ultimo bigint, @i int=0;
  SELECT @minimo=cfg.MONTO_MINIMO, @porFolio=cfg.IMPORTE_POR_FOLIO
  FROM dbo.PROMO_RIFA_CONFIG cfg WITH (UPDLOCK,HOLDLOCK)
  JOIN dbo.PROMO_CAB c ON c.ID_PROM=cfg.ID_PROM
  WHERE cfg.ID_PROM=@ID_PROM AND cfg.HABILITADA=1
    AND UPPER(LTRIM(RTRIM(ISNULL(c.T_PROM,''))))='RIFA'
    AND c.EST IN (1,-1)
    AND (c.FCN_INI IS NULL OR CONVERT(date,c.FCN_INI)<=CONVERT(date,@FECHA_COMERCIAL))
    AND (c.FCN_TER IS NULL OR CONVERT(date,c.FCN_TER)>=CONVERT(date,@FECHA_COMERCIAL));
  IF @porFolio IS NULL THROW 57014, 'Rifa no habilitada o fuera de vigencia', 1;
  SET @cantidad = CASE WHEN @IMPORTE_ELEGIBLE < @minimo THEN 0 ELSE FLOOR(@IMPORTE_ELEGIBLE / @porFolio) END;
  IF @cantidad > 10000 THROW 57015, 'Cantidad de folios excede límite técnico', 1;

  INSERT dbo.PROMO_RIFA_EVENTO(ID_PROM,TIPO,IDFOL_ORIGEN,IDFOL_EVENTO,IMPORTE_ELEGIBLE,MONTO_MINIMO,IMPORTE_POR_FOLIO,CANTIDAD,FECHA_COMERCIAL)
  VALUES(@ID_PROM,@TIPO,@IDFOL_ORIGEN,@IDFOL_EVENTO,@IMPORTE_ELEGIBLE,@minimo,@porFolio,CONVERT(int,@cantidad),@FECHA_COMERCIAL);
  SET @idEvento=SCOPE_IDENTITY();
  IF @cantidad > 0
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.PROMO_RIFA_CONSECUTIVO WITH (UPDLOCK,HOLDLOCK) WHERE ID_PROM=@ID_PROM)
      INSERT dbo.PROMO_RIFA_CONSECUTIVO(ID_PROM,ULTIMO) VALUES(@ID_PROM,0);
    SELECT @ultimo=ULTIMO FROM dbo.PROMO_RIFA_CONSECUTIVO WITH (UPDLOCK,HOLDLOCK) WHERE ID_PROM=@ID_PROM;
    WHILE @i < @cantidad
    BEGIN
      SET @i=@i+1;
      INSERT dbo.PROMO_RIFA_FOLIO(ID_PROM,CONSECUTIVO,ID_EVENTO_EMISION) VALUES(@ID_PROM,@ultimo+@i,@idEvento);
    END;
    UPDATE dbo.PROMO_RIFA_CONSECUTIVO SET ULTIMO=@ultimo+CONVERT(bigint,@cantidad) WHERE ID_PROM=@ID_PROM;
  END;
  SELECT @idEvento AS ID_EVENTO, CAST(0 AS bit) AS REPETIDO;
END;
