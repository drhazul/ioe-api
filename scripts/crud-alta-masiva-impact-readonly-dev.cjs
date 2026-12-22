require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const root = path.resolve(__dirname, '..');
const env = require('dotenv').parse(fs.readFileSync(path.join(root, '.env')));
const { AccessService } = require('../dist/modules/access/access.service');
if (env.DB_HOST?.trim() !== '172.16.100.40' || Number(env.DB_PORT) !== 1434 || env.DB_NAME?.trim() !== 'IOEDESARROLLO') throw new Error('Destino DEV incorrecto');
const pool = new sql.ConnectionPool({ server: '172.16.100.40', port: 1434, database: 'IOEDESARROLLO', user: env.DB_USER, password: env.DB_PASS, options: { encrypt: false, trustServerCertificate: true }, requestTimeout: 30000 });
async function query(text, params = []) { if (!/^\s*SELECT\b/i.test(text)) throw new Error('Solo SELECT'); const req = pool.request(); params.forEach((v, i) => req.input(String(i), v)); return (await req.query(text)).recordset; }
async function main() {
  await pool.connect();
  const identity = (await query('SELECT DB_NAME() AS db, @@SERVERNAME AS servidor'))[0];
  if (identity.db !== 'IOEDESARROLLO' || identity.servidor !== 'dd7842d7ba7e') throw new Error('Identidad DEV incorrecta');
  const records = await query(`SELECT a.IDUSUARIO,u.USERNAME,u.IDROL,u.ESTATUS,
    CASE WHEN ISJSON(a.METADATA_JSON)=1 THEN JSON_VALUE(a.METADATA_JSON,'$.url') ELSE NULL END AS ruta,
    COUNT_BIG(*) AS eventos,MIN(a.FCNR) AS primero,MAX(a.FCNR) AS ultimo
    FROM dbo.AUDIT_LOG a LEFT JOIN dbo.USUARIO u ON u.IDUSUARIO=a.IDUSUARIO
    WHERE a.MODULO='articulos' AND a.ACTION='POST'
    GROUP BY a.IDUSUARIO,u.USERNAME,u.IDROL,u.ESTATUS,CASE WHEN ISJSON(a.METADATA_JSON)=1 THEN JSON_VALUE(a.METADATA_JSON,'$.url') ELSE NULL END`);
  const relevant = records.filter((r) => typeof r.ruta === 'string' && r.ruta.split('?')[0].startsWith('/articulos/alta-masiva/'));
  const userRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.USR_GRUPMOD_FRONT WHERE IDUSUARIO=@0 AND ACTIVO=1', [where.IDUSUARIO]) };
  const roleRepo = { find: ({ where }) => query('SELECT IDGRUPMOD_FRONT FROM dbo.ROL_GRUPMOD_FRONT WHERE IDROL=@0 AND ACTIVO=1', [where.IDROL]) };
  const access = new AccessService({}, {}, {}, {}, {}, {}, { manager: { query } }, roleRepo, userRepo, {}, {});
  const impact = [];
  for (const row of relevant) {
    let flags = null;
    if (row.ESTATUS === 'ACTIVO') flags = await access.getEffectiveCrudPermissions({ sub: row.IDUSUARIO, roleId: row.IDROL }, 'DAT_JAA_CAT', 'datart', true);
    impact.push({ idUsuario: row.IDUSUARIO, username: row.USERNAME, estatus: row.ESTATUS, ruta: row.ruta.split('?')[0], eventos: Number(row.eventos), primero: row.primero, ultimo: row.ultimo, flags });
  }
  const result = { identity, utc: new Date().toISOString(), impact, limitations: 'AUDIT_LOG puede ser incompleto; registra respuestas exitosas, no demuestra contenido o sucursales del lote. GET no auditado; no modifica datos.' };
  fs.writeFileSync(path.join(root, 'outputs', 'crud_alta_masiva_impact_readonly_dev.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main().catch((e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; }).finally(() => pool.close());
