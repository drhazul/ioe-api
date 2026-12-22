const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..', 'outputs');
const a = JSON.parse(fs.readFileSync(path.join(root, 'crud_front_preflight_readonly_postunion.json')));
const b = JSON.parse(fs.readFileSync(path.join(root, 'crud_front_preflight_readonly_grupo3post.json')));
for (const s of [a,b]) if (s.identity?.db !== 'IOEDESARROLLO' || s.identity?.servidor !== 'dd7842d7ba7e') throw new Error('Destino incorrecto');
const key = r => JSON.stringify([r.IDGRUPMOD_FRONT, r.front, r.backend]);
const map = new Map(a.permisos.map(r => [key(r),r]));
if (map.size !== a.permisos.length || new Set(b.permisos.map(key)).size !== b.permisos.length) throw new Error('Claves duplicadas');
const added=[], changed=[], removed=[];
for (const row of b.permisos) {
  const id=key(row), old=map.get(id);
  if (!old) added.push(row);
  else {
    for (const field of ['CAN_READ','CAN_CREATE','CAN_UPDATE','CAN_DELETE','ACTIVO'])
      if (old[field] !== row[field]) changed.push({key:JSON.parse(id),field,before:old[field],after:row[field]});
    map.delete(id);
  }
}
for (const id of map.keys()) removed.push(JSON.parse(id));
const report={identity:b.identity,before:a.utc,after:b.utc,added,removed,changed,losses:changed.filter(r=>r.before===true&&r.after===false),limitations:'Comparación de filas CRUD; no cubre membresías ni sucursales.'};
const out=path.join(root,'crud_front_diff_grupo3.json');
fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
process.stdout.write(JSON.stringify({added:added.length,removed:removed.length,changed:changed.length,losses:report.losses.length,output:out})+'\n');
