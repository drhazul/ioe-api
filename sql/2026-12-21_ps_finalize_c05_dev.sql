CREATE OR ALTER PROCEDURE dbo.sp_ps_pago_finalize
  @IDFOL NVARCHAR(255),
  @FORMAS_JSON NVARCHAR(MAX),
  @USER NVARCHAR(255) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  DECLARE @startedTran BIT = 0;
  DECLARE @idfolNorm NVARCHAR(255) = LTRIM(RTRIM(ISNULL(@IDFOL, '')));
  DECLARE @idfolActual NVARCHAR(255);
  DECLARE @idfolInicial NVARCHAR(255);
  DECLARE @idfolVisibleNuevo NVARCHAR(255);
  DECLARE @preIdfolActual NVARCHAR(255);
  DECLARE @preIdfolInicial NVARCHAR(255);
  DECLARE @preTraActual NVARCHAR(255);
  DECLARE @preOrigenAut VARCHAR(2);
  DECLARE @preSucDb NVARCHAR(20);
  DECLARE @preOpvDb NVARCHAR(255);
  DECLARE @preClien FLOAT;
  DECLARE @preEstado NVARCHAR(40);
  DECLARE @candidateRequestId INT;
  DECLARE @mutexCurrent NVARCHAR(255);
  DECLARE @mutexInitial NVARCHAR(255);
  DECLARE @mutexExists BIT = 0;
  DECLARE @folioConsecNuevo INT = NULL;
  DECLARE @traActual NVARCHAR(255);
  DECLARE @traVisibleNuevo NVARCHAR(255);
  DECLARE @origenAut VARCHAR(2);
  DECLARE @tipoVisibleFinal VARCHAR(2);
  DECLARE @folioActualUpper NVARCHAR(255);
  DECLARE @formasJsonNorm NVARCHAR(MAX) = LTRIM(RTRIM(ISNULL(@FORMAS_JSON, '')));
  DECLARE @userNorm NVARCHAR(255) = NULLIF(LTRIM(RTRIM(ISNULL(@USER, ''))), '');
  DECLARE @instanteUtc DATETIME2(7) = SYSUTCDATETIME();
  DECLARE @fechaProceso DATETIME = CONVERT(DATETIME,@instanteUtc AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)');
  DECLARE @fechaProcesoDate DATE = CONVERT(DATE,@fechaProceso);
  DECLARE @sucDb NVARCHAR(20);
  DECLARE @opvDb NVARCHAR(255);
  DECLARE @clien FLOAT;
  DECLARE @estado NVARCHAR(40);
  DECLARE @serviceType CHAR(2);
  DECLARE @isCashOut BIT = 0;
  DECLARE @hasNonCashForm BIT = 0;
  DECLARE @total DECIMAL(18, 4);
  DECLARE @sumPagos DECIMAL(18, 4);
  DECLARE @cambio DECIMAL(18, 4) = 0;
  DECLARE @cambioPendiente DECIMAL(18, 4) = 0;
  DECLARE @epsilon DECIMAL(18, 6) = 0.0001;
  DECLARE @efectivoCambioAsignado BIT = 0;
  DECLARE @folFormTable NVARCHAR(128) = NULL;
  DECLARE @folFormObjId INT = NULL;
  DECLARE @hasIDF BIT = 0;
  DECLARE @idfIsIdentity BIT = 0;
  DECLARE @hasFCN BIT = 0;
  DECLARE @hasIMPA BIT = 0;
  DECLARE @hasIMPC BIT = 0;
  DECLARE @hasIMPD BIT = 0;
  DECLARE @hasAUT BIT = 0;
  DECLARE @hasESTA BIT = 0;
  DECLARE @hasESTAF BIT = 0;
  DECLARE @sql NVARCHAR(MAX);
  DECLARE @execIdf NVARCHAR(255);
  DECLARE @formaForm NVARCHAR(40);
  DECLARE @formaImpp DECIMAL(18, 4);
  DECLARE @formaAut NVARCHAR(255);
  DECLARE @impc DECIMAL(18, 4); DECLARE @impd DECIMAL(18, 4);
  DECLARE @ctrlObjId INT = NULL;
  DECLARE @ctrlHasCTA BIT = 0;
  DECLARE @ctrlHasCLIENT BIT = 0;
  DECLARE @ctrlHasCMOV BIT = 0;
  DECLARE @ctrlHasCLSD BIT = 0;
  DECLARE @ctrlHasIMPT BIT = 0;
  DECLARE @ctrlHasNDOC BIT = 0;
  DECLARE @ctrlHasIDFOL BIT = 0;
  DECLARE @ctrlHasSUC BIT = 0;
  DECLARE @ctrlHasOPV BIT = 0;
  DECLARE @ctrlHasIDOPV BIT = 0;
  DECLARE @ctrlHasTIPO BIT = 0;
  DECLARE @ctrlHasRTXT BIT = 0;
  DECLARE @ctrlHasFCND BIT = 0;
  DECLARE @ctrlHasFCN BIT = 0;
  DECLARE @ctrlHasFCNR BIT = 0;
  DECLARE @ctrlHasFECHA BIT = 0;
  DECLARE @ctrlClassCol NVARCHAR(10) = NULL;
  DECLARE @datCmovObjId INT = OBJECT_ID('dbo.DAT_CMOV');
  DECLARE @datCmovHasRelacion BIT = 0;
  DECLARE @datCmovHasCmov BIT = 0;
  DECLARE @datCmovHasTipo BIT = 0;
  DECLARE @lineTipps NVARCHAR(10);
  DECLARE @lineOrd NVARCHAR(255);
  DECLARE @lineTotal DECIMAL(18, 4);
  DECLARE @movClass INT;
  DECLARE @cta NVARCHAR(255);
  DECLARE @lineImpt DECIMAL(18, 4);
  DECLARE @lineIdFol NVARCHAR(255);
  DECLARE @rtxt NVARCHAR(255);
  DECLARE @ndoc NVARCHAR(255);
  DECLARE @opvAudit NVARCHAR(255);
  DECLARE @movErr NVARCHAR(255);
  DECLARE @mutexInputs dbo.PS_FOLIO_MUTEX_INPUT;
  DECLARE @mutexResult TABLE (REQUEST_ID INT PRIMARY KEY, IDFOL_CURRENT NVARCHAR(255), IDFOL_INITIAL NVARCHAR(255), EXISTIA BIT);
  DECLARE @preOrders TABLE (REQUEST_ID INT IDENTITY(2,1) PRIMARY KEY, IDFOL_INPUT NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL UNIQUE);
  DECLARE @postOrders TABLE (IDFOL_INPUT NVARCHAR(255) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY);
  DECLARE @creditoContexto nvarchar(max)=N'[]',@creditoMovJson nvarchar(max)=N'[]';
  DECLARE @creditoMov table(NDOC nvarchar(255) PRIMARY KEY,IDFOL nvarchar(255),IMPORTE decimal(19,4));
  DECLARE @c05Habilitado bit=0,@c05CreditosJson nvarchar(max),@c05Payload nvarchar(max),@c05Evento uniqueidentifier,
    @c05FechaPagoCredito datetime2(3);

  DECLARE @FORMAS TABLE (
    ROW_ID INT IDENTITY(1,1) PRIMARY KEY,
    FORM NVARCHAR(40) NOT NULL,
    IMPP DECIMAL(18,4) NOT NULL,
    AUT NVARCHAR(255) NULL
  );

  DECLARE @LINES TABLE (
    ROW_ID INT IDENTITY(1,1) PRIMARY KEY,
    UPC NVARCHAR(10) NOT NULL,
    ORD NVARCHAR(255) NULL,
    LINE_TOTAL DECIMAL(18,4) NOT NULL
  );

  IF @idfolNorm = ''
    THROW 57120, 'IDFOL es requerido', 1;

  IF @formasJsonNorm = ''
    THROW 57121, 'FORMAS_JSON es requerido', 1;

  INSERT INTO @FORMAS (FORM, IMPP, AUT)
  SELECT
    UPPER(LTRIM(RTRIM(ISNULL(j.FORM, '')))) AS FORM,
    TRY_CONVERT(DECIMAL(18,4), j.IMPP) AS IMPP,
    NULLIF(LTRIM(RTRIM(ISNULL(j.AUT, ''))), '') AS AUT
  FROM OPENJSON(@formasJsonNorm)
  WITH (
    FORM NVARCHAR(40) '$.form',
    IMPP NVARCHAR(64) '$.impp',
    AUT NVARCHAR(255) '$.aut'
  ) j;

  IF NOT EXISTS (SELECT 1 FROM @FORMAS)
    THROW 57122, 'Debe enviar al menos una forma de pago', 1;

  IF EXISTS (
    SELECT 1
    FROM @FORMAS
    WHERE FORM = ''
      OR IMPP IS NULL
      OR IMPP <= 0
  )
    THROW 57123, 'Las formas enviadas no son válidas', 1;

  IF EXISTS (
    SELECT 1
    FROM @FORMAS
    WHERE FORM IN ('TARJETA', 'CHEQUE', 'TRANSFERENCIA', 'DEPOSITO 3RO')
      AND (AUT IS NULL OR AUT = '')
  )
    THROW 57124, 'Las formas no efectivo requieren autorización/referencia', 1;

  SET @hasNonCashForm = CASE WHEN EXISTS (SELECT 1 FROM @FORMAS WHERE FORM <> 'EFECTIVO') THEN 1 ELSE 0 END;

  BEGIN TRY
    IF @@TRANCOUNT = 0
    BEGIN
      SET @startedTran = 1;
      BEGIN TRANSACTION;
    END;

    SELECT TOP 1
      @idfolActual = LTRIM(RTRIM(ISNULL(IDFOL, ''))),
      @idfolInicial = ISNULL(NULLIF(LTRIM(RTRIM(ISNULL(IDFOLINICIAL, ''))), ''), LTRIM(RTRIM(ISNULL(IDFOL, '')))),
      @traActual = LTRIM(RTRIM(ISNULL(TRA, ''))),
      @origenAut = CASE
        WHEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, '')))) IN ('CA', 'VF')
          THEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, ''))))
        WHEN UPPER(LTRIM(RTRIM(ISNULL(AUT, '')))) IN ('DVF', 'VF')
          THEN 'VF'
        ELSE 'CA'
      END,
      @sucDb = LTRIM(RTRIM(ISNULL(SUC, ''))),
      @opvDb = LTRIM(RTRIM(ISNULL(OPV, ''))),
      @clien = TRY_CONVERT(FLOAT, CLIEN),
      @estado = UPPER(LTRIM(RTRIM(ISNULL(ESTA, ''))))
    FROM dbo.PV_CTR_FOL_ASVR WITH (NOLOCK)
    WHERE IDFOL_MUTEX_KEY = UPPER(@idfolNorm) COLLATE Latin1_General_100_BIN2;

    IF ISNULL(@idfolActual, '') = ''
    BEGIN
      SELECT TOP 1
        @idfolActual = LTRIM(RTRIM(ISNULL(IDFOL, ''))),
        @idfolInicial = ISNULL(NULLIF(LTRIM(RTRIM(ISNULL(IDFOLINICIAL, ''))), ''), LTRIM(RTRIM(ISNULL(IDFOL, '')))),
        @traActual = LTRIM(RTRIM(ISNULL(TRA, ''))),
        @origenAut = CASE
          WHEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, '')))) IN ('CA', 'VF')
            THEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, ''))))
          WHEN UPPER(LTRIM(RTRIM(ISNULL(AUT, '')))) IN ('DVF', 'VF')
            THEN 'VF'
          ELSE 'CA'
        END,
        @sucDb = LTRIM(RTRIM(ISNULL(SUC, ''))),
        @opvDb = LTRIM(RTRIM(ISNULL(OPV, ''))),
        @clien = TRY_CONVERT(FLOAT, CLIEN),
        @estado = UPPER(LTRIM(RTRIM(ISNULL(ESTA, ''))))
      FROM dbo.PV_CTR_FOL_ASVR WITH (NOLOCK)
      WHERE IDFOLINICIAL_MUTEX_KEY = UPPER(@idfolNorm) COLLATE Latin1_General_100_BIN2;
    END;

    IF ISNULL(@idfolActual, '') = ''
      THROW 57125, 'El folio PS no existe', 1;

    SET @preIdfolActual = @idfolActual;
    SET @preIdfolInicial = @idfolInicial;
    SET @preTraActual = @traActual;
    SET @preOrigenAut = @origenAut;
    SET @preSucDb = @sucDb;
    SET @preOpvDb = @opvDb;
    SET @preClien = @clien;
    SET @preEstado = @estado;

    INSERT INTO @preOrders (IDFOL_INPUT)
    SELECT DISTINCT UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD)))) COLLATE Latin1_General_100_BIN2
    FROM dbo.PV_TICKET_LOG WITH (NOLOCK)
    WHERE IDFOL = @preIdfolActual
      AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD))), '') IS NOT NULL;

    SET @idfolNorm = @preIdfolActual;
    IF ISNULL(@idfolInicial, '') = ''
      SET @idfolInicial = @idfolActual;
    SET @tipoVisibleFinal = CASE
      WHEN UPPER(ISNULL(@origenAut, 'CA')) = 'VF'
        OR (UPPER(ISNULL(@origenAut, 'CA')) = 'CA' AND @hasNonCashForm = 1)
        THEN 'VF'
      ELSE 'CA'
    END;
    SET @folioActualUpper = UPPER(@idfolActual);
    SET @idfolVisibleNuevo = @idfolActual;
    SET @traVisibleNuevo = NULLIF(@traActual, '');

    IF CHARINDEX('-' + @tipoVisibleFinal + '-', @folioActualUpper) = 0
    BEGIN
      EXEC dbo.sp_pv_next_visible_folio
        @SUC = @sucDb,
        @TIPO_FOLIO = @tipoVisibleFinal,
        @FECHA = @fechaProcesoDate,
        @IDFOL_OUT = @idfolVisibleNuevo OUTPUT,
        @CONSEC_OUT = @folioConsecNuevo OUTPUT;

      IF ISNULL(LTRIM(RTRIM(@idfolVisibleNuevo)), '') = ''
        THROW 57135, 'No se pudo generar folio visible final para PS', 1;

      SET @traVisibleNuevo = CONVERT(NVARCHAR(255), @folioConsecNuevo);
    END;

    INSERT INTO @mutexInputs (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
    VALUES (1, LTRIM(RTRIM(ISNULL(@IDFOL, ''))), 0, NULL);
    INSERT INTO @mutexInputs (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
    SELECT REQUEST_ID, IDFOL_INPUT, 1, NULL FROM @preOrders;

    IF UPPER(ISNULL(@idfolVisibleNuevo, '')) <> UPPER(ISNULL(@preIdfolActual, ''))
    BEGIN
      SELECT @candidateRequestId = ISNULL(MAX(REQUEST_ID), 1) + 1 FROM @preOrders;
      INSERT INTO @mutexInputs (REQUEST_ID, IDFOL_INPUT, ALLOW_CREATE, IDFOLINICIAL_NUEVO)
      VALUES (@candidateRequestId, @idfolVisibleNuevo, 1, @idfolVisibleNuevo);
    END;

    INSERT INTO @mutexResult (REQUEST_ID, IDFOL_CURRENT, IDFOL_INITIAL, EXISTIA)
    EXEC dbo.sp_ps_folio_mutex_acquire_set @INPUTS = @mutexInputs;

    SELECT
      @idfolActual = IDFOL_CURRENT,
      @idfolInicial = IDFOL_INITIAL,
      @mutexExists = EXISTIA
    FROM @mutexResult
    WHERE REQUEST_ID = 1;
    IF @mutexExists <> 1 OR NULLIF(LTRIM(RTRIM(@idfolActual)), '') IS NULL
      THROW 57506, N'No existe folio PS para el identificador solicitado.', 1;

    IF @candidateRequestId IS NOT NULL
       AND EXISTS (SELECT 1 FROM @mutexResult WHERE REQUEST_ID = @candidateRequestId AND EXISTIA = 1)
      THROW 57508, N'El folio visible candidato ya existe o es alias.', 1;

    SELECT TOP 1
      @idfolActual = LTRIM(RTRIM(ISNULL(IDFOL, ''))),
      @idfolInicial = ISNULL(NULLIF(LTRIM(RTRIM(ISNULL(IDFOLINICIAL, ''))), ''), LTRIM(RTRIM(ISNULL(IDFOL, '')))),
      @traActual = LTRIM(RTRIM(ISNULL(TRA, ''))),
      @origenAut = CASE
        WHEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, '')))) IN ('CA', 'VF')
          THEN UPPER(LTRIM(RTRIM(ISNULL(ORIGEN_AUT, ''))))
        WHEN UPPER(LTRIM(RTRIM(ISNULL(AUT, '')))) IN ('DVF', 'VF')
          THEN 'VF'
        ELSE 'CA'
      END,
      @sucDb = LTRIM(RTRIM(ISNULL(SUC, ''))),
      @opvDb = LTRIM(RTRIM(ISNULL(OPV, ''))),
      @clien = TRY_CONVERT(FLOAT, CLIEN),
      @estado = UPPER(LTRIM(RTRIM(ISNULL(ESTA, ''))))
    FROM dbo.PV_CTR_FOL_ASVR WITH (UPDLOCK, HOLDLOCK)
    WHERE IDFOL = @idfolActual;

    IF ISNULL(@idfolActual, '') = ''
       OR UPPER(ISNULL(@idfolActual, '')) <> UPPER(ISNULL(@preIdfolActual, ''))
       OR UPPER(ISNULL(@idfolInicial, '')) <> UPPER(ISNULL(@preIdfolInicial, ''))
       OR ISNULL(@traActual, '') <> ISNULL(@preTraActual, '')
       OR ISNULL(@origenAut, '') <> ISNULL(@preOrigenAut, '')
       OR ISNULL(@sucDb, '') <> ISNULL(@preSucDb, '')
       OR ISNULL(@opvDb, '') <> ISNULL(@preOpvDb, '')
       OR ISNULL(@clien, -1) <> ISNULL(@preClien, -1)
       OR ISNULL(@estado, '') <> ISNULL(@preEstado, '')
      THROW 57507, N'Cambiaron datos del folio PS durante mutex; reintente el pago.', 1;

    INSERT INTO @postOrders (IDFOL_INPUT)
    SELECT DISTINCT UPPER(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD)))) COLLATE Latin1_General_100_BIN2
    FROM dbo.PV_TICKET_LOG WITH (UPDLOCK, HOLDLOCK)
    WHERE IDFOL = @idfolNorm
      AND NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(255), ORD))), '') IS NOT NULL;

    IF EXISTS (SELECT IDFOL_INPUT FROM @preOrders EXCEPT SELECT IDFOL_INPUT FROM @postOrders)
       OR EXISTS (SELECT IDFOL_INPUT FROM @postOrders EXCEPT SELECT IDFOL_INPUT FROM @preOrders)
      THROW 57507, N'Cambiaron referencias del ticket durante mutex; reintente el pago.', 1;

    IF @estado IN ('PAGADO','CERRADO_PS','TRANSMITIR','C','ANULADO','ANULADA','CANCELADO')
      THROW 57126,'El folio ya esta concretado o anulado; no puede repetirse.',1;

    IF NOT EXISTS (SELECT 1 FROM dbo.PV_TICKET_LOG WHERE IDFOL = @idfolNorm)
      THROW 57127, 'El ticket no contiene renglones', 1;

    IF EXISTS (
      SELECT 1
      FROM dbo.PV_TICKET_LOG
      WHERE IDFOL = @idfolNorm
        AND (LTRIM(RTRIM(ISNULL(ORD, ''))) = '' OR TRY_CONVERT(DECIMAL(18,4), PVTA) IS NULL)
    )
      THROW 57128, 'Todas las líneas del ticket deben tener referencia y PVTA capturado', 1;

    SELECT TOP 1 @serviceType = UPPER(LTRIM(RTRIM(ISNULL(UPC, ''))))
    FROM dbo.PV_TICKET_LOG
    WHERE IDFOL = @idfolNorm;

    IF @serviceType IN ('DG', 'DC')
      SET @isCashOut = 1;

    SELECT @total = ROUND(SUM(
      ISNULL(TRY_CONVERT(DECIMAL(18,4), PVTA), 0) *
      ISNULL(NULLIF(TRY_CONVERT(DECIMAL(18,4), CTD), 0), 1)
    ), 4)
    FROM dbo.PV_TICKET_LOG
    WHERE IDFOL = @idfolNorm;

    IF @total IS NULL OR @total <= 0
      THROW 57129, 'El total del ticket no es válido', 1;

    SELECT @sumPagos = ROUND(SUM(IMPP), 4)
    FROM @FORMAS;

    IF @sumPagos IS NULL OR @sumPagos <= 0
      THROW 57130, 'El total de formas de pago no es válido', 1;

    IF @sumPagos + @epsilon < @total
      THROW 57131, 'El importe de formas no cubre el total del ticket', 1;

    IF @sumPagos > @total + @epsilon
       AND NOT EXISTS (SELECT 1 FROM @FORMAS WHERE FORM = 'EFECTIVO')
      THROW 57132, 'Solo EFECTIVO puede exceder el total para generar cambio', 1;

    EXEC dbo.sp_ps_creditos_preparar @IDFOL_PS=@idfolNorm,@CLIENT=@clien,@SUC_COBRO=@sucDb,@CONTEXTO=@creditoContexto OUTPUT;

    IF OBJECT_ID('dbo.PV_CTR_FOL_FORM', 'U') IS NOT NULL
      SET @folFormTable = N'dbo.PV_CTR_FOL_FORM';
    ELSE IF OBJECT_ID('dbo.PV_CTR_FOL_FORM_SVR', 'U') IS NOT NULL
      SET @folFormTable = N'dbo.PV_CTR_FOL_FORM_SVR';
    ELSE
      THROW 57133, 'No existe tabla de formas de pago (PV_CTR_FOL_FORM/PV_CTR_FOL_FORM_SVR)', 1;

    SET @folFormObjId = OBJECT_ID(@folFormTable);

    SELECT
      @hasIDF = MAX(CASE WHEN UPPER(name) = 'IDF' THEN 1 ELSE 0 END),
      @hasFCN = MAX(CASE WHEN UPPER(name) = 'FCN' THEN 1 ELSE 0 END),
      @hasIMPA = MAX(CASE WHEN UPPER(name) = 'IMPA' THEN 1 ELSE 0 END),
      @hasIMPC = MAX(CASE WHEN UPPER(name) = 'IMPC' THEN 1 ELSE 0 END),
      @hasIMPD = MAX(CASE WHEN UPPER(name) = 'IMPD' THEN 1 ELSE 0 END),
      @hasAUT = MAX(CASE WHEN UPPER(name) = 'AUT' THEN 1 ELSE 0 END),
      @hasESTA = MAX(CASE WHEN UPPER(name) = 'ESTA' THEN 1 ELSE 0 END),
      @hasESTAF = MAX(CASE WHEN UPPER(name) = 'ESTAF' THEN 1 ELSE 0 END)
    FROM sys.columns
    WHERE object_id = @folFormObjId;

    IF @hasIDF = 1
      SET @idfIsIdentity = CASE WHEN COLUMNPROPERTY(@folFormObjId, 'IDF', 'IsIdentity') = 1 THEN 1 ELSE 0 END;

    SET @sql = N'DELETE FROM ' + @folFormTable + N' WHERE IDFOL = @pIDFOL;';
    EXEC sys.sp_executesql
      @sql,
      N'@pIDFOL NVARCHAR(255)',
      @pIDFOL = @idfolNorm;

    SET @cambio = CASE WHEN @sumPagos > @total THEN ROUND(@sumPagos - @total, 4) ELSE 0 END;
    SET @cambioPendiente = @cambio;

    DECLARE forma_cursor CURSOR LOCAL FAST_FORWARD FOR
      SELECT FORM, IMPP, AUT
      FROM @FORMAS
      ORDER BY ROW_ID;

    OPEN forma_cursor;
    FETCH NEXT FROM forma_cursor INTO @formaForm, @formaImpp, @formaAut;
    WHILE @@FETCH_STATUS = 0
    BEGIN
      SET @impc = 0;
      IF @cambioPendiente > 0 AND @efectivoCambioAsignado = 0 AND @formaForm = 'EFECTIVO'
      BEGIN
        SET @impc = @cambioPendiente;
        SET @cambioPendiente = 0;
        SET @efectivoCambioAsignado = 1;
      END;

      SET @impd = ROUND(@formaImpp - @impc, 4); SET @execIdf = CONVERT(NVARCHAR(255), NEWID());

      SET @sql = N'INSERT INTO ' + @folFormTable + N' (' +
        CASE WHEN @hasIDF = 1 AND @idfIsIdentity = 0 THEN N'IDF, ' ELSE N'' END +
        N'IDFOL' +
        CASE WHEN @hasFCN = 1 THEN N', FCN' ELSE N'' END +
        N', FORM' +
        CASE WHEN @hasIMPA = 1 THEN N', IMPA' ELSE N'' END +
        N', IMPP' +
        CASE WHEN @hasIMPC = 1 THEN N', IMPC' ELSE N'' END +
        CASE WHEN @hasIMPD = 1 THEN N', IMPD' ELSE N'' END +
        CASE WHEN @hasAUT = 1 THEN N', AUT' ELSE N'' END +
        CASE WHEN @hasESTA = 1 THEN N', ESTA' ELSE N'' END +
        CASE WHEN @hasESTAF = 1 THEN N', ESTAF' ELSE N'' END +
        N') VALUES (' +
        CASE WHEN @hasIDF = 1 AND @idfIsIdentity = 0 THEN N'@pIDF, ' ELSE N'' END +
        N'@pIDFOL' +
        CASE WHEN @hasFCN = 1 THEN N', @pNOW' ELSE N'' END +
        N', @pFORM' +
        CASE WHEN @hasIMPA = 1 THEN N', NULL' ELSE N'' END +
        N', @pIMPP' +
        CASE WHEN @hasIMPC = 1 THEN N', @pIMPC' ELSE N'' END +
        CASE WHEN @hasIMPD = 1 THEN N', @pIMPD' ELSE N'' END +
        CASE WHEN @hasAUT = 1 THEN N', @pAUT' ELSE N'' END +
        CASE WHEN @hasESTA = 1 THEN N', NULL' ELSE N'' END +
        CASE WHEN @hasESTAF = 1 THEN N', NULL' ELSE N'' END +
        N');';

      EXEC sys.sp_executesql
        @sql,
        N'@pIDF NVARCHAR(255), @pIDFOL NVARCHAR(255), @pNOW DATETIME, @pFORM NVARCHAR(40), @pIMPP DECIMAL(18,4), @pIMPC DECIMAL(18,4), @pIMPD DECIMAL(18,4), @pAUT NVARCHAR(255)',
        @pIDF = @execIdf,
        @pIDFOL = @idfolVisibleNuevo,
        @pNOW = @fechaProceso,
        @pFORM = @formaForm,
        @pIMPP = @formaImpp,
        @pIMPC = @impc,
        @pIMPD = @impd,
        @pAUT = @formaAut;

      FETCH NEXT FROM forma_cursor INTO @formaForm, @formaImpp, @formaAut;
    END;
    CLOSE forma_cursor;
    DEALLOCATE forma_cursor;

    SET @ctrlObjId = OBJECT_ID('dbo.DAT_CTRL_CTAS');
    IF @ctrlObjId IS NOT NULL
    BEGIN
      SELECT
        @ctrlHasCTA = MAX(CASE WHEN UPPER(name) = 'CTA' THEN 1 ELSE 0 END),
        @ctrlHasCLIENT = MAX(CASE WHEN UPPER(name) = 'CLIENT' THEN 1 ELSE 0 END),
        @ctrlHasCMOV = MAX(CASE WHEN UPPER(name) = 'CMOV' THEN 1 ELSE 0 END),
        @ctrlHasCLSD = MAX(CASE WHEN UPPER(name) = 'CLSD' THEN 1 ELSE 0 END),
        @ctrlHasIMPT = MAX(CASE WHEN UPPER(name) = 'IMPT' THEN 1 ELSE 0 END),
        @ctrlHasNDOC = MAX(CASE WHEN UPPER(name) = 'NDOC' THEN 1 ELSE 0 END),
        @ctrlHasIDFOL = MAX(CASE WHEN UPPER(name) = 'IDFOL' THEN 1 ELSE 0 END),
        @ctrlHasSUC = MAX(CASE WHEN UPPER(name) = 'SUC' THEN 1 ELSE 0 END),
        @ctrlHasOPV = MAX(CASE WHEN UPPER(name) = 'OPV' THEN 1 ELSE 0 END),
        @ctrlHasIDOPV = MAX(CASE WHEN UPPER(name) = 'IDOPV' THEN 1 ELSE 0 END),
        @ctrlHasTIPO = MAX(CASE WHEN UPPER(name) = 'TIPO' THEN 1 ELSE 0 END),
        @ctrlHasRTXT = MAX(CASE WHEN UPPER(name) = 'RTXT' THEN 1 ELSE 0 END),
        @ctrlHasFCND = MAX(CASE WHEN UPPER(name) = 'FCND' THEN 1 ELSE 0 END),
        @ctrlHasFCN = MAX(CASE WHEN UPPER(name) = 'FCN' THEN 1 ELSE 0 END),
        @ctrlHasFCNR = MAX(CASE WHEN UPPER(name) = 'FCNR' THEN 1 ELSE 0 END),
        @ctrlHasFECHA = MAX(CASE WHEN UPPER(name) = 'FECHA' THEN 1 ELSE 0 END)
      FROM sys.columns
      WHERE object_id = @ctrlObjId;

      SET @ctrlClassCol = CASE
        WHEN @ctrlHasCMOV = 1 THEN 'CMOV'
        WHEN @ctrlHasCLSD = 1 THEN 'CLSD'
        ELSE NULL
      END;

      IF @datCmovObjId IS NOT NULL
      BEGIN
        SELECT
          @datCmovHasRelacion = MAX(CASE WHEN UPPER(name) = 'RELACION' THEN 1 ELSE 0 END),
          @datCmovHasCmov = MAX(CASE WHEN UPPER(name) = 'CMOV' THEN 1 ELSE 0 END),
          @datCmovHasTipo = MAX(CASE WHEN UPPER(name) = 'TIPO' THEN 1 ELSE 0 END)
        FROM sys.columns
        WHERE object_id = @datCmovObjId;
      END

      IF @ctrlHasCTA = 1 AND @ctrlHasCLIENT = 1 AND @ctrlHasIMPT = 1 AND @ctrlHasIDFOL = 1 AND @ctrlClassCol IS NOT NULL
      BEGIN
        INSERT INTO @LINES (UPC, ORD, LINE_TOTAL)
        SELECT
          UPPER(LTRIM(RTRIM(ISNULL(UPC, '')))) AS UPC,
          LTRIM(RTRIM(ISNULL(ORD, ''))) AS ORD,
          ROUND(
            ISNULL(TRY_CONVERT(DECIMAL(18,4), PVTA), 0)
            * ISNULL(NULLIF(TRY_CONVERT(DECIMAL(18,4), CTD), 0), 1),
            4
          ) AS LINE_TOTAL
        FROM dbo.PV_TICKET_LOG
        WHERE IDFOL = @idfolNorm;

        DECLARE line_cursor CURSOR LOCAL FAST_FORWARD FOR
          SELECT UPC, ORD, LINE_TOTAL
          FROM @LINES
          ORDER BY ROW_ID;

        OPEN line_cursor;
        FETCH NEXT FROM line_cursor INTO @lineTipps, @lineOrd, @lineTotal;
        WHILE @@FETCH_STATUS = 0
        BEGIN
          SET @movClass = NULL;
          SET @cta = NULL;
          SET @lineImpt = ABS(ISNULL(@lineTotal, 0));
          SET @lineIdFol = @idfolVisibleNuevo;
          SET @rtxt = 'Abono a cliente ticket ' + @idfolVisibleNuevo;

          IF @datCmovObjId IS NOT NULL
             AND @datCmovHasRelacion = 1
             AND @datCmovHasCmov = 1
          BEGIN
            IF @datCmovHasTipo = 1
            BEGIN
              SELECT TOP 1 @movClass = TRY_CONVERT(INT, CMOV)
              FROM dbo.DAT_CMOV
              WHERE UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))) = @lineTipps
                AND UPPER(LTRIM(RTRIM(ISNULL(TIPO, '')))) = 'ABONO'
              ORDER BY CMOV;
            END
            ELSE
            BEGIN
              SELECT TOP 1 @movClass = TRY_CONVERT(INT, CMOV)
              FROM dbo.DAT_CMOV
              WHERE UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))) = @lineTipps
              ORDER BY CMOV;
            END
          END
          ELSE
          BEGIN
            IF @lineTipps = 'DG'
            BEGIN
              IF OBJECT_ID('dbo.DAT_CMOV_C', 'U') IS NOT NULL
                 AND COL_LENGTH('dbo.DAT_CMOV_C', 'RELACION') IS NOT NULL
                 AND COL_LENGTH('dbo.DAT_CMOV_C', 'CMOV') IS NOT NULL
              BEGIN
                SELECT TOP 1 @movClass = TRY_CONVERT(INT, CMOV)
                FROM dbo.DAT_CMOV_C
                WHERE UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))) = @lineTipps;
              END
            END
            ELSE
            BEGIN
              IF OBJECT_ID('dbo.DAT_CMOV_A', 'U') IS NOT NULL
                 AND COL_LENGTH('dbo.DAT_CMOV_A', 'RELACION') IS NOT NULL
                 AND COL_LENGTH('dbo.DAT_CMOV_A', 'CMOV') IS NOT NULL
              BEGIN
                SELECT TOP 1 @movClass = TRY_CONVERT(INT, CMOV)
                FROM dbo.DAT_CMOV_A
                WHERE UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))) = @lineTipps;
              END
            END
          END;

          IF @lineTipps = 'DG'
          BEGIN
            SET @lineImpt = -ABS(ISNULL(@lineTotal, 0));
            SET @lineIdFol = @idfolVisibleNuevo;
            SET @rtxt = LTRIM(RTRIM(ISNULL(@lineOrd, ''))) + ' ticket ' + @idfolVisibleNuevo;
          END
          ELSE IF @lineTipps = 'DC'
          BEGIN
            SET @lineImpt = ABS(ISNULL(@lineTotal, 0));
            SET @lineIdFol = @idfolVisibleNuevo;
            SET @rtxt = LTRIM(RTRIM(ISNULL(@lineOrd, ''))) + ' ticket ' + @idfolVisibleNuevo;
          END
          ELSE
          BEGIN
            SET @lineImpt = ABS(ISNULL(@lineTotal, 0));
            SET @lineIdFol = CASE
              WHEN LTRIM(RTRIM(ISNULL(@lineOrd, ''))) = '' THEN @idfolVisibleNuevo
              ELSE @lineOrd
            END;
            SET @rtxt = 'Abono a cliente ticket ' + @idfolVisibleNuevo;
          END;

          IF @movClass IS NULL
          BEGIN
            SET @movErr = N'No se encontró CLSD (CMOV) para RELACION '
              + ISNULL(@lineTipps, N'')
              + N' con TIPO=ABONO.';
            THROW 57134, @movErr, 1;
          END;

          IF OBJECT_ID('dbo.DAT_CAT_CTAS', 'U') IS NOT NULL
             AND COL_LENGTH('dbo.DAT_CAT_CTAS', 'CTA') IS NOT NULL
             AND COL_LENGTH('dbo.DAT_CAT_CTAS', 'RELACION') IS NOT NULL
          BEGIN
            SELECT TOP 1
              @cta = LTRIM(RTRIM(ISNULL(CTA, '')))
            FROM dbo.DAT_CAT_CTAS
            WHERE UPPER(LTRIM(RTRIM(ISNULL(RELACION, '')))) = @lineTipps
              AND (
                COL_LENGTH('dbo.DAT_CAT_CTAS', 'SUC') IS NULL
                OR UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) = UPPER(ISNULL(@sucDb, ''))
                OR LTRIM(RTRIM(ISNULL(SUC, ''))) = ''
              )
            ORDER BY CASE
              WHEN COL_LENGTH('dbo.DAT_CAT_CTAS', 'SUC') IS NULL THEN 0
              WHEN UPPER(LTRIM(RTRIM(ISNULL(SUC, '')))) = UPPER(ISNULL(@sucDb, '')) THEN 0
              ELSE 1
            END;
          END;

          IF @cta IS NOT NULL AND LTRIM(RTRIM(@cta)) <> ''
          BEGIN
            SET @ndoc = CONCAT(
              'PS',
              CONVERT(VARCHAR(8), @fechaProceso, 112),
              REPLACE(CONVERT(VARCHAR(8), @fechaProceso, 108), ':', ''),
              RIGHT(REPLACE(CONVERT(VARCHAR(36), NEWID()), '-', ''), 6)
            );
            SET @opvAudit = COALESCE(@userNorm, @opvDb);

            SET @sql = N'
              INSERT INTO dbo.DAT_CTRL_CTAS (
                CTA,
                CLIENT,
                ' + @ctrlClassCol + N',
                IMPT' +
                CASE WHEN @ctrlHasNDOC = 1 THEN N', NDOC' ELSE N'' END +
                N', IDFOL' +
                CASE WHEN @ctrlHasSUC = 1 THEN N', SUC' ELSE N'' END +
                CASE WHEN @ctrlHasOPV = 1 THEN N', OPV' ELSE N'' END +
                CASE WHEN @ctrlHasIDOPV = 1 THEN N', IDOPV' ELSE N'' END +
                CASE WHEN @ctrlHasTIPO = 1 THEN N', TIPO' ELSE N'' END +
                CASE WHEN @ctrlHasRTXT = 1 THEN N', RTXT' ELSE N'' END +
                CASE WHEN @ctrlHasFCND = 1 THEN N', FCND' ELSE N'' END +
                CASE WHEN @ctrlHasFCN = 1 THEN N', FCN' ELSE N'' END +
                CASE WHEN @ctrlHasFCNR = 1 THEN N', FCNR' ELSE N'' END +
                CASE WHEN @ctrlHasFECHA = 1 THEN N', FECHA' ELSE N'' END + N'
              )
              VALUES (
                @pCTA,
                @pCLIENT,
                @pCLSD,
                @pIMPT' +
                CASE WHEN @ctrlHasNDOC = 1 THEN N', @pNDOC' ELSE N'' END +
                N', @pIDFOL' +
                CASE WHEN @ctrlHasSUC = 1 THEN N', @pSUC' ELSE N'' END +
                CASE WHEN @ctrlHasOPV = 1 THEN N', @pOPV' ELSE N'' END +
                CASE WHEN @ctrlHasIDOPV = 1 THEN N', @pOPV' ELSE N'' END +
                CASE WHEN @ctrlHasTIPO = 1 THEN N', @pTIPO' ELSE N'' END +
                CASE WHEN @ctrlHasRTXT = 1 THEN N', @pRTXT' ELSE N'' END +
                CASE WHEN @ctrlHasFCND = 1 THEN N', @pNOW' ELSE N'' END +
                CASE WHEN @ctrlHasFCN = 1 THEN N', @pNOW' ELSE N'' END +
                CASE WHEN @ctrlHasFCNR = 1 THEN N', @pNOW' ELSE N'' END +
                CASE WHEN @ctrlHasFECHA = 1 THEN N', @pNOW' ELSE N'' END + N'
              );';

            EXEC sys.sp_executesql
              @sql,
              N'@pCTA NVARCHAR(255), @pCLIENT FLOAT, @pCLSD INT, @pIMPT DECIMAL(18,4), @pNDOC NVARCHAR(255), @pIDFOL NVARCHAR(255), @pSUC NVARCHAR(20), @pOPV NVARCHAR(255), @pTIPO NVARCHAR(10), @pRTXT NVARCHAR(255), @pNOW DATETIME',
              @pCTA = @cta,
              @pCLIENT = @clien,
              @pCLSD = @movClass,
              @pIMPT = @lineImpt,
              @pNDOC = @ndoc,
              @pIDFOL = @lineIdFol,
              @pSUC = @sucDb,
              @pOPV = @opvAudit,
              @pTIPO = @lineTipps,
              @pRTXT = @rtxt,
              @pNOW = @fechaProceso;
            IF @lineTipps='CR'
              INSERT @creditoMov(NDOC,IDFOL,IMPORTE) VALUES(@ndoc,@lineIdFol,@lineImpt);
          END;

          FETCH NEXT FROM line_cursor INTO @lineTipps, @lineOrd, @lineTotal;
        END;
        CLOSE line_cursor;
        DEALLOCATE line_cursor;
      END;
    END;

    IF UPPER(ISNULL(@idfolVisibleNuevo, '')) <> UPPER(ISNULL(@idfolNorm, ''))
    BEGIN
      UPDATE dbo.PV_TICKET_LOG
      SET IDFOL = @idfolVisibleNuevo
      WHERE IDFOL = @idfolNorm;
    END;

    UPDATE dbo.PV_CTR_FOL_ASVR
    SET
      IDFOL = @idfolVisibleNuevo,
      TRA = COALESCE(NULLIF(@traVisibleNuevo, ''), TRA),
      ESTA = 'PAGADO',
      IMPT = CASE WHEN @isCashOut = 1 THEN (@total * -1) ELSE @total END,
      IMPP = @sumPagos,
      FPGO = 'FINALIZADO',
      FCNM = @fechaProceso,
      OPVM = COALESCE(@userNorm, OPVM),
      IDFOLINICIAL = ISNULL(NULLIF(LTRIM(RTRIM(IDFOLINICIAL)), ''), @idfolInicial),
      ORIGEN_AUT = @tipoVisibleFinal
    WHERE IDFOL = @idfolNorm;

    SET @creditoMovJson=(SELECT NDOC,IDFOL,IMPORTE FROM @creditoMov ORDER BY NDOC FOR JSON PATH);
    EXEC dbo.sp_ps_creditos_confirmar @IDFOL_PS=@idfolVisibleNuevo,@CONTEXTO=@creditoContexto,
      @MOVIMIENTOS=@creditoMovJson,@FECHA_PAGO=@fechaProceso,@ACTOR=@userNorm;
    /* IOE-ODOO-PS-CREDIT-BEGIN */
    /* Captura de cobro VF apagada por compuerta; conserva relación fuente y formas netas. */
    IF EXISTS (SELECT 1 FROM @creditoMov)
       AND OBJECT_ID('dbo.IOE_ODOO_CONTAB_CONFIG','U') IS NOT NULL
    BEGIN
      IF OBJECT_ID('dbo.sp_ioe_odoocontab_capture_vf_credit_settled','P') IS NULL
        THROW 51182, 'No existe capturador Outbox de liquidacion CxC VF.', 1;
      DECLARE @clienteIdOdooContab NVARCHAR(64)=CONVERT(NVARCHAR(64),@clien);
      EXEC dbo.sp_ioe_odoocontab_capture_vf_credit_settled
        @SUC=@sucDb,
        @FOLIO_INICIAL=@idfolInicial,
        @FOLIO_FINAL=@idfolVisibleNuevo,
        @FECHA_COMERCIAL=@fechaProcesoDate,
        @CLIENTE_ID=@clienteIdOdooContab;
    END
    /* IOE-ODOO-PS-CREDIT-END */



    /* C05: evento durable sólo por primera liquidación completa de crédito CA.
       No calcula puntos; IOE Business resuelve meta, tasa, lote y movimiento. */
    IF OBJECT_ID('dbo.IOE_LEALTAD_C03_CONFIG','U') IS NOT NULL
       AND OBJECT_ID('dbo.IOE_LEALTAD_C03_OUTBOX','U') IS NOT NULL
       AND OBJECT_ID('dbo.PV_CRED_FECHA_AUDIT','U') IS NOT NULL
    BEGIN
      EXEC sys.sp_executesql N'SELECT @activo=HABILITADO FROM dbo.IOE_LEALTAD_C03_CONFIG WITH (HOLDLOCK) WHERE ID=1',
        N'@activo bit OUTPUT', @activo=@c05Habilitado OUTPUT;
      IF @c05Habilitado=1 AND EXISTS(SELECT 1 FROM @creditoMov)
      BEGIN
        SELECT @c05CreditosJson=(
          SELECT a.IDFOL AS folioCredito,
            'CA' AS tipo,
            CONVERT(varchar(10),p.FCN,23) AS fechaVenta,
            CONVERT(varchar(40),CONVERT(decimal(18,2),ABS(p.IMPT))) AS totalVenta,
            CONVERT(varchar(40),CONVERT(decimal(18,2),m.IMPORTE)) AS importeLiquidado
          FROM (
            SELECT DISTINCT IDFOL
            FROM dbo.PV_CRED_FECHA_AUDIT WITH (HOLDLOCK)
            WHERE IDFOL_PS=@idfolVisibleNuevo AND FECHA_ANTES IS NULL
          ) a
          INNER JOIN dbo.PV_CTR_FOL_ASVR p WITH (HOLDLOCK) ON p.IDFOL=a.IDFOL
          INNER JOIN (
            SELECT IDFOL,SUM(IMPORTE) AS IMPORTE
            FROM @creditoMov
            GROUP BY IDFOL
          ) m ON m.IDFOL=a.IDFOL
          WHERE UPPER(LTRIM(RTRIM(ISNULL(p.ORIGEN_AUT,''))))='CA'
            AND TRY_CONVERT(float,p.CLIEN)=@clien
            AND EXISTS (
              SELECT 1 FROM dbo.PV_CTR_FOL_FORM f WITH (HOLDLOCK)
              WHERE f.IDFOL=p.IDFOL
                AND UPPER(LTRIM(RTRIM(ISNULL(f.FORM,''))))='CREDITO'
                AND TRY_CONVERT(decimal(19,4),f.IMPP)>0
            )
            AND (
              SELECT SUM(CONVERT(decimal(19,4),d.IMPT))
              FROM dbo.DAT_CTRL_CTAS d WITH (HOLDLOCK)
              WHERE d.IDFOL=p.IDFOL AND d.CLIENT=@clien AND d.CTA='101001002'
            )=0
          ORDER BY a.IDFOL
          FOR JSON PATH
        );

        IF ISJSON(@c05CreditosJson)=1 AND @c05CreditosJson<>N'[]'
        BEGIN
          SELECT @c05FechaPagoCredito=MIN(CONVERT(datetime2(3),p.FCNPGOCRED))
          FROM OPENJSON(@c05CreditosJson) WITH (folioCredito nvarchar(255) '$.folioCredito') c
          INNER JOIN dbo.PV_CTR_FOL_ASVR p WITH (HOLDLOCK) ON p.IDFOL=c.folioCredito;
          IF @c05FechaPagoCredito IS NULL
             OR EXISTS(
               SELECT 1
               FROM OPENJSON(@c05CreditosJson) WITH (folioCredito nvarchar(255) '$.folioCredito') c
               INNER JOIN dbo.PV_CTR_FOL_ASVR p WITH (HOLDLOCK) ON p.IDFOL=c.folioCredito
               WHERE p.FCNPGOCRED IS NULL
                  OR CONVERT(datetime2(3),p.FCNPGOCRED)<>@c05FechaPagoCredito
             )
            THROW 57142,'C05: FCNPGOCRED ausente o inconsistente entre creditos liquidados',1;
        END;

        IF ISJSON(@c05CreditosJson)=1 AND @c05CreditosJson<>N'[]'
        BEGIN
          IF LEN(@sucDb)>30 THROW 57140,'C05: sucursal excede longitud admitida',1;
          SET @c05Payload=(
            SELECT 1 AS version,'CREDITO_LIQUIDADO' AS evento,'CA' AS tipo,
              @idfolVisibleNuevo AS folio,@idfolInicial AS folioInicial,
              @sucDb AS sucursal,@clien AS clienteId,
              CONVERT(varchar(10),CONVERT(date,@fechaProceso),23) AS fechaComercial,
              CONVERT(varchar(23),@c05FechaPagoCredito,126) AS FCNPGOCRED,
              CONVERT(varchar(23),CONVERT(datetime2(3),@instanteUtc),126)+'Z' AS fechaEventoUtc,
              CAST(0 AS bit) AS requiereFactura,
              CONVERT(varchar(40),CONVERT(decimal(18,2),@total)) AS total,
              JSON_QUERY((
                SELECT FORM AS tipo,
                  CONVERT(varchar(40),CONVERT(decimal(18,2),
                    CASE WHEN FORM='EFECTIVO' AND ROW_ID=(SELECT MIN(ROW_ID) FROM @FORMAS WHERE FORM='EFECTIVO')
                      THEN IMPP-@cambio ELSE IMPP END)) AS importe
                FROM @FORMAS ORDER BY ROW_ID FOR JSON PATH
              )) AS formas,
              JSON_QUERY(@c05CreditosJson) AS creditosLiquidados
            FOR JSON PATH,WITHOUT_ARRAY_WRAPPER
          );

          IF EXISTS (
            SELECT 1 FROM dbo.IOE_LEALTAD_C03_OUTBOX WITH (UPDLOCK,HOLDLOCK)
            WHERE SUC=@sucDb AND IDFOL_INICIAL=@idfolInicial
              AND (IDFOL_FINAL<>@idfolVisibleNuevo OR PAYLOAD<>@c05Payload)
          )
            THROW 57141,'C05: existe evento Outbox distinto para el folio inicial',1;

          IF NOT EXISTS (
            SELECT 1 FROM dbo.IOE_LEALTAD_C03_OUTBOX WITH (UPDLOCK,HOLDLOCK)
            WHERE SUC=@sucDb AND IDFOL_INICIAL=@idfolInicial
          )
          BEGIN
            SET @c05Evento=NEWID();
            EXEC sys.sp_executesql N'INSERT dbo.IOE_LEALTAD_C03_OUTBOX (EVENTO_ID,IDFOL_INICIAL,IDFOL_FINAL,SUC,PAYLOAD) VALUES (@e,@i,@f,@s,@p)',
              N'@e uniqueidentifier,@i nvarchar(255),@f nvarchar(255),@s nvarchar(30),@p nvarchar(max)',
              @e=@c05Evento,@i=@idfolInicial,@f=@idfolVisibleNuevo,@s=@sucDb,@p=@c05Payload;
          END
        END
      END
    END;

    IF @startedTran = 1 AND @@TRANCOUNT > 0
      COMMIT TRANSACTION;

    SELECT
      @idfolVisibleNuevo AS IDFOL,
      'PAGADO' AS ESTA,
      @total AS TOTAL,
      @sumPagos AS PAGADO,
      @cambio AS CAMBIO;
  END TRY
  BEGIN CATCH
    IF CURSOR_STATUS('local', 'forma_cursor') >= -1
    BEGIN
      CLOSE forma_cursor;
      DEALLOCATE forma_cursor;
    END

    IF CURSOR_STATUS('local', 'line_cursor') >= -1
    BEGIN
      CLOSE line_cursor;
      DEALLOCATE line_cursor;
    END

    IF @startedTran = 1 AND @@TRANCOUNT > 0
      ROLLBACK TRANSACTION;
    THROW;
  END CATCH
END;