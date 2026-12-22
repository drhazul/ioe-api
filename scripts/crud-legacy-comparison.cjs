const normalize = s => String(s).trim().toUpperCase();

// No inferir enlaces por nombre ni sumar permisos de distintos Front para autorizar.
function classify(individual, assigned, candidates) {
  const rows = new Map();
  for (const {IDUSUARIO, ...diff} of individual) {
    const fronts = assigned.filter(a => a.IDUSUARIO===IDUSUARIO &&
      candidates(normalize(a.front)).some(code=>normalize(code)===normalize(diff.backend)))
      .map(a=>normalize(a.front)).sort();
    let status = 'review';
    if (!fronts.length && diff.frontUnionRCUD==='0000') status='outside_assigned_fronts';
    if (fronts.length===1 && diff.oldRCUD==='1111') {
      if (fronts[0]==='DAT_CONT_CAPTURA' && normalize(diff.backend)==='CAPTURAS' &&
          diff.frontUnionRCUD==='1100') status='capture_read_create';
      if (fronts[0]==='MOD_VENTAS' && normalize(diff.backend)==='MOD_VENTAS' &&
          diff.frontUnionRCUD==='1110') status='sales_read_create_update';
    }
    const key=JSON.stringify([diff,fronts,status]);
    if (!rows.has(key)) rows.set(key,{...diff,fronts,status,users:0});
    rows.get(key).users++;
  }
  return [...rows.values()];
}

function checkGroups(grants,candidates,memberships=[],configured=[]) {
  const grouped=new Map();
  for (const row of grants) {
    const key=row.gid+'/'+normalize(row.front);
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(row);
  }
  const active=new Map(memberships.map(row=>[row.gid+'/'+normalize(row.front),row]));
  const keys=new Set([...active.keys(),...grouped.keys()]);
  const errors=[];
  let mappedGroupFronts=0,unmappedGroupFronts=0;
  for (const groupFront of keys) {
    const rows=grouped.get(groupFront) ?? [];
    const member=active.get(groupFront) ?? rows[0];
    const expected=candidates(normalize(member.front)).map(normalize).sort();
    if(expected.length)mappedGroupFronts++;else unmappedGroupFronts++;
    const actual=rows.map(r=>normalize(r.backend)).sort();
    const union=[0,1,2,3].map(i=>rows.some(r=>r.flags[i]==='1')?'1':'0').join('');
    if (JSON.stringify(expected)!==JSON.stringify(actual) || rows.some(r=>r.flags!==union)) {
      errors.push({groupFront,front:member.front,expected,actual,union,
        issue:actual.length===0?'no_active_backend_grants':'mapping_or_flag_mismatch'});
    }
  }
  const effectiveKeys=new Set(memberships.map(row=>row.gid+'/'+normalize(row.front)));
  const configuredKeys=new Set(configured.map(row=>row.gid+'/'+normalize(row.front)));
  return {pairs:grants.length,groupFronts:keys.size,mappedGroupFronts,unmappedGroupFronts,
    configuredGroupFronts:configuredKeys.size,configuredWithoutActiveUsers:[...configuredKeys].filter(key=>!effectiveKeys.has(key)).length,errors};
}
module.exports={classify,checkGroups};
