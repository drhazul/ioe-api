const fs = require('node:fs'),
  path = require('node:path'),
  sql = require('mssql');
const root = path.resolve(__dirname, '..'),
  env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
if (
  env.DB_HOST?.trim() !== '172.16.100.40' ||
  Number(env.DB_PORT) !== 1434 ||
  env.DB_NAME?.trim() !== 'IOEDESARROLLO'
)
  throw Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({
  server: '172.16.100.40',
  port: 1434,
  database: 'IOEDESARROLLO',
  user: env.DB_USER,
  password: env.DB_PASS,
  options: { encrypt: false, trustServerCertificate: true },
  requestTimeout: 30000,
});
async function migratePvBackend(code) {
  const changes = code === 'formas-pago-cambios';
  const quotes = code === 'pvctrfolasvr';
  const tickets = code === 'pvticketlog';
  const orders = code === 'pvctrords';
  const details = code === 'pvctrordsdet';
  const references = code === 'refdetalle';
  const withdrawals = code === 'retiros';
  const forms = code === 'pvctrfolform';
  if (!references && !withdrawals && !forms && !details && !orders && !tickets && !quotes && !changes && code !== 'pv-devoluciones') throw Error('Backend inesperado');
  const name = references ? 'Referencia Detalle pago electronico' : withdrawals ? 'Retiro parcial' : forms ? 'Cotrol de formas de pago' : details ? 'Ordenes PV Detalle' : orders ? 'Ordenes PV' : tickets ? 'Ticket Log PV' : quotes ? 'Control de folios cotizaciones' : changes ? 'Cambio de Forma de Pago' : 'Devoluciones de Punto de Venta';
  await pool.connect();
  const identity = (
    await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')
  ).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e')
    throw Error('Identidad DEV incorrecta');

  const testRecovery = (references || withdrawals) && process.argv[2] === '--rehearse-recover';
  const mode = testRecovery ? '--recover' : process.argv[2] || '--check';
  if (!['--apply','--check','--rehearse','--recover'].includes(mode)) throw Error('Modo desconocido');
  const tx = pool.transaction();
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const { recordset } = await tx.request().input('code',code).input('name',name).input('baseCount',sql.Int,references ? 11 : withdrawals ? 10 : forms ? 9 : details ? 8 : orders ? 7 : tickets ? 6 : quotes ? 5 : changes ? 4 : 3).input('mode',mode).input('expected',sql.Int,Number(process.argv[3])||null).query(`
      IF DB_NAME()<>'IOEDESARROLLO' OR @@SERVERNAME<>'dd7842d7ba7e' THROW 50001,'Destino incorrecto',1;
      IF EXISTS(SELECT 1 FROM sys.triggers WHERE parent_id IN (OBJECT_ID('dbo.MODULO'),OBJECT_ID('dbo.GRUPMOD_FRONT_PERM')) AND is_disabled=0)
        THROW 50002,'Revisar triggers',1;
      DECLARE @front int=(SELECT IDMOD_FRONT FROM dbo.MOD_FRONT WHERE CODIGO='PV_CAJAS' AND ACTIVO=1),
              @id int=(SELECT IDMODULO FROM dbo.MODULO WITH(UPDLOCK) WHERE CODIGO=@code);
      IF ISNULL(@front,0)<>1004 THROW 50003,'Front inesperado',1;
      DECLARE @full bit=CASE WHEN @baseCount=11 OR (@baseCount=10 AND @id IS NOT NULL) THEN 1 ELSE 0 END;
      SELECT p.IDGRUPMOD_FRONT grupo, COUNT(*) n INTO #base
      FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
      JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT
      JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT AND gm.IDMOD_FRONT=p.IDMOD_FRONT
      WHERE p.IDMOD_FRONT=@front AND (m.CODIGO IN ('datart','factclientshp','pagos-servicios') OR (@baseCount>=4 AND m.CODIGO='pv-devoluciones') OR (@baseCount>=5 AND m.CODIGO='formas-pago-cambios') OR (@baseCount>=6 AND m.CODIGO='pvctrfolasvr') OR (@baseCount>=7 AND m.CODIGO='pvticketlog') OR (@baseCount>=8 AND m.CODIGO='pvctrords') OR (@baseCount>=9 AND m.CODIGO='pvctrordsdet') OR (@baseCount>=10 AND m.CODIGO='pvctrfolform') OR (@baseCount=11 AND m.CODIGO='retiros'))
      AND g.ACTIVO=1 AND m.ACTIVO=1 AND p.ACTIVO=1 AND p.CAN_READ=1 AND p.CAN_CREATE=1 AND p.CAN_UPDATE=1 AND p.CAN_DELETE=@full
      GROUP BY p.IDGRUPMOD_FRONT;
      IF (SELECT COUNT(*) FROM #base WHERE grupo IN(2003,4003,6003) AND n=@baseCount)<>3
        OR (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=@front AND (@id IS NULL OR IDMODULO<>@id))<>3*@baseCount
        THROW 50004,'Cambio de base RCU, revisar',1;
      IF @baseCount=10 AND @id IS NOT NULL AND NOT EXISTS(
        SELECT 1 FROM dbo.MODULO m JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMODULO=m.IDMODULO
        WHERE m.IDMODULO=@id AND m.ACTIVO=1 AND m.NOMBRE=@name AND p.IDMOD_FRONT=@front)
        THROW 50008,'Revisar alta previa de retiros',1;
      IF (@baseCount BETWEEN 5 AND 9 OR @baseCount=11) AND (ISNULL(@id,0)<>CASE WHEN @baseCount=11 THEN 1017 WHEN @baseCount=9 THEN 1013 WHEN @baseCount=8 THEN 1015 WHEN @baseCount=7 THEN 1014 WHEN @baseCount=6 THEN 1016 ELSE 1012 END OR NOT EXISTS(SELECT 1 FROM dbo.MODULO WHERE IDMODULO=@id AND ACTIVO=1 AND NOMBRE=@name))
        THROW 50007,'Backend existente inesperado',1;
      IF @id IS NULL AND @mode IN ('--apply','--rehearse')
      BEGIN
        INSERT dbo.MODULO(CODIGO,NOMBRE,ACTIVO) VALUES(@code,@name,1);
        SET @id=SCOPE_IDENTITY();
      END
      IF @mode IN ('--apply','--rehearse') AND NOT EXISTS(SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@id)
      BEGIN
        INSERT dbo.GRUPMOD_FRONT_PERM(IDGRUPMOD_FRONT,IDMOD_FRONT,IDMODULO,CAN_READ,CAN_CREATE,CAN_UPDATE,CAN_DELETE,ACTIVO)
        SELECT grupo,@front,@id,1,1,1,@full,1 FROM #base;
      END
      IF @baseCount=10 AND @full=0 AND @mode IN ('--apply','--rehearse')
      BEGIN
        UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_DELETE=1
          WHERE IDMOD_FRONT=@front AND IDGRUPMOD_FRONT IN (SELECT grupo FROM #base)
            AND ACTIVO=1 AND CAN_READ=1 AND CAN_CREATE=1 AND CAN_UPDATE=1 AND CAN_DELETE=0;
        IF @@ROWCOUNT<>33 THROW 50009,'Cantidad de altas D inesperada',1;
        SET @full=1;
      END
      IF @id IS NOT NULL AND NOT (@mode='--check' AND @baseCount>=5 AND NOT EXISTS(SELECT 1 FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@id)) AND (
        NOT EXISTS(SELECT 1 FROM dbo.MODULO WHERE IDMODULO=@id AND ACTIVO=1 AND NOMBRE=@name)
        OR (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@id)<>3
        OR (SELECT COUNT(*) FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@id AND IDMOD_FRONT=@front AND IDGRUPMOD_FRONT IN (SELECT grupo FROM #base)
          AND ACTIVO=1 AND CAN_READ=1 AND CAN_CREATE=1 AND CAN_UPDATE=1 AND CAN_DELETE=@full)<>3)
        THROW 50005,'Postflight PV inesperado',1;
      IF @mode='--recover'
      BEGIN
        IF @id IS NULL OR @expected IS NULL OR @expected<>@id THROW 50006,'Se requiere ID exacto del alta',1;
        IF @baseCount=10
        BEGIN
          UPDATE dbo.GRUPMOD_FRONT_PERM SET CAN_DELETE=0 WHERE IDMOD_FRONT=@front
            AND IDGRUPMOD_FRONT IN (SELECT grupo FROM #base) AND CAN_DELETE=1;
          IF @@ROWCOUNT<>33 THROW 50010,'Reversa D inesperada',1;
        END
        DELETE dbo.GRUPMOD_FRONT_PERM WHERE IDMODULO=@id;
        IF @baseCount<5 OR @baseCount=10 DELETE dbo.MODULO WHERE IDMODULO=@id;
      END
      SELECT @id id,COUNT(*) permisos,SUM(CONVERT(int,CAN_DELETE)) conD FROM dbo.GRUPMOD_FRONT_PERM WHERE IDMOD_FRONT=@front;
    `);
    if (!testRecovery && (mode==='--apply'||mode==='--recover')) await tx.commit();
    else await tx.rollback();
    console.log({identity,mode,testRecovery,recordset});
  } catch(e) {await tx.rollback().catch(()=>{});throw e;}
}
module.exports = code => migratePvBackend(code).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.close());
