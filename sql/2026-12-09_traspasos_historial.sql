SET XACT_ABORT ON;
GO

IF OBJECT_ID('dbo.TRASPASO_HIST', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.TRASPASO_HIST
  (
    ID BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TRASPASO_HIST PRIMARY KEY,
    FCND DATETIME2(0) NOT NULL CONSTRAINT DF_TRASPASO_HIST_FCND DEFAULT (SYSDATETIME()),
    ALMACEN NVARCHAR(200) NOT NULL,
    DESCRIPCION NVARCHAR(500) NOT NULL
  );

  CREATE INDEX IX_TRASPASO_HIST_FCND_ID
    ON dbo.TRASPASO_HIST (FCND DESC, ID DESC);
END;
GO

-- Reconstruye las altas con la fecha real del documento y contabilizaciones
-- cuya fecha se conserva en la cabecera. Otros cambios de estatus antiguos no
-- guardaban fecha propia, así que no se les asigna una fecha histórica inventada.
-- Corrige texto de una primera ejecución con codificación de consola incompatible.
UPDATE dbo.TRASPASO_HIST
SET ALMACEN = REPLACE(
                  REPLACE(ALMACEN, NCHAR(194) + NCHAR(183), NCHAR(183)),
                  NCHAR(226) + NCHAR(8224) + NCHAR(8217), NCHAR(8594)),
    DESCRIPCION = REPLACE(DESCRIPCION, NCHAR(195) + NCHAR(179), NCHAR(243))
WHERE ALMACEN LIKE N'%' + NCHAR(194) + NCHAR(183) + N'%'
   OR ALMACEN LIKE N'%' + NCHAR(226) + NCHAR(8224) + NCHAR(8217) + N'%'
   OR DESCRIPCION LIKE N'%' + NCHAR(195) + NCHAR(179) + N'%';
GO

UPDATE hst
SET DESCRIPCION = CONCAT('Se cre', NCHAR(243), ' correctamente la solicitud de traspaso ', h.DOC, '.')
FROM dbo.TRASPASO_HIST hst
INNER JOIN dbo.TRASPASO_CTRL_DOCPRE h ON hst.FCND = h.FCND
WHERE hst.DESCRIPCION IN (
  CONCAT('Se cre', NCHAR(243), ' la solicitud de traspaso ', h.DOC, '.'),
  CONCAT('Solicitud de traspaso ', h.DOC, ' creada.')
);

UPDATE hst
SET DESCRIPCION = CONCAT('El traspaso ', h.DOC,
                          ' fue contabilizado y actualiz', NCHAR(243), ' las existencias de origen y destino.')
FROM dbo.TRASPASO_HIST hst
INNER JOIN dbo.TRASPASO_CTRL_DOCPRE h ON hst.FCND = h.FCNC
WHERE UPPER(LTRIM(RTRIM(h.ESTATUS))) = 'COMPLETADO'
  AND hst.DESCRIPCION IN (
    CONCAT('Se contabiliz', NCHAR(243), ' el documento ', h.DOC,
           ' (evento hist', NCHAR(243), 'rico recuperado).'),
    CONCAT('Traspaso ', h.DOC,
           ' contabilizado; existencias actualizadas en ambos almacenes.')
  );
GO

INSERT INTO dbo.TRASPASO_HIST (FCND, ALMACEN, DESCRIPCION)
SELECT h.FCND,
       CONCAT(LTRIM(RTRIM(ISNULL(h.SUC_SAL, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_SAL)),
              ' ', NCHAR(8594), ' ', LTRIM(RTRIM(ISNULL(h.SUC_ENT, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_ENT))),
       CONCAT('Se cre', NCHAR(243), ' correctamente la solicitud de traspaso ', LTRIM(RTRIM(h.DOC)), '.')
FROM dbo.TRASPASO_CTRL_DOCPRE h
WHERE NOT EXISTS (
  SELECT 1 FROM dbo.TRASPASO_HIST x
  WHERE x.DESCRIPCION = CONCAT('Se cre', NCHAR(243), ' correctamente la solicitud de traspaso ', LTRIM(RTRIM(h.DOC)), '.')
);
GO

INSERT INTO dbo.TRASPASO_HIST (FCND, ALMACEN, DESCRIPCION)
SELECT h.FCNC,
       CONCAT(LTRIM(RTRIM(ISNULL(h.SUC_SAL, ''))), NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_SAL)),
              NCHAR(8594), ' ', LTRIM(RTRIM(ISNULL(h.SUC_ENT, ''))), NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_ENT))),
       CONCAT('El traspaso ', LTRIM(RTRIM(h.DOC)),
              ' fue contabilizado y actualiz', NCHAR(243), ' las existencias de origen y destino.')
FROM dbo.TRASPASO_CTRL_DOCPRE h
WHERE UPPER(LTRIM(RTRIM(h.ESTATUS))) = 'COMPLETADO'
  AND h.FCNC IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM dbo.TRASPASO_HIST x
    WHERE x.DESCRIPCION = CONCAT('El traspaso ', LTRIM(RTRIM(h.DOC)),
                                 ' fue contabilizado y actualiz', NCHAR(243), ' las existencias de origen y destino.')
  );
UPDATE x
SET DESCRIPCION = CASE
      WHEN x.DESCRIPCION LIKE 'Solicitud de traspaso % liberada.'
        THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue liberada para su preparaci', NCHAR(243), 'n.')
      WHEN x.DESCRIPCION LIKE 'Traspaso % enviado al almac_n destino.'
        THEN CONCAT('El traspaso ', h.DOC, ' fue enviado al almac', NCHAR(233), 'n de destino.')
      WHEN x.DESCRIPCION LIKE 'Solicitud de traspaso % cancelada.'
        THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue cancelada.')
      WHEN x.DESCRIPCION LIKE 'Solicitud de traspaso % rechazada.'
        THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue rechazada.')
    END,
    ALMACEN = CONCAT(LTRIM(RTRIM(ISNULL(h.SUC_SAL, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_SAL)),
                     ' ', NCHAR(8594), ' ', LTRIM(RTRIM(ISNULL(h.SUC_ENT, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_ENT)))
FROM dbo.TRASPASO_HIST x
INNER JOIN dbo.TRASPASO_CTRL_DOCPRE h
  ON x.DESCRIPCION LIKE '%' + LTRIM(RTRIM(h.DOC)) + '%'
 AND x.FCND >= h.FCND
WHERE x.DESCRIPCION LIKE 'Solicitud de traspaso % liberada.'
   OR x.DESCRIPCION LIKE 'Traspaso % enviado al almac_n destino.'
   OR x.DESCRIPCION LIKE 'Solicitud de traspaso % cancelada.'
   OR x.DESCRIPCION LIKE 'Solicitud de traspaso % rechazada.';
GO

UPDATE x
SET ALMACEN = CONCAT(LTRIM(RTRIM(ISNULL(h.SUC_SAL, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_SAL)),
                     ' ', NCHAR(8594), ' ', LTRIM(RTRIM(ISNULL(h.SUC_ENT, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_ENT)))
FROM dbo.TRASPASO_HIST x
INNER JOIN dbo.TRASPASO_CTRL_DOCPRE h
  ON x.DESCRIPCION LIKE '%' + LTRIM(RTRIM(h.DOC)) + '%'
 AND x.FCND >= h.FCND;
GO

-- Recupera liberaciones/envíos anteriores desde AUDIT_LOG cuando pertenecen
-- a la versión actual del documento; no mezcla folios reutilizados tras reiniciar el contador.
;WITH AuditRaw AS (
  SELECT a.IDLOG, a.FCNR,
         JSON_VALUE(a.METADATA_JSON, '$.url') AS URL,
         UPPER(JSON_VALUE(a.METADATA_JSON, '$.body.estatus')) AS ESTATUS
  FROM dbo.AUDIT_LOG a
  WHERE a.MODULO = 'traspasos-almacenes'
    AND a.ACTION = 'PATCH'
    AND JSON_VALUE(a.METADATA_JSON, '$.method') = 'PATCH'
    AND JSON_VALUE(a.METADATA_JSON, '$.url') LIKE '/traspasos-almacenes/%/estatus'
), AuditEvents AS (
  SELECT IDLOG, FCNR, ESTATUS,
         CASE WHEN CHARINDEX('/estatus', URL) > 0
              THEN SUBSTRING(URL, LEN('/traspasos-almacenes/') + 1,
                             CHARINDEX('/estatus', URL) - LEN('/traspasos-almacenes/') - 1)
              ELSE NULL END AS DOC
  FROM AuditRaw
)
INSERT INTO dbo.TRASPASO_HIST (FCND, ALMACEN, DESCRIPCION)
SELECT a.FCNR,
       CONCAT(LTRIM(RTRIM(ISNULL(h.SUC_SAL, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_SAL)),
              ' ', NCHAR(8594), ' ', LTRIM(RTRIM(ISNULL(h.SUC_ENT, ''))), ' ', NCHAR(183), ' ', LTRIM(RTRIM(h.ALM_ENT))),
       CASE a.ESTATUS
         WHEN 'LIBERADO' THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue liberada para su preparaci', NCHAR(243), 'n.')
         WHEN 'ENVIADO' THEN CONCAT('El traspaso ', h.DOC, ' fue enviado al almac', NCHAR(233), 'n de destino.')
         WHEN 'CANCELADO' THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue cancelada.')
         WHEN 'RECHAZADO' THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue rechazada.')
       END
FROM AuditEvents a
INNER JOIN dbo.TRASPASO_CTRL_DOCPRE h ON h.DOC = a.DOC
WHERE a.ESTATUS IN ('LIBERADO', 'ENVIADO', 'CANCELADO', 'RECHAZADO')
  AND a.FCNR >= h.FCND
  AND NOT EXISTS (
    SELECT 1 FROM dbo.TRASPASO_HIST x
    WHERE x.FCND = a.FCNR
      AND x.DESCRIPCION = CASE a.ESTATUS
        WHEN 'LIBERADO' THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue liberada para su preparaci', NCHAR(243), 'n.')
        WHEN 'ENVIADO' THEN CONCAT('El traspaso ', h.DOC, ' fue enviado al almac', NCHAR(233), 'n de destino.')
        WHEN 'CANCELADO' THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue cancelada.')
        WHEN 'RECHAZADO' THEN CONCAT('La solicitud de traspaso ', h.DOC, ' fue rechazada.')
      END
  );
GO
