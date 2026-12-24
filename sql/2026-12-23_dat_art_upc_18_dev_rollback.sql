-- DEV exclusivamente. Aborta ante UPC largo o índice no soportado; no trunca datos.
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 3000;
IF DB_NAME() <> N'IOEDESARROLLO' OR @@SERVERNAME <> N'dd7842d7ba7e'
  THROW 59011, 'Destino DEV incorrecto', 1;
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id=OBJECT_ID(N'dbo.DAT_ART') AND name=N'UPC' AND max_length=36 AND is_nullable=0)
  THROW 59012, 'Esquema UPC distinto al esperado', 1;
IF EXISTS (SELECT 1 FROM sys.foreign_key_columns f JOIN sys.columns c ON c.object_id=f.referenced_object_id AND c.column_id=f.referenced_column_id
  WHERE f.referenced_object_id=OBJECT_ID(N'dbo.DAT_ART') AND c.name=N'UPC')
  THROW 59014, 'FK hacia UPC requiere revisión', 1;
IF EXISTS (SELECT 1 FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
  JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
  JOIN sys.data_spaces ds ON ds.data_space_id=i.data_space_id
  WHERE i.object_id=OBJECT_ID(N'dbo.DAT_ART') AND c.name=N'UPC'
    AND (i.type NOT IN (1,2) OR i.is_disabled=1 OR i.is_hypothetical=1 OR i.is_unique_constraint=1 OR ds.type<>N'FG'
      OR EXISTS (SELECT 1 FROM sys.partitions p WHERE p.object_id=i.object_id AND p.index_id=i.index_id AND p.data_compression<>0)))
  THROW 59015, 'Índice de UPC requiere revisión manual', 1;
DECLARE @indices TABLE (id int PRIMARY KEY, nombre sysname, es_pk bit, crear nvarchar(max));
INSERT @indices (id,nombre,es_pk,crear)
SELECT i.index_id,i.name,i.is_primary_key,
  CASE WHEN i.is_primary_key=1 THEN N'ALTER TABLE dbo.DAT_ART ADD CONSTRAINT '+QUOTENAME(i.name)+N' PRIMARY KEY '+i.type_desc
       ELSE N'CREATE '+CASE WHEN i.is_unique=1 THEN N'UNIQUE ' ELSE N'' END+i.type_desc+N' INDEX '+QUOTENAME(i.name)+N' ON dbo.DAT_ART' END
  +N' ('+STUFF((SELECT N','+QUOTENAME(c.name)+CASE WHEN ic.is_descending_key=1 THEN N' DESC' ELSE N' ASC' END
    FROM sys.index_columns ic JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
    WHERE ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.key_ordinal>0 ORDER BY ic.key_ordinal FOR XML PATH(''),TYPE).value('.','nvarchar(max)'),1,1,N'')+N')'
  +COALESCE(N' INCLUDE ('+STUFF((SELECT N','+QUOTENAME(c.name) FROM sys.index_columns ic JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
    WHERE ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.is_included_column=1 ORDER BY ic.index_column_id FOR XML PATH(''),TYPE).value('.','nvarchar(max)'),1,1,N'')+N')',N'')
  +CASE WHEN i.has_filter=1 THEN N' WHERE '+i.filter_definition ELSE N'' END
  +N' WITH (PAD_INDEX='+CASE WHEN i.is_padded=1 THEN N'ON' ELSE N'OFF' END
  +CASE WHEN i.fill_factor>0 THEN N', FILLFACTOR='+CAST(i.fill_factor AS nvarchar(3)) ELSE N'' END
  +N', IGNORE_DUP_KEY='+CASE WHEN i.ignore_dup_key=1 THEN N'ON' ELSE N'OFF' END
  +N', ALLOW_ROW_LOCKS='+CASE WHEN i.allow_row_locks=1 THEN N'ON' ELSE N'OFF' END
  +N', ALLOW_PAGE_LOCKS='+CASE WHEN i.allow_page_locks=1 THEN N'ON' ELSE N'OFF' END+N') ON '+QUOTENAME(ds.name)
FROM sys.indexes i JOIN sys.data_spaces ds ON ds.data_space_id=i.data_space_id
WHERE i.object_id=OBJECT_ID(N'dbo.DAT_ART') AND i.index_id IN
  (SELECT ic.index_id FROM sys.index_columns ic JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
   WHERE ic.object_id=OBJECT_ID(N'dbo.DAT_ART') AND c.name=N'UPC');
IF (SELECT COUNT(*) FROM @indices WHERE es_pk=1)<>1
  THROW 59016, 'PK UPC inesperada', 1;
DECLARE @nombre sysname, @crear nvarchar(max), @sql nvarchar(max);
BEGIN TRY
  BEGIN TRANSACTION;
  IF EXISTS (SELECT 1 FROM dbo.DAT_ART WITH (TABLOCKX,HOLDLOCK) WHERE DATALENGTH(UPC)>30)
    THROW 59013, 'Existen UPC de más de 15; no se permite truncar', 1;
  DECLARE borrar CURSOR LOCAL FAST_FORWARD FOR SELECT nombre FROM @indices WHERE es_pk=0;
  OPEN borrar; FETCH NEXT FROM borrar INTO @nombre;
  WHILE @@FETCH_STATUS=0 BEGIN
    SET @sql=N'DROP INDEX '+QUOTENAME(@nombre)+N' ON dbo.DAT_ART'; EXEC sp_executesql @sql;
    FETCH NEXT FROM borrar INTO @nombre;
  END;
  CLOSE borrar; DEALLOCATE borrar;
  SELECT @nombre=nombre FROM @indices WHERE es_pk=1;
  SET @sql=N'ALTER TABLE dbo.DAT_ART DROP CONSTRAINT '+QUOTENAME(@nombre); EXEC sp_executesql @sql;
  ALTER TABLE dbo.DAT_ART ALTER COLUMN UPC nvarchar(15) NOT NULL;
  DECLARE crear CURSOR LOCAL FAST_FORWARD FOR SELECT crear FROM @indices ORDER BY es_pk DESC,id;
  OPEN crear; FETCH NEXT FROM crear INTO @crear;
  WHILE @@FETCH_STATUS=0 BEGIN EXEC sp_executesql @crear; FETCH NEXT FROM crear INTO @crear; END;
  CLOSE crear; DEALLOCATE crear;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
