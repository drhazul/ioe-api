const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {
  getFrontBackendCandidates,
} = require('../src/modules/access/front-backend-catalog.ts');

const root = path.resolve(__dirname, '..');
const catalogPath = path.resolve(
  __dirname,
  '../src/modules/access/front-backend-catalog.ts',
);
const [snapshotArg, suffix = 'current'] = process.argv.slice(2);
if (!snapshotArg) {
  throw new Error(
    'Uso: node scripts/crud-front-catalog-gap-report.cjs <snapshot.json> [sufijo-salida]',
  );
}
if (!/^[a-z0-9_-]+$/i.test(suffix))
  throw new Error('Nombre de salida inválido');

const snapshotPath = path.resolve(process.cwd(), snapshotArg);
const snapshotBytes = fs.readFileSync(snapshotPath);
const snapshot = JSON.parse(snapshotBytes.toString('utf8'));
const catalogBytes = fs.readFileSync(catalogPath);
assert.deepEqual(snapshot.identity, {
  db: 'IOEDESARROLLO',
  servidor: 'dd7842d7ba7e',
});
for (const key of ['permisos', 'front', 'backend', 'grupos_front', 'grupos']) {
  if (!Array.isArray(snapshot[key]))
    throw new Error(`Snapshot sin arreglo ${key}`);
}

const code = (value) =>
  String(value ?? '')
    .trim()
    .toUpperCase();
const groupId = (value) => Number(value);
const linkKey = (group, front) => `${groupId(group)}/${code(front)}`;
const grantKey = (group, front, backend) =>
  `${linkKey(group, front)}/${code(backend)}`;
const groupById = new Map(
  snapshot.grupos.map((row) => [groupId(row.IDGRUPMOD_FRONT), row]),
);
const frontById = new Map(
  snapshot.front.map((row) => [Number(row.IDMOD_FRONT), row]),
);
const activeBackendCodes = new Set(
  snapshot.backend.filter((row) => row.ACTIVO).map((row) => code(row.CODIGO)),
);
const activeLinks = snapshot.grupos_front.flatMap((row) => {
  const id = groupId(row.IDGRUPMOD_FRONT);
  const group = groupById.get(id);
  const front = frontById.get(Number(row.IDMOD_FRONT));
  if (!group?.ACTIVO || !front?.ACTIVO) return [];
  return [
    {
      groupId: id,
      frontId: Number(row.IDMOD_FRONT),
      front: code(front.CODIGO),
    },
  ];
});
const activeLinkKeys = new Set(
  activeLinks.map((row) => linkKey(row.groupId, row.front)),
);
const activeFronts = snapshot.front.filter((row) => row.ACTIVO);
const activeFrontsWithoutMap = activeFronts
  .filter((row) => getFrontBackendCandidates(row.CODIGO).length === 0)
  .map((row) => ({ id: row.IDMOD_FRONT, codigo: row.CODIGO }));

const mappedLinks = [];
const unmappedLinks = [];
const invalidMappings = [];
for (const link of activeLinks) {
  const candidates = getFrontBackendCandidates(link.front).map(code);
  if (candidates.length === 0) {
    unmappedLinks.push({ groupId: link.groupId, front: link.front });
    continue;
  }
  mappedLinks.push(link);
  for (const backend of candidates) {
    if (!activeBackendCodes.has(backend)) {
      invalidMappings.push({
        front: link.front,
        backend,
        reason: 'BACKEND_INACTIVO_O_AUSENTE',
      });
    }
  }
}

const rowsByKey = new Map();
for (const row of snapshot.permisos) {
  const key = grantKey(row.IDGRUPMOD_FRONT, row.front, row.backend);
  const rows = rowsByKey.get(key) ?? [];
  rows.push(row);
  rowsByKey.set(key, rows);
}

const missing = [];
for (const link of mappedLinks) {
  for (const backend of getFrontBackendCandidates(link.front)) {
    const key = grantKey(link.groupId, link.front, backend);
    const rows = rowsByKey.get(key) ?? [];
    const active = rows.some((row) => row.ACTIVO);
    if (!active) {
      missing.push({
        groupId: link.groupId,
        front: link.front,
        backend,
        grantPresent: rows.length > 0,
        grantActive: false,
      });
    }
  }
}

const activeGrantsOutsideMap = snapshot.permisos
  .filter((row) => row.ACTIVO)
  .flatMap((row) => {
    const front = code(row.front);
    const candidates = getFrontBackendCandidates(front).map(code);
    const group = groupId(row.IDGRUPMOD_FRONT);
    if (
      !activeLinkKeys.has(linkKey(group, front)) ||
      !candidates.includes(code(row.backend))
    ) {
      return [{ groupId: group, front, backend: code(row.backend) }];
    }
    return [];
  });

const groupName = (id) => {
  const row = groupById.get(groupId(id));
  return row?.NOMBRE ?? row?.DESCRIPCION ?? null;
};
for (const row of unmappedLinks) row.groupName = groupName(row.groupId);
for (const row of missing) row.groupName = groupName(row.groupId);

const result = {
  generatedUtc: new Date().toISOString(),
  sourceSnapshot: path.basename(snapshotPath),
  sourceSnapshotSha256: crypto
    .createHash('sha256')
    .update(snapshotBytes)
    .digest('hex')
    .toUpperCase(),
  sourceCatalog: path.relative(root, catalogPath).replaceAll(path.sep, '/'),
  sourceCatalogSha256: crypto
    .createHash('sha256')
    .update(catalogBytes)
    .digest('hex')
    .toUpperCase(),
  identity: snapshot.identity,
  counts: {
    activeGroupFrontLinks: activeLinks.length,
    eligibleMappedPairs: mappedLinks.length,
    expectedMappedGrantRows: mappedLinks.reduce(
      (total, link) => total + getFrontBackendCandidates(link.front).length,
      0,
    ),
    unmappedActiveLinks: unmappedLinks.length,
    missingMappedGrantRows: missing.length,
    invalidMappings: invalidMappings.length,
    activeGrantsOutsideMap: activeGrantsOutsideMap.length,
    activeFrontsWithoutMap: activeFrontsWithoutMap.length,
  },
  missing,
  unmappedLinks,
  invalidMappings,
  activeGrantsOutsideMap,
  activeFrontsWithoutMap,
  limitations:
    'Solo compara catálogo fuente, grupos, vínculos y grants del snapshot. No certifica consumidores HTTP, reglas de endpoint, audiencia efectiva ni alcance de sucursal.',
};

const out = path.join(root, 'outputs', `crud_front_catalog_gap_${suffix}.json`);
fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
