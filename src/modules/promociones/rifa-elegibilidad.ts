/** Lectura de criterios de rifa. No modifica precio, reglas ni folios. */
export const CONSULTAR_RENGLONES_RIFA = `
SELECT c.ID_PROM, r.ID, r.IDFOL,
       neto.CTD_RESTANTE AS CTD,
       r.CTDDF,
       r.PVTA,
       CONVERT(money, CASE
         WHEN neto.CTD_RESTANTE > 0
           THEN ROUND(r.PVTAT * neto.CTD_RESTANTE / NULLIF(r.CTD, 0), 2)
         ELSE r.PVTAT
       END) AS PVTAT,
       ISNULL(relaciones.CONTRAS_INVALIDOS, 0) AS CONTRAS_INVALIDOS,
       c.FCN_INI, c.FCN_TER, c.F_PGO, cfg.TODAS_FORMAS
FROM dbo.PV_TICKET_LOG AS r
JOIN dbo.PV_CTR_FOL_ASVR AS f ON f.IDFOL = r.IDFOL
CROSS JOIN dbo.PROMO_CAB AS c
JOIN dbo.PROMO_RIFA_CONFIG AS cfg WITH (HOLDLOCK) ON cfg.ID_PROM = c.ID_PROM AND cfg.HABILITADA = 1
OUTER APPLY (
  SELECT TOP 1 a.DEPA, a.SUBD, a.CLAS, a.SCLA, a.SCLA2
  FROM dbo.DAT_ART AS a
  WHERE (LTRIM(RTRIM(ISNULL(a.ART, ''))) = LTRIM(RTRIM(ISNULL(r.ART, '')))
      OR (LTRIM(RTRIM(ISNULL(r.UPC, ''))) <> '' AND LTRIM(RTRIM(ISNULL(a.UPC, ''))) = LTRIM(RTRIM(ISNULL(r.UPC, '')))))
    AND (LTRIM(RTRIM(ISNULL(a.SUC, ''))) = LTRIM(RTRIM(ISNULL(f.SUC, ''))) OR LTRIM(RTRIM(ISNULL(a.SUC, ''))) = '')
  ORDER BY CASE WHEN LTRIM(RTRIM(ISNULL(a.SUC, ''))) = LTRIM(RTRIM(ISNULL(f.SUC, ''))) THEN 0 ELSE 1 END
) AS a
OUTER APPLY (
  SELECT TOP 1 j.GUIA FROM dbo.DAT_DET_JRQ_SVR AS j
  WHERE (LTRIM(RTRIM(ISNULL(j.ART, ''))) = LTRIM(RTRIM(ISNULL(r.ART, '')))
      OR (LTRIM(RTRIM(ISNULL(r.UPC, ''))) <> '' AND LTRIM(RTRIM(ISNULL(j.UPC, ''))) = LTRIM(RTRIM(ISNULL(r.UPC, '')))))
    AND (LTRIM(RTRIM(ISNULL(j.SUC, ''))) = LTRIM(RTRIM(ISNULL(f.SUC, ''))) OR LTRIM(RTRIM(ISNULL(j.SUC, ''))) = '')
  ORDER BY CASE WHEN LTRIM(RTRIM(ISNULL(j.SUC, ''))) = LTRIM(RTRIM(ISNULL(f.SUC, ''))) THEN 0 ELSE 1 END
) AS j
OUTER APPLY (
  SELECT SUM(CONVERT(decimal(19,4), contra.CTD)) AS CTD_CANCELADA
  FROM dbo.PV_TICKET_LOG AS contra
  CROSS APPLY (
    SELECT RIGHT(
      LTRIM(RTRIM(ISNULL(contra.TICKET_REL, ''))),
      CASE
        WHEN CHARINDEX('|', REVERSE(LTRIM(RTRIM(ISNULL(contra.TICKET_REL, ''))))) > 0
          THEN CHARINDEX('|', REVERSE(LTRIM(RTRIM(ISNULL(contra.TICKET_REL, ''))))) - 1
        ELSE 0
      END
    ) AS ID_POSITIVO
  ) AS relacion
  CROSS APPLY (
    SELECT CASE WHEN
      (NULLIF(LTRIM(RTRIM(ISNULL(contra.ART, ''))), '') IS NOT NULL
       AND LTRIM(RTRIM(contra.ART)) = LTRIM(RTRIM(ISNULL(r.ART, ''))))
      OR (NULLIF(LTRIM(RTRIM(ISNULL(contra.UPC, ''))), '') IS NOT NULL
       AND LTRIM(RTRIM(contra.UPC)) = LTRIM(RTRIM(ISNULL(r.UPC, ''))))
      THEN 1 ELSE 0 END AS MISMO_ARTICULO
  ) AS articulo
  WHERE contra.IDFOL = r.IDFOL
    AND contra.CTD < 0
    AND relacion.ID_POSITIVO = CONVERT(nvarchar(255), r.ID)
    AND articulo.MISMO_ARTICULO = 1
) AS canceladas
OUTER APPLY (
  SELECT COUNT(1) AS CONTRAS_INVALIDOS
  FROM dbo.PV_TICKET_LOG AS contra
  CROSS APPLY (
    SELECT RIGHT(
      LTRIM(RTRIM(ISNULL(contra.TICKET_REL, ''))),
      CASE
        WHEN CHARINDEX('|', REVERSE(LTRIM(RTRIM(ISNULL(contra.TICKET_REL, ''))))) > 0
          THEN CHARINDEX('|', REVERSE(LTRIM(RTRIM(ISNULL(contra.TICKET_REL, ''))))) - 1
        ELSE 0
      END
    ) AS ID_POSITIVO
  ) AS relacion
  CROSS APPLY (
    SELECT CASE WHEN
      (NULLIF(LTRIM(RTRIM(ISNULL(contra.ART, ''))), '') IS NOT NULL
       AND LTRIM(RTRIM(contra.ART)) = LTRIM(RTRIM(ISNULL(r.ART, ''))))
      OR (NULLIF(LTRIM(RTRIM(ISNULL(contra.UPC, ''))), '') IS NOT NULL
       AND LTRIM(RTRIM(contra.UPC)) = LTRIM(RTRIM(ISNULL(r.UPC, ''))))
      THEN 1 ELSE 0 END AS MISMO_ARTICULO
  ) AS articulo
  WHERE contra.IDFOL = r.IDFOL
    AND contra.CTD < 0
    AND (
      (relacion.ID_POSITIVO = CONVERT(nvarchar(255), r.ID)
       AND articulo.MISMO_ARTICULO = 0)
      OR (articulo.MISMO_ARTICULO = 1 AND NOT EXISTS (
        SELECT 1
        FROM dbo.PV_TICKET_LOG AS positivo
        WHERE positivo.IDFOL = contra.IDFOL
          AND positivo.CTD > 0
          AND CONVERT(nvarchar(255), positivo.ID) = relacion.ID_POSITIVO
          AND (
            (NULLIF(LTRIM(RTRIM(ISNULL(positivo.ART, ''))), '') IS NOT NULL
             AND LTRIM(RTRIM(positivo.ART)) = LTRIM(RTRIM(ISNULL(contra.ART, ''))))
            OR (NULLIF(LTRIM(RTRIM(ISNULL(positivo.UPC, ''))), '') IS NOT NULL
             AND LTRIM(RTRIM(positivo.UPC)) = LTRIM(RTRIM(ISNULL(contra.UPC, ''))))
          )
      ))
    )
) AS relaciones
CROSS APPLY (
  SELECT CONVERT(decimal(19,4), r.CTD) + ISNULL(canceladas.CTD_CANCELADA, 0) AS CTD_RESTANTE
) AS neto
WHERE r.IDFOL = @0
  AND r.CTD > 0
  AND neto.CTD_RESTANTE <> 0
  AND UPPER(LTRIM(RTRIM(ISNULL(c.T_PROM, '')))) = 'RIFA'
  AND (c.EST IN (1, -1) OR c.EST IS NULL)
  AND (c.FCN_INI IS NULL OR CONVERT(date, c.FCN_INI) <= CONVERT(date, @1))
  AND (c.FCN_TER IS NULL OR CONVERT(date, c.FCN_TER) >= CONVERT(date, @1))
  AND (LTRIM(RTRIM(ISNULL(c.SUC, ''))) IN ('', '*') OR CHARINDEX(',' + UPPER(LTRIM(RTRIM(f.SUC))) + ',', ',' + REPLACE(REPLACE(UPPER(LTRIM(RTRIM(ISNULL(c.SUC, '')))), ' ', ''), ';', ',') + ',') > 0)
  AND EXISTS (
    SELECT 1 FROM dbo.PROMO_REGLA_CRITERIO AS rc
    WHERE rc.ID_PROM = c.ID_PROM AND rc.EST = 1
      AND (LTRIM(RTRIM(ISNULL(rc.SUC, ''))) IN ('', '*') OR CHARINDEX(',' + UPPER(LTRIM(RTRIM(f.SUC))) + ',', ',' + REPLACE(REPLACE(UPPER(LTRIM(RTRIM(ISNULL(rc.SUC, '')))), ' ', ''), ';', ',') + ',') > 0)
      AND (rc.CLIENTE IS NULL OR rc.CLIENTE = f.CLIEN)
      AND (rc.DEPA IS NULL OR rc.DEPA = a.DEPA)
      AND (rc.SUBD IS NULL OR rc.SUBD = a.SUBD)
      AND (rc.CLAS IS NULL OR rc.CLAS = a.CLAS)
      AND (rc.SCLA IS NULL OR rc.SCLA = a.SCLA)
      AND (rc.SCLA2 IS NULL OR rc.SCLA2 = a.SCLA2)
      AND (LTRIM(RTRIM(ISNULL(rc.GUIA, ''))) = '' OR LTRIM(RTRIM(rc.GUIA)) = LTRIM(RTRIM(ISNULL(j.GUIA, ''))))
      AND (LTRIM(RTRIM(ISNULL(rc.ART, ''))) = '' OR LTRIM(RTRIM(rc.ART)) = LTRIM(RTRIM(ISNULL(r.ART, ''))))
      AND (LTRIM(RTRIM(ISNULL(rc.UPC, ''))) = '' OR LTRIM(RTRIM(rc.UPC)) = LTRIM(RTRIM(ISNULL(r.UPC, ''))))
  )
ORDER BY c.ID_PROM, r.ID`;

export async function consultarRenglonesRifa(
  executor: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> },
  idfol: string,
  fechaComercial: string,
): Promise<unknown[]> {
  if (!idfol.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(fechaComercial)) {
    throw new RangeError('Folio y fecha comercial son obligatorios');
  }
  return executor.query(CONSULTAR_RENGLONES_RIFA, [idfol, fechaComercial]);
}
