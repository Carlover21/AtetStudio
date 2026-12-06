'use strict';
// Étape 2 — plans techniques de l'existant, from the saved relevé: one DXF (R12, mm) with the floor plan and one
// elevation per wall seen from inside the room, dimensioned in the way of Atet's AutoCAD sheets (overall length
// and height, every opening and every network point measured from the left end and from the floor).
// Everything is plain LINE / POLYLINE / SOLID / TEXT on named layers, so AutoCAD opens it without surprises.

const room = require('./room');

const LAYERS = { MURS: 7, OUVERTURES: 4, RESEAUX_GAZ: 2, RESEAUX_EAU: 5, RESEAUX_ELEC: 1, RESEAUX_AUTRES: 6, COTES: 5, TEXTE: 7, A_VERIFIER: 30, CADRE: 8 };
const POINT_LAYER = { gaz: 'RESEAUX_GAZ', eau: 'RESEAUX_EAU', evacuation: 'RESEAUX_EAU', prise: 'RESEAUX_ELEC', compteur: 'RESEAUX_ELEC' };

const f = (n) => Number(n).toFixed(2);
const pairs = (list) => list.map(([c, v]) => `${String(c).padStart(3)}\r\n${v}`).join('\r\n');

class Sheet {
  constructor(layers = LAYERS) { this.e = []; this.layers = layers; }
  line(layer, x1, y1, x2, y2) { this.e.push([0, 'LINE'], [8, layer], [10, f(x1)], [20, f(y1)], [30, f(0)], [11, f(x2)], [21, f(y2)], [31, f(0)]); }
  rect(layer, x, y, w, h) {
    this.e.push([0, 'POLYLINE'], [8, layer], [66, 1], [70, 1], [10, f(0)], [20, f(0)], [30, f(0)]);
    for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) this.e.push([0, 'VERTEX'], [8, layer], [10, f(px)], [20, f(py)], [30, f(0)]);
    this.e.push([0, 'SEQEND'], [8, layer]);
  }
  solid(layer, x, y, w, h) {                               // filled rectangle (SOLID corner order is 1-2-4-3)
    this.e.push([0, 'SOLID'], [8, layer], [10, f(x)], [20, f(y)], [30, f(0)], [11, f(x + w)], [21, f(y)], [31, f(0)],
      [12, f(x)], [22, f(y + h)], [32, f(0)], [13, f(x + w)], [23, f(y + h)], [33, f(0)]);
  }
  text(layer, x, y, h, value, { align = 'left', rot = 0 } = {}) {
    const just = { left: 0, center: 1, right: 2 }[align];
    // the file is written in Windows-1252 (AutoCAD's ANSI code page): keep the text inside it
    const clean = String(value).replace(/[\r\n]/g, ' ').replace(/[—–]/g, '-').replace(/[’‘]/g, "'").replace(/[^\x20-\xFF]/g, '?');
    const out = [[0, 'TEXT'], [8, layer], [10, f(x)], [20, f(y)], [30, f(0)], [40, f(h)], [1, clean]];
    if (rot) out.push([50, f(rot)]);
    if (just) out.push([72, just], [11, f(x)], [21, f(y)], [31, f(0)]);
    this.e.push(...out);
  }
  // horizontal dimension from x1 to x2, dimension line at y, extension lines from yRef
  dimH(x1, x2, y, yRef, h = 70) {
    if (Math.abs(x2 - x1) < 1) return;
    const L = 'COTES';
    this.line(L, x1, yRef, x1, y + (y > yRef ? 40 : -40));
    this.line(L, x2, yRef, x2, y + (y > yRef ? 40 : -40));
    this.line(L, x1, y, x2, y);
    for (const x of [x1, x2]) this.line(L, x - 25, y - 25, x + 25, y + 25);
    this.text(L, (x1 + x2) / 2, y + 25, h, Math.round(Math.abs(x2 - x1)), { align: 'center' });
  }
  dimV(y1, y2, x, xRef, h = 70) {
    if (Math.abs(y2 - y1) < 1) return;
    const L = 'COTES';
    this.line(L, xRef, y1, x + (x > xRef ? 40 : -40), y1);
    this.line(L, xRef, y2, x + (x > xRef ? 40 : -40), y2);
    this.line(L, x, y1, x, y2);
    for (const y of [y1, y2]) this.line(L, x - 25, y - 25, x + 25, y + 25);
    this.text(L, x - 25, (y1 + y2) / 2, h, Math.round(Math.abs(y2 - y1)), { align: 'center', rot: 90 });
  }
  dxf() {
    const LAYERS = this.layers;
    const names = Object.keys(LAYERS);
    const tables = [[0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LTYPE'], [70, 1],
      [0, 'LTYPE'], [2, 'CONTINUOUS'], [70, 0], [3, 'Solid line'], [72, 65], [73, 0], [40, 0.0], [0, 'ENDTAB'],
      [0, 'TABLE'], [2, 'LAYER'], [70, names.length]];
    for (const n of names) tables.push([0, 'LAYER'], [2, n], [70, 0], [62, LAYERS[n]], [6, 'CONTINUOUS']);
    tables.push([0, 'ENDTAB'], [0, 'ENDSEC']);
    return [pairs([[0, 'SECTION'], [2, 'HEADER'], [9, '$ACADVER'], [1, 'AC1009'], [9, '$DWGCODEPAGE'], [3, 'ANSI_1252'], [9, '$INSUNITS'], [70, 4], [0, 'ENDSEC']]),
      pairs(tables), pairs([[0, 'SECTION'], [2, 'ENTITIES'], ...this.e, [0, 'ENDSEC'], [0, 'EOF']])].join('\r\n') + '\r\n';
  }
}

const mark = (label, uncertain) => `${label}${uncertain ? ' (?)' : ''}`;

// Floor plan, from the same wall pieces SketchUp draws, so plan and 3D always agree.
function drawPlan(s, r, ox, oy, title = `PLAN DE L'EXISTANT — ${r.name}`) {
  const { parts } = room.buildParts(r);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of parts) {
    const layer = p.role === 'wall' ? 'MURS' : p.role === 'window' ? 'OUVERTURES' : null;
    if (p.role === 'wall') { s.solid('MURS', ox + p.x, oy + p.y, p.dx, p.dy); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.dx); y1 = Math.max(y1, p.y + p.dy); }
    else if (layer) s.rect(layer, ox + p.x, oy + p.y, p.dx, p.dy);
  }
  // walls again in the plan's own frame to place names and inside dimensions
  const DIRS = [[1, 0], [0, -1], [-1, 0], [0, 1]];
  let o = [0, 0], di = 0;
  for (const w of r.walls) {
    const d = DIRS[di], n = [-d[1], d[0]];
    const a = [ox + o[0], oy + o[1]], b = [a[0] + d[0] * w.length, a[1] + d[1] * w.length];
    const off = -350;                                          // inside the room
    const da = [a[0] + n[0] * off, a[1] + n[1] * off], db = [b[0] + n[0] * off, b[1] + n[1] * off];
    s.line('COTES', da[0], da[1], db[0], db[1]);
    for (const p of [da, db]) s.line('COTES', p[0] - 25, p[1] - 25, p[0] + 25, p[1] + 25);
    const mid = [(da[0] + db[0]) / 2, (da[1] + db[1]) / 2];
    const rot = d[1] !== 0 ? 90 : 0;
    s.text('COTES', mid[0] + n[0] * 60, mid[1] + n[1] * 60, 90, mark(w.length, w.uncertain), { align: 'center', rot });
    const wm = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];           // outside the wall, clear of its thickness
    const lab = [wm[0] + n[0] * (r.thickness + 250) + (rot ? 40 : 0), wm[1] + n[1] * (r.thickness + 250) - (rot ? 0 : 40)];
    s.text('TEXTE', lab[0], lab[1], 120, w.name, { align: 'center', rot });
    for (const p of w.points) {
      const c = [a[0] + d[0] * p.from - n[0] * 60, a[1] + d[1] * p.from - n[1] * 60];
      s.rect(POINT_LAYER[p.kind] || 'RESEAUX_AUTRES', c[0] - 40, c[1] - 40, 80, 80);
    }
    o = [o[0] + d[0] * w.length, o[1] + d[1] * w.length];
    di = (di + (w.turn === 'right' ? 1 : 3)) % 4;
  }
  s.text('TEXTE', ox + x0, oy + y1 + 800, 180, title);
  s.text('TEXTE', ox + x0, oy + y1 + 580, 100, `Hauteur sous plafond ${r.height} mm${r.client ? ` — Client : ${r.client}` : ''}`);
  return { x0: ox + x0, y0: oy + y0, x1: ox + x1, y1: oy + y1 };
}

// One wall seen from inside: x = distance from the left end, y = height. `extra(s, ox, oy)` draws on top (the kitchen).
function drawElevation(s, r, w, ox, oy, extra) {
  if (extra) extra(s, ox, oy);
  const t = r.thickness, L = w.length, H = w.height;
  s.solid('MURS', ox - t, oy, t, H);                             // the two side walls, black like Atet's sheets
  s.solid('MURS', ox + L, oy, t, H);
  s.line('MURS', ox - t, oy, ox + L + t, oy);                     // floor
  s.line('MURS', ox, oy + H, ox + L, oy + H);                     // ceiling
  s.rect('CADRE', ox, oy, L, H);
  let rowTop = oy + H + 250, rowBottom = oy - 250;
  for (const op of w.openings) {
    const layer = op.uncertain ? 'A_VERIFIER' : 'OUVERTURES';
    s.rect(layer, ox + op.from, oy + op.sill, op.width, op.top - op.sill);
    if (op.kind === 'fenetre') { s.line(layer, ox + op.from, oy + op.sill, ox + op.from + op.width, oy + op.top); s.line(layer, ox + op.from, oy + op.top, ox + op.from + op.width, oy + op.sill); }
    s.text('TEXTE', ox + op.from + op.width / 2, oy + op.top + 60, 70, mark(op.label, op.uncertain), { align: 'center' });
    s.dimH(ox + op.from, ox + op.from + op.width, oy + op.top + 180, oy + op.top);
    if (op.sill > 0) s.dimV(oy, oy + op.sill, ox + op.from + op.width / 2, ox + op.from + op.width / 2);
  }
  // network points: marker, label, distance from the left end on its own row under the floor, height beside it
  w.points.forEach((p, i) => {
    const layer = POINT_LAYER[p.kind] || 'RESEAUX_AUTRES';
    const x = ox + p.from - p.width / 2, y = oy + p.z;
    s.rect(p.uncertain ? 'A_VERIFIER' : layer, x, y, p.width, Math.max(p.height, 20));
    // stagger labels of neighbouring points so they never print over each other
    const near = w.points.slice(0, i).filter((q) => Math.abs(q.from - p.from) < 600 && Math.abs(q.z - p.z) < 300).length;
    const ly = y + Math.max(p.height, 20) + 20 + near * 90;
    if (near) s.line(layer, ox + p.from, y + Math.max(p.height, 20), ox + p.from + p.width / 2 + 40, ly);
    s.text(layer, ox + p.from + p.width / 2 + 40, ly, 60, mark(p.label, p.uncertain));
    const row = rowBottom - i * 180;
    s.dimH(ox, ox + p.from, row, oy);
    if (p.z > 0) s.dimV(oy, y, ox + p.from + p.width / 2 + 120, ox + p.from + p.width / 2);
  });
  s.dimH(ox, ox + L, rowTop + 200, oy + H);                       // overall length
  s.dimV(oy, oy + H, ox + L + t + 250, ox + L + t);               // height
  s.text('TEXTE', ox, rowTop + 500, 150, mark(`${w.name} — ${L} mm`, w.uncertain));
  return ox + L + t + 900;                                        // where the next elevation can start
}

function releveToDxf(input) {
  const r = room.normalize(input);
  const s = new Sheet();
  const plan = drawPlan(s, r, 0, 0);
  let x = plan.x0 + r.thickness;
  const yElev = plan.y0 - 1700 - Math.max(...r.walls.map((w) => w.height));
  for (const w of r.walls) x = drawElevation(s, r, w, x, yElev);
  s.text('A_VERIFIER', plan.x0, yElev - 400 - 180 * Math.max(1, ...r.walls.map((w) => w.points.length)), 90,
    'Les éléments sur le calque A_VERIFIER et marqués (?) sont lus sur le croquis et restent à confirmer.');
  return s.dxf();
}

module.exports = { releveToDxf, LAYERS, Sheet, drawPlan, drawElevation };
