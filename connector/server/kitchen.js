'use strict';
// Étape 3 — plan de cuisine. A layout puts cabinets and free-standing appliances against the walls of the relevé:
// each item names its wall and its distance `from` the left end of that wall (seen from inside, like the Faces).
// From it come the SketchUp positions (cabinets turned to face the room) and the kitchen sheet for AutoCAD:
// plan with footprints, and one elevation per wall with cabinets, fronts, worktop, networks and dimension chains.

const room = require('./room');
const cabinet = require('./cabinet');
const plans = require('./plans');

const FRONT = cabinet.COMMON_DEFAULTS.front_thickness;   // doors stand proud of the carcass (22 mm at Atet)
const WORKTOP_DEPTH = 600;                          // standard worktop, deeper only for deeper cabinets
const WORKTOP = 38;
const LAYERS = { ...plans.LAYERS, MEUBLES_BAS: 3, MEUBLES_HAUTS: 140, COLONNES: 6, ELECTROMENAGER: 8, PLAN_TRAVAIL: 2 };
const KIND_LAYER = { base: 'MEUBLES_BAS', wall: 'MEUBLES_HAUTS', tall: 'COLONNES' };

function wallIndex(r, ref) {
  if (typeof ref === 'number') { if (!r.walls[ref]) throw new Error(`Mur ${ref} inconnu.`); return ref; }
  const i = r.walls.findIndex((w) => w.name.toLowerCase() === String(ref).toLowerCase());
  if (i < 0) throw new Error(`Mur « ${ref} » introuvable. Murs du relevé : ${r.walls.map((w) => w.name).join(', ')}.`);
  return i;
}

// layout: { cabinets: [{ wall, from, z?, spec }], appliances: [{ wall, from, width, height, depth?, label }] }
function resolve(releve, layout) {
  const r = room.normalize(releve);
  const fr = room.frames(r);
  const cabs = (layout.cabinets || []).map((c) => {
    const wi = wallIndex(r, c.wall);
    const { spec } = cabinet.buildParts(c.spec);
    const z = c.z !== undefined ? Number(c.z) : spec.type === 'wall' ? 1500 : 0;
    const from = Number(c.from);
    const w = r.walls[wi];
    if (!(from >= 0) || from + spec.width > w.length + 0.5) throw new Error(`« ${spec.name} » dépasse ${w.name} (de ${from}, largeur ${spec.width}, mur ${w.length}).`);
    const { o, d, n, angle } = fr[wi];
    const x = o[0] + d[0] * from - n[0] * spec.depth, y = o[1] + d[1] * from - n[1] * spec.depth;
    return { wall: wi, from, z, spec, position: { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z, rot: angle } };
  });
  const apps = (layout.appliances || []).map((a, i) => {
    const wi = wallIndex(r, a.wall);
    const w = r.walls[wi];
    const item = { wall: wi, from: Number(a.from), width: Number(a.width), height: Number(a.height || 850), depth: Number(a.depth || 600),
      z: Number(a.z || 0), label: String(a.label || `Appareil ${i + 1}`) };
    if (!(item.from >= 0) || item.from + item.width > w.length + 0.5) throw new Error(`« ${item.label} » dépasse ${w.name}.`);
    return item;
  });
  checkOverlaps(r, cabs, apps);
  return { r, fr, cabs, apps };
}

// two items on the same wall and at overlapping heights must not share the same stretch of wall
function checkOverlaps(r, cabs, apps) {
  const items = [
    ...cabs.map((c) => ({ wall: c.wall, a: c.from, b: c.from + c.spec.width, z0: c.z, z1: c.z + c.spec.plinth + c.spec.height, name: c.spec.name })),
    ...apps.map((a) => ({ wall: a.wall, a: a.from, b: a.from + a.width, z0: a.z, z1: a.z + a.height, name: a.label })),
  ];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const p = items[i], q = items[j];
    if (p.wall === q.wall && p.a < q.b - 0.5 && q.a < p.b - 0.5 && p.z0 < q.z1 - 0.5 && q.z0 < p.z1 - 0.5)
      throw new Error(`« ${p.name} » et « ${q.name} » se chevauchent sur ${r.walls[p.wall].name}.`);
  }
}

// free-standing appliances as plain boxes for SketchUp (axis-aligned, the walls are square)
function applianceParts(res) {
  return res.apps.map((a) => {
    const { o, d } = res.fr[a.wall];
    return room.box(o, d, a.from, a.from + a.width, -a.depth, 0, a.z, a.z + a.height,
      { name: a.label, tag: 'Électroménager', color: [200, 205, 210], role: 'appliance' });
  });
}

// one worktop per wall, over the base cabinets and the under-counter appliances, 20 mm proud of the fronts
function worktopParts(res, color = [225, 220, 210]) {
  const out = [];
  res.r.walls.forEach((w, wi) => {
    const bases = res.cabs.filter((c) => c.wall === wi && c.spec.type === 'base');
    if (!bases.length) return;
    const top = Math.max(...bases.map((c) => c.z + c.spec.plinth + c.spec.height));
    const spans = [...bases.map((c) => [c.from, c.from + c.spec.width]),
      ...res.apps.filter((a) => a.wall === wi && a.z + a.height <= top + 1).map((a) => [a.from, a.from + a.width])];
    const a = Math.min(...spans.map((s) => s[0])), b = Math.max(...spans.map((s) => s[1]));
    const depth = Math.max(WORKTOP_DEPTH, Math.max(...bases.map((c) => c.spec.depth)) + FRONT + 20);
    const { o, d } = res.fr[wi];
    out.push(room.box(o, d, a, b, -depth, 0, top, top + WORKTOP, { name: `Plan de travail ${w.name}`, tag: 'Plan de travail', color, role: 'worktop' }));
  });
  return out;
}

function frontLines(s, layer, x, y, w, h, spec) {
  const n = spec.fronts === 'none' ? 0 : Math.max(1, spec.front_count || 1);
  if (spec.fronts === 'drawers') for (let k = 1; k < n; k++) s.line(layer, x, y + (h * k) / n, x + w, y + (h * k) / n);
  else if (n > 0) {
    for (let k = 1; k < n; k++) s.line(layer, x + (w * k) / n, y, x + (w * k) / n, y + h);
    for (let k = 0; k < n; k++) {                    // hinge side marks, like the opening triangles of a façade drawing
      const x0 = x + (w * k) / n, x1 = x + (w * (k + 1)) / n, left = n === 1 || k % 2 === 0;
      s.line(layer, left ? x1 : x0, y + h / 2, left ? x0 : x1, y + h);
      s.line(layer, left ? x1 : x0, y + h / 2, left ? x0 : x1, y);
    }
  }
}

function chain(s, xs, y, yRef) {
  const u = [...new Set(xs.map((v) => Math.round(v)))].sort((a, b) => a - b);
  for (let i = 0; i + 1 < u.length; i++) s.dimH(u[i], u[i + 1], y, yRef, 60);
}

// only: undefined = whole sheet (plan + elevations), 'plan' = plan alone, a wall index = that elevation alone
function kitchenToDxf(releve, layout, title, only) {
  return kitchenSheet(releve, layout, title, only).dxf();
}

function kitchenSheet(releve, layout, title, only) {
  const res = resolve(releve, layout);
  const { r, fr, cabs, apps } = res;
  const s = new plans.Sheet(LAYERS);
  const withPlan = only === undefined || only === 'plan';
  const plan = withPlan ? plans.drawPlan(s, r, 0, 0, title || `PLAN TECHNIQUE CUISINE — ${r.client || r.name}`) : { x0: 0, y0: 0, x1: 0, y1: 0 };
  if (withPlan) {
  // footprints in plan
  for (const c of cabs) {
    const { o, d } = fr[c.wall];
    const b = room.box(o, d, c.from, c.from + c.spec.width, -(c.spec.depth + FRONT), 0, 0, 1);
    s.rect(KIND_LAYER[c.spec.type], b.x, b.y, b.dx, b.dy);
    const cx = b.x + b.dx / 2, cy = b.y + b.dy / 2;
    if (c.spec.type !== 'wall') s.text('TEXTE', cx, cy - 30, 55, `${c.spec.width}`, { align: 'center', rot: d[1] !== 0 ? 90 : 0 });
  }
  for (const a of apps) {
    const { o, d } = fr[a.wall];
    const b = room.box(o, d, a.from, a.from + a.width, -a.depth, 0, 0, 1);
    s.rect('ELECTROMENAGER', b.x, b.y, b.dx, b.dy);
    s.line('ELECTROMENAGER', b.x, b.y, b.x + b.dx, b.y + b.dy);
    s.line('ELECTROMENAGER', b.x, b.y + b.dy, b.x + b.dx, b.y);
  }
  }
  if (only === 'plan') return s;
  let x = plan.x0 + r.thickness;
  const yElev = withPlan ? plan.y0 - 1900 - Math.max(...r.walls.map((w) => w.height)) : 0;
  r.walls.forEach((w, wi) => {
    const mine = cabs.filter((c) => c.wall === wi), myApps = apps.filter((a) => a.wall === wi);
    if (!mine.length && !myApps.length) return;                 // only the walls that receive furniture
    if (only !== undefined && only !== wi) return;
    x = plans.drawElevation(s, r, w, x, yElev, (sh, ox, oy) => {
      const bases = [], uppers = [];
      for (const c of mine) {
        const sp = c.spec, cx = ox + c.from, z0 = oy + c.z, layer = KIND_LAYER[sp.type];
        if (sp.plinth > 0) sh.rect(layer, cx, z0, sp.width, sp.plinth);
        sh.rect(layer, cx, z0 + sp.plinth, sp.width, sp.height);
        frontLines(sh, layer, cx, z0 + sp.plinth, sp.width, sp.height, sp);
        sh.text('TEXTE', cx + sp.width / 2, z0 + sp.plinth + sp.height / 2 - 30, 55, sp.name, { align: 'center' });
        (sp.type === 'base' ? bases : uppers).push(c.from, c.from + sp.width);
      }
      for (const a of myApps) {
        sh.rect('ELECTROMENAGER', ox + a.from, oy + a.z, a.width, a.height);
        sh.text('TEXTE', ox + a.from + a.width / 2, oy + a.z + a.height / 2, 60, a.label, { align: 'center' });
        bases.push(a.from, a.from + a.width);
      }
      const baseCabs = mine.filter((c) => c.spec.type === 'base');
      if (baseCabs.length) {
        const top = Math.max(...baseCabs.map((c) => c.z + c.spec.plinth + c.spec.height));
        const a = Math.min(...baseCabs.map((c) => c.from)), b = Math.max(...baseCabs.map((c) => c.from + c.spec.width));
        sh.rect('PLAN_TRAVAIL', ox + a, oy + top, b - a, WORKTOP);
        sh.dimV(oy, oy + top + WORKTOP, ox + w.length + r.thickness + 110, ox + w.length + r.thickness);
        const hauts = mine.filter((c) => c.spec.type === 'wall');
        if (hauts.length) {
          const hz = Math.min(...hauts.map((c) => c.z)), ht = Math.max(...hauts.map((c) => c.z + c.spec.height));
          sh.dimV(oy + top + WORKTOP, oy + hz, ox + w.length + r.thickness + 110, ox + w.length + r.thickness);
          sh.dimV(oy + hz, oy + ht, ox + w.length + r.thickness + 110, ox + w.length + r.thickness);
        }
      }
      if (bases.length) chain(sh, bases.map((v) => ox + v), oy + 1000, oy + 900);
      if (uppers.length) chain(sh, uppers.map((v) => ox + v), oy + w.height - 120, oy + w.height - 200);
    });
  });
  if (withPlan) s.text('A_VERIFIER', plan.x0, yElev - 1700, 90, 'Proposition d\'implantation à valider par le client. Les éléments marqués (?) viennent du relevé et restent à confirmer.');
  return s;
}

// camera views for the renders: one per furnished wall, from the far side of the room, plus an overall view
function renderViews(res) {
  const pts = res.fr.flatMap((f) => [f.o]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const bb = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const views = [];
  res.fr.forEach((f, wi) => {
    if (!res.cabs.some((c) => c.wall === wi) && !res.apps.some((a) => a.wall === wi)) return;
    const L = f.wall.length, mid = [f.o[0] + f.d[0] * L / 2, f.o[1] + f.d[1] * L / 2];
    const inward = [-f.n[0], -f.n[1]];
    const depth = inward[0] ? (inward[0] > 0 ? bb.x1 - mid[0] : mid[0] - bb.x0) : (inward[1] > 0 ? bb.y1 - mid[1] : mid[1] - bb.y0);
    const back = Math.max(1500, depth - 250);
    views.push({ name: f.wall.name, eye: [mid[0] + inward[0] * back, mid[1] + inward[1] * back, 1600], target: [mid[0], mid[1], 1150], fov: 68 });
  });
  // overall: from the corner farthest from the furniture, looking at its centre
  const furn = res.cabs.map((c) => [c.position.x, c.position.y]);
  const cx = furn.reduce((s, p) => s + p[0], 0) / furn.length, cy = furn.reduce((s, p) => s + p[1], 0) / furn.length;
  const corners = [[bb.x0, bb.y0], [bb.x0, bb.y1], [bb.x1, bb.y0], [bb.x1, bb.y1]];
  const far = corners.sort((p, q) => Math.hypot(q[0] - cx, q[1] - cy) - Math.hypot(p[0] - cx, p[1] - cy))[0];
  const k = 0.12;
  views.push({ name: 'Perspective', eye: [far[0] + (cx - far[0]) * k, far[1] + (cy - far[1]) * k, 2250], target: [cx, cy, 800], fov: 75 });
  return views;
}

// ------------------------------------------------------------------ runs (I / L / U builder, no x/y to type)
// A run is the ordered list of modules along one wall, left to right seen from inside:
//   { wall, base: [item], wall_units: [item], start?, align?: 'start'|'end' }
//   item: { type: 'base'|'tall'|'wall'|'appliance'|'gap', width, name?, fronts?, front_count?, shelves?, height?, depth?, z?, label? }
// Positions follow one another. At a corner shared by two runs (wall i's right end meets wall i+1's left end on a
// right turn), the run listed first owns the corner: its modules go into it, the other run starts (or ends) one
// module depth away. Wall units skip over tall units and tall appliances of the same run.

// a rectangular room when there is no relevé: I = Face 1; L = Face 1 + Face 2; U = Face 4 (left), Face 1 (back), Face 2 (right)
function roomFromShape({ shape = 'L', a = 3600, b = 3000, height = 2500, client = '' } = {}) {
  const A = Number(a), B = Number(b);
  if (!(A >= 600 && B >= 600)) throw new Error('Pièce : donnez les longueurs des murs (au moins 600 mm).');
  return { name: `Pièce ${String(shape).toUpperCase()}`, client, height: Number(height) || 2500, thickness: 150,
    walls: [A, B, A, B].map((length, i) => ({ name: `Face ${i + 1}`, length, turn: 'right', openings: [], points: [] })) };
}

const TALL_APPLIANCE = 1400;
const autoName = { base: 'Bas', tall: 'Colonne', wall: 'Haut' };

function itemDepth(it) {
  if (it.type === 'gap') return 0;
  if (it.type === 'appliance') return Number(it.depth || 600);
  return cabinet.buildParts(itemSpec(it, 'x')).spec.depth + FRONT;
}
function itemSpec(it, name) {
  const s = { name, type: it.type, width: Number(it.width) };
  for (const k of ['height', 'depth', 'fronts', 'front_count', 'shelves', 'plinth', 'material', 'thickness']) if (it[k] !== undefined && it[k] !== '') s[k] = it[k];
  return s;
}

// -> { releve-normalised r, layout {cabinets, appliances}, report: [{ wall, line, start, end, used, free }], warnings }
function expandRuns(releve, runs) {
  const r = room.normalize(releve);
  const n = r.walls.length;
  const R = (runs || []).map((run, k) => ({ ...run, k, wi: wallIndex(r, run.wall) }));
  const byWall = new Map(R.map((run) => [run.wi, run]));
  if (byWall.size !== R.length) throw new Error('Deux rangées sur le même mur : regroupez-les.');
  const closed = n >= 3;
  const cornerAfter = (i) => r.walls[i].turn === 'right' && (closed || i < n - 1);   // wall i end meets wall i+1 start
  const next = (i) => (i + 1) % n, prev = (i) => (i - 1 + n) % n;
  const placed = new Map();            // `${wi}:${line}` -> [{a, b, depth}]
  const names = new Set();
  const uniq = (s) => { let x = s, k = 2; while (names.has(x.toLowerCase())) x = `${s} (${k++})`; names.add(x.toLowerCase()); return x; };
  const layout = { cabinets: [], appliances: [] };
  const report = [], warnings = [];

  // depth the owner's modules take at a corner on a line: 0 when none comes closer to the corner than `need`
  // (the depth of the modules that would go there), so they cannot collide
  const ownerDepth = (wi, line, atEnd, need) => {
    const list = [...(placed.get(`${wi}:${line}`) || []), ...(line === 'wall' ? placed.get(`${wi}:tall`) || [] : [])];
    const L = r.walls[wi].length;
    const hit = list.filter((p) => (atEnd ? p.b > L - need + 0.5 : p.a < need - 0.5));
    return Math.max(0, ...hit.map((p) => p.depth));
  };

  for (const run of R) {
    const L = r.walls[run.wi].length;
    const pIdx = prev(run.wi), nIdx = next(run.wi);
    const leftOwner = n > 1 && cornerAfter(pIdx) && byWall.has(pIdx) && byWall.get(pIdx).k < run.k ? pIdx : null;
    const rightOwner = n > 1 && cornerAfter(run.wi) && byWall.has(nIdx) && byWall.get(nIdx).k < run.k ? nIdx : null;
    const leftShared = n > 1 && cornerAfter(pIdx) && byWall.has(pIdx);
    const rightShared = n > 1 && cornerAfter(run.wi) && byWall.has(nIdx);
    const align = run.align || (run.start !== undefined && run.start !== null && run.start !== '' ? 'start' : rightShared && !leftShared ? 'end' : 'start');
    const tallSpans = [];
    for (const line of ['base', 'wall']) {
      const items = (line === 'base' ? run.base : run.wall_units) || [];
      const need = Math.max(0, ...items.map(itemDepth), ...(line === 'wall' ? ((run.base || []).filter((it) => it.type === 'tall')).map(itemDepth) : []));
      const fixed = run.start !== undefined && run.start !== null && run.start !== '';     // explicit start: no corner offset
      const lo = fixed ? Number(run.start) : leftOwner !== null ? ownerDepth(leftOwner, line, true, need) : 0;
      const hi = L - (rightOwner !== null ? ownerDepth(rightOwner, line, false, need) : 0);
      // sequential widths, skipping the tall spans for wall units
      const spans = [];
      let x = lo;
      for (const it of items) {
        const w = Number(it.width);
        if (!(w > 0)) throw new Error(`${r.walls[run.wi].name} : un module sans largeur.`);
        if (line === 'wall' && it.type !== 'gap') for (const t of tallSpans) if (x < t.b - 0.5 && x + w > t.a + 0.5) x = t.b;
        spans.push({ it, a: x, b: x + w });
        x += w;
      }
      const used = spans.length ? spans[spans.length - 1].b - lo : 0;
      let shift = 0;
      if (align === 'end' && spans.length) shift = Math.max(0, hi - spans[spans.length - 1].b);
      const list = [];
      for (const s of spans) {
        const a = Math.round((s.a + shift) * 10) / 10, it = s.it;
        if (it.type === 'gap') continue;
        const depth = itemDepth(it);
        list.push({ a, b: a + Number(it.width), depth });
        if (it.type === 'appliance') {
          const h = Number(it.height || 850);
          layout.appliances.push({ wall: r.walls[run.wi].name, from: a, width: Number(it.width), height: h, depth: Number(it.depth || 600), z: Number(it.z || 0), label: uniq(it.label || it.name || 'Appareil') });
          if (line === 'base' && h > TALL_APPLIANCE) tallSpans.push({ a, b: a + Number(it.width) });
        } else {
          const type = line === 'wall' ? 'wall' : it.type === 'wall' ? 'base' : it.type;
          const nm = uniq(it.name || `${autoName[type]} ${it.width}`);
          const c = { wall: r.walls[run.wi].name, from: a, spec: itemSpec({ ...it, type }, nm) };
          if (it.z !== undefined && it.z !== '') c.z = Number(it.z);
          layout.cabinets.push(c);
          if (type === 'tall') { tallSpans.push({ a, b: a + Number(it.width) }); placed.set(`${run.wi}:tall`, [...(placed.get(`${run.wi}:tall`) || []), { a, b: a + Number(it.width), depth }]); }
        }
      }
      placed.set(`${run.wi}:${line}`, list);
      const end = spans.length ? spans[spans.length - 1].b + shift : lo;
      const free = Math.round(hi - lo - used);
      report.push({ wall: run.wi, name: r.walls[run.wi].name, line, start: Math.round(lo), end: Math.round(hi), used: Math.round(used), free });
      if (end > hi + 0.5) warnings.push(`${r.walls[run.wi].name}, ${line === 'base' ? 'bas' : 'hauts'} : ${Math.round(end - hi)} mm de trop (place ${Math.round(hi - lo)} mm, modules ${Math.round(used)} mm).`);
    }
  }
  return { r, layout, report, warnings };
}

// everything the app needs to draw a top view: walls, openings, points and each module's footprint
function planGeometry(res) {
  const walls = res.fr.map((f, i) => ({ name: res.r.walls[i].name, length: res.r.walls[i].length, o: f.o, d: f.d, n: f.n, uncertain: res.r.walls[i].uncertain,
    openings: res.r.walls[i].openings.map((o) => ({ kind: o.kind, from: o.from, width: o.width, uncertain: o.uncertain })),
    points: res.r.walls[i].points.map((p) => ({ kind: p.kind, from: p.from, uncertain: p.uncertain })) }));
  const items = [
    ...res.cabs.map((c) => ({ wall: c.wall, from: c.from, width: c.spec.width, depth: c.spec.depth + (c.spec.type === 'tall' || c.spec.type === 'base' || c.spec.type === 'wall' ? FRONT : 0), kind: c.spec.type, name: c.spec.name, z: c.z })),
    ...res.apps.map((a) => ({ wall: a.wall, from: a.from, width: a.width, depth: a.depth, kind: 'appliance', name: a.label, z: a.z })),
  ];
  return { walls, items };
}

module.exports = { resolve, applianceParts, worktopParts, renderViews, kitchenToDxf, kitchenSheet, LAYERS, roomFromShape, expandRuns, planGeometry };
