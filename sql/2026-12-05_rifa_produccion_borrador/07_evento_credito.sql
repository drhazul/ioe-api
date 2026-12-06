-- Aplicar únicamente con preflight, respaldo externo verificado y transacción controlada.
-- Ejecutar con transacción externa y preflight: tablas de rifa vacías.
IF DB_NAME() <> N'IOELOCAL' OR @@TRANCOUNT=0 THROW 57070, 'Destino o transacción incorrectos', 1;
IF EXISTS(SELECT 1 FROM dbo.PROMO_RIFA_EVENTO WITH(TABLOCKX,HOLDLOCK)) THROW 57071, 'Eventos existentes; detener migración', 1;
IF NOT EXISTS(SELECT 1 FROM sys.key_constraints WHERE parent_object_id=OBJECT_ID('dbo.PROMO_RIFA_EVENTO') AND name='UQ_PROMO_RIFA_EVENTO') THROW 57072, 'Restricción esperada ausente', 1;
ALTER TABLE dbo.PROMO_RIFA_EVENTO DROP CONSTRAINT UQ_PROMO_RIFA_EVENTO;
CREATE UNIQUE INDEX UX_RIFA_EVENTO_CREDITO ON dbo.PROMO_RIFA_EVENTO(ID_PROM,IDFOL_EVENTO,IDFOL_ORIGEN) WHERE TIPO='CREDITO';
CREATE UNIQUE INDEX UX_RIFA_EVENTO_OTROS ON dbo.PROMO_RIFA_EVENTO(ID_PROM,TIPO,IDFOL_EVENTO) WHERE TIPO<>'CREDITO';
