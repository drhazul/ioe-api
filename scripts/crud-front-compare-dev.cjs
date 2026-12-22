const fs = require('node:fs');
const assert = require('node:assert/strict');
const {
  getFrontBackendCandidates,
} = require('../src/modules/access/front-backend-catalog.ts');
function snapshot(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(data.identity, {
    db: 'IOEDESARROLLO',
    servidor: 'dd7842d7ba7e',
  });
  return data;
}
const [before, current] = process.argv.slice(2).map(snapshot);
const pair = (p) => p.IDGRUPMOD_FRONT + '/' + p.front;
const key = (p) => pair(p) + '/' + p.backend;
const flags = ['CAN_READ', 'CAN_CREATE', 'CAN_UPDATE', 'CAN_DELETE'];
const active = (data) => data.permisos.filter((p) => p.ACTIVO);
const rows = active(current);
const groups = Object.groupBy(rows, pair);
const gaps = [];
for (const [id, grants] of Object.entries(groups)) {
  const expected = getFrontBackendCandidates(grants[0].front);
  const actual = grants.map((p) => p.backend);
  const missing = expected.filter((b) => !actual.includes(b));
  const extra = actual.filter((b) => !expected.includes(b));
  const unequal = flags.filter(
    (f) => grants.some((p) => p[f]) && grants.some((p) => !p[f]),
  );
  if (missing.length || extra.length || unequal.length)
    gaps.push({ id, missing, extra, unequal });
}
function diff(from, to) {
  const index = new Map(active(to).map((p) => [key(p), p]));
  assert.equal(index.size, active(to).length);
  return active(from).flatMap((p) => {
    const changed = flags.filter((f) => p[f] && !index.get(key(p))?.[f]);
    return changed.length ? [{ key: key(p), changed }] : [];
  });
}
const fronts = new Map(
  current.front.filter((f) => f.ACTIVO).map((f) => [f.IDMOD_FRONT, f.CODIGO]),
);
const unconfigured = current.grupos_front
  .filter((g) => fronts.has(g.IDMOD_FRONT))
  .map((g) => pair({ ...g, front: fronts.get(g.IDMOD_FRONT) }))
  .filter((id) => !groups[id]);
const losses = diff(before, current);
// Los cortes antiguos no registraban el estado de los grupos.
const compareGroups = Array.isArray(before.grupos) && Array.isArray(current.grupos);
assert(!Array.isArray(before.grupos) || compareGroups, 'Falta estado de grupos en el corte actual');
function eligible(data) {
  const codes = new Map(data.front.filter(f => f.ACTIVO).map(f => [f.IDMOD_FRONT, f.CODIGO]));
  const modules = new Set(data.backend.filter(m => m.ACTIVO).map(m => m.CODIGO));
  const enabled = new Set(data.grupos?.filter(g => g.ACTIVO).map(g => g.IDGRUPMOD_FRONT));
  const links = new Set(data.grupos_front.filter(g => codes.has(g.IDMOD_FRONT))
    .map(g => pair({ ...g, front: codes.get(g.IDMOD_FRONT) })));
  return { permisos: active(data).filter(p =>
    (!compareGroups || enabled.has(p.IDGRUPMOD_FRONT)) &&
    links.has(pair(p)) && modules.has(p.backend)) };
}
const priorEligible = eligible(before);
const nowEligible = eligible(current);
const eligibleLosses = diff(priorEligible, nowEligible);
function userMatrix(data, eligibleRows) {
  if (!data.mapa || !data.asignaciones || !data.grupos) return null;
  const users = Object.groupBy(data.asignaciones, a => a.IDUSUARIO);
  const byGroup = Object.groupBy(eligibleRows.permisos, pair);
  const rights = new Set();
  const totals = new Set();
  for (const [id, assignments] of Object.entries(users)) {
    if (assignments.some(a => a.grupo === 0)) {
      totals.add(id);
      continue;
    }
    for (const [front, backends] of Object.entries(data.mapa)) {
      const grants = assignments.flatMap(a => byGroup[a.grupo + '/' + front] ?? [])
        .filter(p => backends.some(b => b.toUpperCase() === p.backend.trim().toUpperCase()));
      for (const flag of flags) {
        if (!grants.some(p => p[flag])) continue;
        for (const backend of backends) rights.add([id, front, backend, flag].join('/'));
      }
    }
  }
  return { users: Object.keys(users).length, totals, rights };
}
function userDelta(from, to) {
  const changes = [...from.totals].filter(id => !to.totals.has(id)).map(id => id + '/ACCESO_TOTAL');
  for (const right of from.rights) {
    if (!to.rights.has(right) && !to.totals.has(right.split('/')[0])) changes.push(right);
  }
  return changes;
}
const oldUsers = userMatrix(before, priorEligible);
const newUsers = userMatrix(current, nowEligible);
function branchMatrix(data, matrix) {
  if (!data.sucursales || !matrix) return null;
  const homes = new Set(), assignments = new Set(), sales = new Set();
  const byUser = Object.groupBy(data.sucursales, row => row.IDUSUARIO);
  assert.equal(Object.keys(byUser).length, matrix.users, 'Censo de sucursales incompleto');
  for (const [id, rows] of Object.entries(byUser)) {
    const home = rows[0].propia;
    if (home) homes.add(id + '/' + home);
    for (const row of rows) {
      if (row.modulo && row.suc) assignments.add([id, row.modulo, row.suc].join('/'));
    }
    // Solo Ventas aplica aquí la regla de respaldo de VentasService.
    if (matrix.totals.has(id) || !matrix.rights.has(id + '/MOD_VENTAS/MOD_VENTAS/CAN_READ')) continue;
    const explicit = rows.filter(r => r.modulo === 'MOD_VENTAS' && r.suc).map(r => r.suc);
    for (const suc of explicit.length ? explicit : [home]) {
      if (suc && suc !== '000') sales.add(id + '/' + suc);
    }
  }
  return { homes, assignments, sales };
}
// El desglose es diagnóstico: no supone que un vínculo sin permisos deba concederlos.
function unconfiguredDetail(id) {
  const slash = id.indexOf('/');
  const group = Number(id.slice(0, slash));
  const front = id.slice(slash + 1);
  function members(data) {
    if (!Array.isArray(data.asignaciones) || !Array.isArray(data.grupos)) return null;
    const enabled = data.grupos.some(g => g.IDGRUPMOD_FRONT === group && g.ACTIVO);
    const byUser = Object.groupBy(data.asignaciones, a => a.IDUSUARIO);
    const total = new Set(Object.entries(byUser).filter(([, a]) => a.some(x => x.grupo === 0)).map(([u]) => u));
    const nonTotal = new Set(Object.entries(byUser).filter(([u, a]) =>
      enabled && !total.has(u) && a.some(x => x.grupo === group)).map(([u]) => u));
    return { total, nonTotal };
  }
  const previous = members(before), currentMembers = members(current);
  const lost = (kind) => previous && currentMembers
    ? [...previous[kind]].filter(u => !currentMembers[kind].has(u)) : null;
  return {
    id,
    mappedCandidates: getFrontBackendCandidates(front),
    users: currentMembers ? {
      globalAccess: currentMembers.total.size,
      groupMembersWithoutGlobalAccess: currentMembers.nonTotal.size,
    } : null,
    baselineMembershipLosses: previous && currentMembers ? {
      globalAccess: lost('total'),
      groupMembersWithoutGlobalAccess: lost('nonTotal'),
    } : null,
    baselineFlagLosses: losses.filter(entry => entry.key.startsWith(id + '/')),
    baselineEligibleFlagLosses: eligibleLosses.filter(entry => entry.key.startsWith(id + '/')),
  };
}
const unconfiguredDetails = unconfigured.map(unconfiguredDetail);
const priorScope = branchMatrix(before, oldUsers);
const currentScope = branchMatrix(current, newUsers);
assert(!priorScope || currentScope, 'Faltan sucursales en el corte actual');
const branches = priorScope && currentScope ? Object.fromEntries(
  Object.entries(currentScope).map(([name, entries]) => {
    const previous = priorScope[name];
    const retainedByTotal = (entry, matrix) => name === 'sales' && matrix.totals.has(entry.split('/')[0]);
    return [name, {
      count: entries.size,
      losses: [...previous].filter(e => !entries.has(e) && !retainedByTotal(e, newUsers)),
      increases: [...entries].filter(e => !previous.has(e) && !retainedByTotal(e, oldUsers)),
    }];
  }),
) : null;
assert(!oldUsers || newUsers, 'Faltan datos de usuarios en el corte actual');
const users = oldUsers && newUsers ? {
  active: newUsers.users, totalAccess: newUsers.totals.size,
  individualFlags: newUsers.rights.size,
  losses: userDelta(oldUsers, newUsers), increases: userDelta(newUsers, oldUsers),
} : null;
console.log(
  JSON.stringify(
    {
      baseline: before.utc,
      utc: current.utc,
      active: rows.length,
      pairs: Object.keys(groups).length,
      gaps,
      losses,
      compareGroups,
      users,
      branches,
      eligibleRows: nowEligible.permisos.length,
      eligibleLosses,
      eligibleIncreases: diff(nowEligible, priorEligible),
      increases: diff(current, before),
      unconfigured,
      unconfiguredDetails,
    },
    null,
    2,
  ),
);
if (losses.length || gaps.length || eligibleLosses.length || users?.losses.length ||
    Object.values(branches ?? {}).some(b => b.losses.length || b.increases.length)) process.exitCode = 1;
