'use strict';
// Cabinet geometry. All sizes in millimetres.
// Axes (SketchUp): x = width (left -> right), y = depth (front -> back), z = height.
// The front of the carcass is at y = 0; doors/drawer fronts sit in front (y < 0).

// Atet's construction, read from the workshop's own 2020 CAM jobs (34 jobs, Tb_Piece / Tb_Usinage):
//   base: sides 760 x 530 (560 under a sink / for deep drawers), bottom W-36 x full depth, front rail (TRAVERSE AV)
//         W-36 x 170 at the top, no top panel; tall: full top and bottom; wall: sides 330 deep, top/bottom 310 (D-20)
//   back (DOS) 18 mm fitted between the sides and between bottom and top: (W-36.4) x (H-36.4)
//   shelves W-36 x 482 (base, D-48) / 272 (wall); fronts 22 mm, 2 mm top/bottom, 1.5 mm at the outer edges,
//   2 mm between two fronts (door 597 for a 600, 397.5 x 2 for an 800, 756 high for 760)
//   drawers: Tandembox-type boxes, 16 mm bottom W-71 x D-40 and back W-74 x 160 (metal sides)
const TYPE_DEFAULTS = {
  base: { height: 760, depth: 530, plinth: 100, shelves: 1, shelf_setback: 30 },
  wall: { height: 720, depth: 330, plinth: 0, shelves: 2, shelf_setback: 38 },
  tall: { height: 2000, depth: 530, plinth: 100, shelves: 4, shelf_setback: 30 },
};

const COMMON_DEFAULTS = {
  width: 600, thickness: 18, back_thickness: 18, front_thickness: 22, fronts: 'doors', front_count: 1,
  gap: 2, edge_gap: 1.5, rail: 170, plinth_setback: 50,
};
const DRAWER = { board: 16, bottom_w: 71, back_w: 74, back_low: 160 };
const SLIDES = [270, 300, 350, 400, 450, 500, 550, 600];      // the drawer bottom is the slide length - 10 (500 -> 490)
// sink and drawer base units: 560 deep, no back, the bottom stops 50 mm short (pipes / slides), no shelf under a sink
const DEEP = { depth: 560, bottom_short: 50 };
const isSink = (spec) => (spec.sink != null ? !!spec.sink : /[ée]vier/i.test(String(spec.name || '')));
const BACK_PLAY = 0.4;                                   // 723.6 for 760: the back is 0.2 mm short on each side

const LIMITS = {
  width: [150, 1500], height: [150, 2700], depth: [100, 900], thickness: [8, 40], front_thickness: [8, 40],
  back_thickness: [3, 25], plinth: [0, 250], shelves: [0, 10], front_count: [0, 6], gap: [0, 6], rail: [50, 400],
};

const FR = { width: 'la largeur', height: 'la hauteur', depth: 'la profondeur', thickness: "l'épaisseur", front_thickness: "l'épaisseur des façades", back_thickness: "l'épaisseur du fond", plinth: 'la plinthe', shelves: "le nombre d'étagères", front_count: 'le nombre de façades', gap: 'le jeu des façades', rail: 'la largeur de la traverse' };

const r1 = (v) => Math.round(v * 10) / 10;

function normalize(input) {
  const spec = Object.assign({}, input || {});
  const type = spec.type || 'base';
  if (!TYPE_DEFAULTS[type]) throw new Error(`Type de meuble inconnu « ${type} » (base, wall ou tall).`);
  const s = Object.assign({ type }, COMMON_DEFAULTS, TYPE_DEFAULTS[type]);
  for (const [k, v] of Object.entries(spec)) if (v !== undefined && v !== null) s[k] = v;
  s.sink = type === 'base' && isSink(spec);
  s.open_back = type === 'base' && (s.sink || s.fronts === 'drawers');
  if (s.open_back && spec.depth == null) s.depth = DEEP.depth;
  if (s.sink && spec.shelves == null) s.shelves = 0;
  if (!['doors', 'drawers', 'none'].includes(s.fronts)) throw new Error('Façades : « doors », « drawers » ou « none ».');
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    s[k] = Number(s[k]);
    if (!Number.isFinite(s[k]) || s[k] < lo || s[k] > hi) throw new Error(`${FR[k] || k} doit être entre ${lo} et ${hi} (reçu : ${spec[k]}).`);
  }
  s.shelves = Math.round(s.shelves);
  s.front_count = Math.round(s.front_count);
  if (s.fronts === 'drawers') s.shelves = 0;
  if (s.fronts === 'none') s.front_count = 0;
  if (s.width <= 2 * s.thickness + 50) throw new Error("La largeur est trop petite pour l'épaisseur des panneaux.");
  if (s.depth <= s.back_thickness + s.shelf_setback + 50) throw new Error('La profondeur est trop petite.');
  if (s.height <= 2 * s.thickness + 50) throw new Error('La hauteur est trop petite.');
  s.name = String(spec.name || `${type === 'base' ? 'Bas' : type === 'wall' ? 'Haut' : 'Colonne'} ${s.width}`);
  return s;
}

// where the horizontal panels, the back and the shelves sit, in the carcass's own axes
function layout(s) {
  const { width: W, height: H, depth: D, thickness: t, back_thickness: bt } = s;
  const hd = s.type === 'wall' ? D - bt - 2 : s.open_back ? D - DEEP.bottom_short : D;   // top / bottom depth (wall: the back runs behind them)
  const backY = s.type === 'wall' ? hd : D - bt;              // back face towards the front
  const inner = s.type === 'wall' || s.open_back ? hd : D - bt;   // free depth in front of the back
  return { hd, backY, inner, shelfD: inner - s.shelf_setback, backW: W - 2 * t - BACK_PLAY, backH: H - 2 * t - BACK_PLAY };
}

function part(name, role, x, y, z, dx, dy, dz) {
  const dims = [dx, dy, dz].map(r1);
  // the smallest dimension is the board thickness; the other two give the cut size
  const sorted = [...dims].sort((a, b) => b - a);
  return {
    name, role, x: r1(x), y: r1(y), z: r1(z), dx: dims[0], dy: dims[1], dz: dims[2],
    cut: { length: sorted[0], width: sorted[1], thickness: sorted[2] },
  };
}

function buildParts(input) {
  const s = normalize(input);
  const { width: W, height: H, depth: D, thickness: t, back_thickness: bt, plinth: p, gap: g, edge_gap: eg, front_thickness: ft } = s;
  const L = layout(s);
  const parts = [];

  parts.push(part('Côté gauche', 'side', 0, 0, p, t, D, H));
  parts.push(part('Côté droit', 'side', W - t, 0, p, t, D, H));
  parts.push(part('Dessous', 'bottom', t, 0, p, W - 2 * t, L.hd, t));
  if (s.type === 'base') parts.push(part('Traverse avant', 'rail', t, 0, p + H - t, W - 2 * t, Math.min(s.rail, L.hd), t));
  else parts.push(part('Dessus', 'top', t, 0, p + H - t, W - 2 * t, L.hd, t));
  if (!s.open_back) parts.push(part('Dos', 'back', t + BACK_PLAY / 2, L.backY, p + t + BACK_PLAY / 2, L.backW, bt, L.backH));

  if (s.shelves > 0) {
    const inner = H - 2 * t;
    const space = (inner - s.shelves * t) / (s.shelves + 1);
    for (let i = 0; i < s.shelves; i++) {
      const z = p + t + space * (i + 1) + t * i;
      parts.push(part(`Tablette ${i + 1}`, 'shelf', t, s.shelf_setback, z, W - 2 * t, L.shelfD, t));
    }
  }

  const n = s.front_count;
  if (s.fronts === 'doors' && n > 0) {
    const w = (W - 2 * eg - (n - 1) * g) / n;
    for (let i = 0; i < n; i++) {
      parts.push(part(n === 1 ? 'Porte' : `Porte ${i + 1}`, 'door', eg + i * (w + g), -ft, p + g, w, ft, H - 2 * g));
    }
  } else if (s.fronts === 'drawers' && n > 0) {
    // Atet's 3-drawer units: two small drawers on top of a big one (181 / 181 / 364 for 800), the others even
    const ratio = n === 3 ? [2, 1, 1] : Array(n).fill(1);           // from the bottom up
    const unit = (H - g * (n + 1)) / ratio.reduce((a, x) => a + x, 0);
    const b = DRAWER.board;
    const slide = [...SLIDES].reverse().find((x) => x <= D - 30) || SLIDES[0];
    let z = p + g;
    for (let i = 0; i < n; i++) {
      const h = unit * ratio[i];
      parts.push(part(`Façade tiroir ${i + 1}`, 'drawer_front', eg, -ft, z, W - 2 * eg, ft, h));
      const bw = W - DRAWER.bottom_w, bd = slide - 10, bh = Math.min(DRAWER.back_low, Math.max(60, h - 20));   // 160 in Atet's jobs, even on deep drawers
      parts.push(part(`Fond tiroir ${i + 1}`, 'drawer_bottom', (W - bw) / 2, 10, z + 20, bw, bd, b));
      parts.push(part(`Dos tiroir ${i + 1}`, 'drawer_back', (W - (W - DRAWER.back_w)) / 2, 10 + bd - b, z + 20 + b, W - DRAWER.back_w, b, bh));
      z += h + g;
    }
  }

  if (p > 0) parts.push(part('Plinthe', 'plinth', 0, s.plinth_setback, 0, W, t, p));

  addHoles(s, parts);
  return { spec: s, parts };
}

// ------------------------------------------------------------------ drilling (Atet's rules)
// From Atet's own programs and 2020 CAM jobs:
//   side <-> bottom / top, along the depth d of the horizontal panel, at t/2 from the side's end:
//     side face:   Ø4 through (depth t+3) at 20, d/2, d-20   ·   Ø8 dowel depth 10 at 60, d-60
//     panel edge:  Ø4 depth 18 at 20, d/2, d-20              ·   Ø8 dowel depth 25 at 60, d-60
//   side <-> front rail (170): Ø4 only, at 20, 60, r-60, r-20 (side through, rail edge depth 18)
//   side <-> back: back edges Ø8 depth 24.8 at 43 and h-43, Ø4 depth 17.8 at h/2; side Ø8 x 10 and Ø4 through
//   shelf pins:    Ø5 depth 10, 64 mm pitch, rows 48 mm behind the shelf front and 60 mm in front of the back
//   hinges (Salice): door Ø35 cup depth 14 at 22.5 from the edge, two Ø10 depth 14 at ±22.5 and 32 from the edge,
//     110 mm from the door ends; plate marks Ø3 x 1 on the side at 20 and 52 from the front
// Each hole is given in the flat panel's own drawing axes: u along the cut length, v along the cut width
// (the same rectangle the DXF draws). kind: V = blind vertical, VT = through, H = horizontal (in an edge).
const HOLE = { screw: 4, dowel: 8, pin: 5, cup: 35, salice: 10, mark: 3 };
const HINGE = { end: 110, cup: 22.5, pin: 32, pinSpread: 22.5, plate: [20, 52], depth: 14 };

function uv(a, b, dimA, dimB) {
  // a runs along dimA, b along dimB; the longer dimension is the cut length (u)
  return dimA >= dimB ? { u: r1(a), v: r1(b) } : { u: r1(b), v: r1(a) };
}

function jointRows(d) {
  return { screws: [20, d / 2, d - 20], dowels: [60, d - 60] };
}
const railRows = (r) => [20, 60, r - 60, r - 20];
function hingeZ(h) {
  const n = h > 2000 ? 4 : h > 1200 ? 3 : 2;
  return Array.from({ length: n }, (_, i) => HINGE.end + ((h - 2 * HINGE.end) * i) / (n - 1));
}

function addHoles(s, parts) {
  const { width: W, height: H, thickness: t, plinth: p, gap: g } = s;
  const L = layout(s);
  const rows = jointRows(L.hd);
  const rail = parts.find((x) => x.role === 'rail');
  const doors = parts.filter((x) => x.role === 'door');
  const hingeSide = (i) => (doors.length === 1 || i === 0 ? 'left' : i === doors.length - 1 ? 'right' : i % 2 ? 'right' : 'left');
  const doorH = H - 2 * g;
  const backA = [t + BACK_PLAY / 2 + 43, t + BACK_PLAY / 2 + L.backH / 2, t + BACK_PLAY / 2 + L.backH - 43];
  const backB = L.backY + s.back_thickness / 2;

  for (const x of parts) x.holes = [];
  for (const x of parts) {
    const add = (kind, a, b, dimA, dimB, d, depth, edge) => x.holes.push({ kind, ...uv(a, b, dimA, dimB), d, depth, ...(edge ? { edge } : {}) });
    const D = s.depth;
    if (x.role === 'side') {
      // a = height from the side's bottom end (0..H), b = depth from the front (0..D)
      for (const b of rows.screws) add('VT', t / 2, b, H, D, HOLE.screw, t + 3);
      for (const b of rows.dowels) add('V', t / 2, b, H, D, HOLE.dowel, 10);
      if (rail) for (const b of railRows(rail.dy)) add('VT', H - t / 2, b, H, D, HOLE.screw, t + 3);
      else {
        for (const b of rows.screws) add('VT', H - t / 2, b, H, D, HOLE.screw, t + 3);
        for (const b of rows.dowels) add('V', H - t / 2, b, H, D, HOLE.dowel, 10);
      }
      if (!s.open_back) {
        add('V', backA[0], backB, H, D, HOLE.dowel, 10);
        add('VT', backA[1], backB, H, D, HOLE.screw, t + 3);
        add('V', backA[2], backB, H, D, HOLE.dowel, 10);
      }
      for (const sh of parts.filter((y) => y.role === 'shelf')) {
        const a = sh.z - p;                            // shelf underside, from the side's bottom
        for (const k of [-64, 0, 64]) for (const b of [s.shelf_setback + 48, L.inner - 60]) if (a + k > t + 20 && a + k < H - t - 20) add('V', a + k, b, H, D, HOLE.pin, 10);
      }
      const side = x.name.includes('gauche') ? 'left' : 'right';
      // only the outer doors hang on a side (a middle door has no side panel to carry its plate)
      const hung = side === 'left' ? doors.slice(0, 1) : doors.length > 1 ? doors.slice(-1) : [];
      if (hung.some((dr) => hingeSide(doors.indexOf(dr)) === side)) {
        for (const z of hingeZ(doorH)) for (const b of HINGE.plate) add('V', g + z, b, H, D, HOLE.mark, 1);
      }
      // 2020 CAM measures a side's width from its back edge (Atet's jobs: plate marks at 478 / 510 on a 530 side)
      for (const h of x.holes) if (H >= D) h.v = r1(D - h.v); else h.u = r1(D - h.u);
    } else if (x.role === 'bottom' || x.role === 'top' || x.role === 'rail') {
      // a = width along x (0..W-2t), b = depth from the front; joints are the two x ends
      const Lx = W - 2 * t, d = x.dy;
      const long = Lx >= d;
      for (const [a, edge] of [[0, long ? 'u0' : 'v0'], [Lx, long ? 'u1' : 'v1']]) {
        if (x.role === 'rail') { for (const b of railRows(d)) add('H', a, b, Lx, d, HOLE.screw, 18, edge); continue; }
        for (const b of rows.screws) add('H', a, b, Lx, d, HOLE.screw, 18, edge);
        for (const b of rows.dowels) add('H', a, b, Lx, d, HOLE.dowel, 25, edge);
      }
    } else if (x.role === 'back') {
      // a = height from the back's bottom (0..h), b = across (0..w); joints are the two vertical edges
      const w = L.backW, h = L.backH;
      const long = h >= w;
      for (const [b, edge] of [[0, long ? 'v0' : 'u0'], [w, long ? 'v1' : 'u1']]) {
        add('H', 43, b, h, w, HOLE.dowel, 24.8, edge);
        add('H', h / 2, b, h, w, HOLE.screw, 17.8, edge);
        add('H', h - 43, b, h, w, HOLE.dowel, 24.8, edge);
      }
    } else if (x.role === 'door') {
      // a = height from the door's bottom (0..h), b = across the door from its left edge (0..w)
      const w = x.dx;
      const left = hingeSide(doors.indexOf(x)) === 'left';
      const across = (v) => (left ? v : w - v);
      for (const z of hingeZ(doorH)) {
        add('V', z, across(HINGE.cup), doorH, w, HOLE.cup, HINGE.depth);
        for (const k of [-1, 1]) add('V', z + k * HINGE.pinSpread, across(HINGE.pin), doorH, w, HOLE.salice, HINGE.depth);
      }
    }
  }
}

function cutList(parts) {
  const map = new Map();
  for (const pt of parts) {
    const key = [pt.role, pt.cut.length, pt.cut.width, pt.cut.thickness].join('|');
    if (!map.has(key)) map.set(key, { role: pt.role, names: [], qty: 0, ...pt.cut });
    const e = map.get(key);
    e.qty++;
    e.names.push(pt.name);
  }
  return [...map.values()];
}

function cutListText(parts) {
  const rows = cutList(parts).map((c) => `${c.qty} x ${c.names.join(', ')}: ${c.length} x ${c.width} x ${c.thickness} mm`);
  return rows.join('\n');
}

module.exports = { normalize, buildParts, cutList, cutListText, TYPE_DEFAULTS, COMMON_DEFAULTS, layout };
