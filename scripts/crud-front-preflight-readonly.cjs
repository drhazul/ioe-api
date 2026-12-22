const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const dotenv = require('dotenv');
const { getFrontBackendCandidates } = require('../src/modules/access/front-backend-catalog.ts');

const root = path.resolve(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO' || !env.DB_USER || !env.DB_PASS) {
  throw new Error('Configuración no coincide con desarrollo autorizado');
}
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, connectionTimeout: 10000, requestTimeout: 30000 });

async function main() {
  await pool.connect();
  const identity = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor')).recordset[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV no coincide');
  const query = `SELECT p.IDGRUPMOD_FRONT, mf.CODIGO AS front, m.CODIGO AS backend,
    p.CAN_READ,p.CAN_CREATE,p.CAN_UPDATE,p.CAN_DELETE,p.ACTIVO
    FROM dbo.GRUPMOD_FRONT_PERM p JOIN dbo.MOD_FRONT mf ON mf.IDMOD_FRONT=p.IDMOD_FRONT
    JOIN dbo.MODULO m ON m.IDMODULO=p.IDMODULO
    ORDER BY p.IDGRUPMOD_FRONT,mf.CODIGO,m.CODIGO;
    SELECT IDMOD_FRONT,CODIGO,ACTIVO FROM dbo.MOD_FRONT ORDER BY IDMOD_FRONT;
    SELECT IDMODULO,CODIGO,ACTIVO FROM dbo.MODULO ORDER BY IDMODULO;
    SELECT IDGRUPMOD_FRONT,IDMOD_FRONT FROM dbo.GRUPMOD_FRONT_MOD ORDER BY IDGRUPMOD_FRONT,IDMOD_FRONT;
    SELECT IDGRUPMOD_FRONT,ACTIVO FROM dbo.GRUPMOD_FRONT ORDER BY IDGRUPMOD_FRONT;
    SELECT DISTINCT u.IDUSUARIO, COALESCE(a.IDGRUPMOD_FRONT,r.IDGRUPMOD_FRONT) AS grupo
    FROM dbo.USUARIO u
    LEFT JOIN dbo.USR_GRUPMOD_FRONT a ON a.IDUSUARIO=u.IDUSUARIO AND a.ACTIVO=1
    LEFT JOIN dbo.ROL_GRUPMOD_FRONT r ON a.IDUSUARIO IS NULL AND r.IDROL=u.IDROL AND r.ACTIVO=1
    WHERE u.ESTATUS='ACTIVO' AND u.IDUSUARIO>0 AND u.IDROL>=0
    ORDER BY u.IDUSUARIO,grupo;
    SELECT DISTINCT u.IDUSUARIO, UPPER(LTRIM(RTRIM(u.SUC))) AS propia,
      UPPER(LTRIM(RTRIM(s.MODULO))) AS modulo, UPPER(LTRIM(RTRIM(s.SUC))) AS suc
    FROM dbo.USUARIO u LEFT JOIN dbo.USR_MOD_SUC s
      ON UPPER(LTRIM(RTRIM(s.USUARIO)))=UPPER(LTRIM(RTRIM(u.USERNAME)))
      AND s.ACTIVO=1 AND LTRIM(RTRIM(s.SUC))<>''
    WHERE u.ESTATUS='ACTIVO' AND u.IDUSUARIO>0 AND u.IDROL>=0
    ORDER BY u.IDUSUARIO,modulo,suc;`;
  const sets = (await pool.request().query(query)).recordsets;
  const output = { identity, utc: new Date().toISOString(), permisos: sets[0], front: sets[1], backend: sets[2], grupos_front: sets[3], grupos: sets[4] };
  const suffix = process.argv[2] || 'actual';
  output.asignaciones = sets[5];
  output.sucursales = sets[6];
  output.mapa = Object.fromEntries(output.front.map(({ CODIGO }) =>
    [CODIGO, getFrontBackendCandidates(CODIGO)]));
  if (!/^[a-z0-9_-]+$/i.test(suffix)) throw new Error('Nombre de corte inválido');
  const outputPath = path.join(root, 'outputs', `crud_front_preflight_readonly_${suffix}.json`);
  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify({ archivo: outputPath, utc: output.utc, permisos: sets[0].length, front: sets[1].length, backend: sets[2].length, grupos_front: sets[3].length }) + '\n');
}
main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
