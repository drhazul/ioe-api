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
async function main() {
  await pool.connect();
  const identity = (
    await pool.request().query('SELECT DB_NAME() db,@@SERVERNAME servidor')
  ).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e')
    throw Error('Identidad DEV incorrecta');

  const { recordsets } = await pool.request().query(`
    SELECT COUNT(*) AS legacyRows, SUM(CONVERT(int,ACTIVO)) activeRows
      FROM dbo.ROL_GRUP_MODULO_PERM;
    SELECT COUNT(*) AS dependencies FROM sys.sql_expression_dependencies
      WHERE referenced_id=OBJECT_ID('dbo.ROL_GRUP_MODULO_PERM')
      OR referenced_entity_name='ROL_GRUP_MODULO_PERM';
    SELECT COUNT(*) AS visibleModules,
      COUNT(CASE WHEN definition IS NULL THEN 1 END) AS unreadable,
      COUNT(CASE WHEN CHARINDEX('ROL_GRUP_MODULO_PERM',UPPER(definition))>0 THEN 1 END) AS textualRefs
      FROM sys.sql_modules;
    SELECT HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','VIEW DEFINITION') AS viewDefinition,
      HAS_DBACCESS('msdb') AS msdbAccess;
    WITH perUser AS (
      SELECT u.IDUSUARIO,
       IIF(EXISTS(SELECT 1 FROM dbo.ROL_GRUP_MODULO_PERM p WHERE p.IDROL=u.IDROL AND p.ACTIVO=1 AND p.IDGRUP_MODULO=0),1,0) AS legacyTotal,
       CASE WHEN EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT a WHERE a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1)
        THEN IIF(EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT a WHERE a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1 AND a.IDGRUPMOD_FRONT=0),1,0)
        ELSE IIF(EXISTS(SELECT 1 FROM dbo.ROL_GRUPMOD_FRONT a WHERE a.IDROL=u.IDROL AND a.ACTIVO=1 AND a.IDGRUPMOD_FRONT=0),1,0) END AS frontTotal
      FROM dbo.USUARIO u WHERE u.ESTATUS='ACTIVO'
    )
    SELECT legacyTotal,frontTotal,COUNT(*) AS users FROM perUser
      GROUP BY legacyTotal,frontTotal ORDER BY legacyTotal,frontTotal;

    WITH activeUsers AS (
      SELECT IDUSUARIO,IDROL FROM dbo.USUARIO WHERE ESTATUS='ACTIVO'
    ), assignments AS (
      SELECT u.IDUSUARIO,a.IDGRUPMOD_FRONT gid FROM activeUsers u
      JOIN dbo.USR_GRUPMOD_FRONT a ON a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1
      UNION
      SELECT u.IDUSUARIO,r.IDGRUPMOD_FRONT FROM activeUsers u
      JOIN dbo.ROL_GRUPMOD_FRONT r ON r.IDROL=u.IDROL AND r.ACTIVO=1
      WHERE NOT EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT a WHERE a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1)
    ), currentFlags AS (
      SELECT a.IDUSUARIO,p.IDMODULO,
        MAX(CONVERT(int,p.CAN_READ)) r,MAX(CONVERT(int,p.CAN_CREATE)) c,
        MAX(CONVERT(int,p.CAN_UPDATE)) u,MAX(CONVERT(int,p.CAN_DELETE)) d
      FROM assignments a JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=a.gid AND g.ACTIVO=1
      JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
      JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT=gm.IDMOD_FRONT AND mf.ACTIVO=1
      JOIN dbo.GRUPMOD_FRONT_PERM p ON p.IDMOD_FRONT=gm.IDMOD_FRONT AND p.IDGRUPMOD_FRONT=a.gid AND p.ACTIVO=1
      GROUP BY a.IDUSUARIO,p.IDMODULO
    ), previousFlags AS (
      SELECT a.IDUSUARIO,a.IDROL,m.IDMODULO,m.CODIGO,
        MAX(CONVERT(int,p.CAN_READ)) r,MAX(CONVERT(int,p.CAN_CREATE)) c,
        MAX(CONVERT(int,p.CAN_UPDATE)) u,MAX(CONVERT(int,p.CAN_DELETE)) d
      FROM activeUsers a JOIN dbo.ROL_GRUP_MODULO_PERM p ON p.IDROL=a.IDROL AND p.ACTIVO=1
      JOIN dbo.GRUP_MODULO g ON g.IDGRUP_MODULO=p.IDGRUP_MODULO AND g.ACTIVO=1
      JOIN dbo.GRUPMOD_MODULO gm ON gm.IDGRUP_MODULO=g.IDGRUP_MODULO
      JOIN dbo.MODULO m ON m.IDMODULO=gm.IDMODULO AND m.ACTIVO=1
      WHERE NOT EXISTS(SELECT 1 FROM assignments x WHERE x.IDUSUARIO=a.IDUSUARIO AND x.gid=0)
      GROUP BY a.IDUSUARIO,a.IDROL,m.IDMODULO,m.CODIGO
    )
    SELECT p.IDUSUARIO,p.IDROL roleId,p.CODIGO backend,CONCAT(p.r,p.c,p.u,p.d) oldRCUD,
      CONCAT(ISNULL(f.r,0),ISNULL(f.c,0),ISNULL(f.u,0),ISNULL(f.d,0)) frontUnionRCUD
    FROM previousFlags p LEFT JOIN currentFlags f ON f.IDUSUARIO=p.IDUSUARIO AND f.IDMODULO=p.IDMODULO
    WHERE p.r>ISNULL(f.r,0) OR p.c>ISNULL(f.c,0) OR p.u>ISNULL(f.u,0) OR p.d>ISNULL(f.d,0)
    ORDER BY p.IDROL,p.CODIGO;
    WITH assigned AS (
      SELECT u.IDUSUARIO,a.IDGRUPMOD_FRONT gid FROM dbo.USUARIO u
      JOIN dbo.USR_GRUPMOD_FRONT a ON a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1 WHERE u.ESTATUS='ACTIVO'
      UNION
      SELECT u.IDUSUARIO,r.IDGRUPMOD_FRONT FROM dbo.USUARIO u
      JOIN dbo.ROL_GRUPMOD_FRONT r ON r.IDROL=u.IDROL AND r.ACTIVO=1
      WHERE u.ESTATUS='ACTIVO' AND NOT EXISTS(SELECT 1 FROM dbo.USR_GRUPMOD_FRONT a WHERE a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1)
    )
    SELECT DISTINCT a.IDUSUARIO,a.gid,f.CODIGO front FROM assigned a
    JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=a.gid AND g.ACTIVO=1
    JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT AND f.ACTIVO=1;
    WITH effective AS (
      SELECT u.IDUSUARIO,a.IDGRUPMOD_FRONT gid FROM dbo.USUARIO u
      JOIN dbo.USR_GRUPMOD_FRONT a ON a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1
      WHERE u.ESTATUS='ACTIVO'
      UNION
      SELECT u.IDUSUARIO,r.IDGRUPMOD_FRONT FROM dbo.USUARIO u
      JOIN dbo.ROL_GRUPMOD_FRONT r ON r.IDROL=u.IDROL AND r.ACTIVO=1
      WHERE u.ESTATUS='ACTIVO' AND NOT EXISTS(
        SELECT 1 FROM dbo.USR_GRUPMOD_FRONT a WHERE a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1)
    )
    SELECT DISTINCT e.gid,f.CODIGO front FROM effective e
    JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=e.gid AND g.ACTIVO=1
    JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=e.gid
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT AND f.ACTIVO=1;
    SELECT DISTINCT g.IDGRUPMOD_FRONT gid,f.CODIGO front
    FROM dbo.GRUPMOD_FRONT g JOIN dbo.GRUPMOD_FRONT_MOD gm ON gm.IDGRUPMOD_FRONT=g.IDGRUPMOD_FRONT
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=gm.IDMOD_FRONT
    WHERE g.ACTIVO=1 AND f.ACTIVO=1;
    SELECT g.IDGRUPMOD_FRONT gid,f.CODIGO front,m.CODIGO backend,
      CONCAT(p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE) flags
    FROM dbo.GRUPMOD_FRONT_PERM p
    JOIN dbo.GRUPMOD_FRONT g ON g.IDGRUPMOD_FRONT=p.IDGRUPMOD_FRONT AND g.ACTIVO=1
    JOIN dbo.MOD_FRONT f ON f.IDMOD_FRONT=p.IDMOD_FRONT AND f.ACTIVO=1
    JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO AND m.ACTIVO=1
    WHERE p.ACTIVO=1 ORDER BY g.IDGRUPMOD_FRONT,f.CODIGO,m.CODIGO;
  `);
  const [rows,dependencies,metadata,visibility,totalComparison,individual,assigned,memberships,configured,grants] = recordsets;
  const {getFrontBackendCandidates} = require('../dist/modules/access/front-backend-catalog');
  const {classify,checkGroups} = require('./crud-legacy-comparison.cjs');
  const legacyDifferences=classify(individual,assigned,getFrontBackendCandidates);
  const groups=checkGroups(grants,getFrontBackendCandidates,memberships,configured);
  const unmappedCounts=new Map();
  for(const row of assigned) if(!getFrontBackendCandidates(row.front).length) {
    const key=row.front;
    if(!unmappedCounts.has(key)) unmappedCounts.set(key,{front:key,users:new Set(),groups:new Set()});
    unmappedCounts.get(key).users.add(Number(row.IDUSUARIO));
    unmappedCounts.get(key).groups.add(Number(row.gid));
  }
  const unmappedAudience=[...unmappedCounts.values()].map(x=>({front:x.front,users:x.users.size,groups:[...x.groups].sort((a,b)=>a-b)})).sort((a,b)=>a.front.localeCompare(b.front));
  if (groups.errors.length || legacyDifferences.some(row=>row.status==='review')) process.exitCode=1;
  const out={identity,utc:new Date().toISOString(),rows,dependencies,metadata,visibility,totalComparison,legacyDifferences,groups,unmappedAudience};
  console.log(JSON.stringify(out));
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.close());
