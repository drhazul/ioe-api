const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, 'outputs', name), 'utf8'));
const before = read('crud_front_preflight_readonly_actual.json');
const after = read('crud_front_preflight_readonly_postunion.json');
for (const s of [before, after]) {
  if (s.identity?.db !== 'IOEDESARROLLO' || s.identity?.servidor !== 'dd7842d7ba7e') throw new Error('Identidad no coincide');
}
const key = (r) => JSON.stringify([r.IDGRUPMOD_FRONT, r.front, r.backend]);
const index = (rows) => {
  const map = new Map(rows.map((r) => [key(r), r]));
  if (map.size !== rows.length) throw new Error('Claves duplicadas en captura');
  return map;
};
const oldRows = index(before.permisos), newRows = index(after.permisos);
const removed = [], added = [], changes = [];
for (const [id, row] of oldRows) {
  const next = newRows.get(id);
  if (!next) { removed.push(JSON.parse(id)); continue; }
  for (const field of ['CAN_READ', 'CAN_CREATE', 'CAN_UPDATE', 'CAN_DELETE', 'ACTIVO']) {
    if (row[field] !== next[field]) changes.push({ key: JSON.parse(id), field, before: row[field], after: next[field] });
  }
}
for (const id of newRows.keys()) if (!oldRows.has(id)) added.push(JSON.parse(id));
const other = {};
for (const field of ['front', 'backend', 'grupos_front']) {
  other[field] = JSON.stringify(before[field]) === JSON.stringify(after[field]);
}
const losses = changes.filter((c) => c.before === true && c.after === false);
const result = { identity: after.identity, before: before.utc, after: after.utc, rowCountBefore: oldRows.size, rowCountAfter: newRows.size, removed, added, changes, losses, catalogIdentical: other, limitations: 'Compara filas y catálogos capturados; no compara membresías, sucursales, acciones, HTTP ni clientes.' };
const out = path.join(root, 'outputs', 'crud_front_diff_postunion.json');
fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
process.stdout.write(JSON.stringify(result) + '\n');
