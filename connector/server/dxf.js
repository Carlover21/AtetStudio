'use strict';
// Minimal DXF (R12, ASCII, millimetres) writer for flat panels, plus a layer reader.
// R12 is the most widely accepted DXF flavour for CAD/CAM imports.

const ACI = { CONTOUR: 7, TEXTE: 3 };

function pairs(list) {
  return list.map(([c, v]) => `${String(c).padStart(3)}\r\n${v}`).join('\r\n');
}

function header() {
  return pairs([[0, 'SECTION'], [2, 'HEADER'], [9, '$ACADVER'], [1, 'AC1009'], [9, '$INSUNITS'], [70, 4], [0, 'ENDSEC']]);
}

function tables(layers) {
  const out = [[0, 'SECTION'], [2, 'TABLES'],
    [0, 'TABLE'], [2, 'LTYPE'], [70, 1],
    [0, 'LTYPE'], [2, 'CONTINUOUS'], [70, 0], [3, 'Solid line'], [72, 65], [73, 0], [40, 0.0],
    [0, 'ENDTAB'],
    [0, 'TABLE'], [2, 'LAYER'], [70, layers.length]];
  layers.forEach((name, i) => out.push([0, 'LAYER'], [2, name], [70, 0], [62, ACI[name] || ((i % 6) + 1)], [6, 'CONTINUOUS']));
  out.push([0, 'ENDTAB'], [0, 'ENDSEC']);
  return pairs(out);
}

const f = (n) => Number(n).toFixed(3);

function rect(layer, x, y, w, h) {
  const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const out = [[0, 'POLYLINE'], [8, layer], [66, 1], [70, 1], [10, f(0)], [20, f(0)], [30, f(0)]];
  for (const [px, py] of pts) out.push([0, 'VERTEX'], [8, layer], [10, f(px)], [20, f(py)], [30, f(0)]);
  out.push([0, 'SEQEND'], [8, layer]);
  return out;
}

function text(layer, x, y, height, value) {
  return [[0, 'TEXT'], [8, layer], [10, f(x)], [20, f(y)], [30, f(0)], [40, f(height)], [1, value.replace(/[\r\n]/g, ' ')]];
}

// A vertical hole: a circle of the hole's diameter; its depth is the entity thickness (group 39), which CAM
// importers commonly read as the drilling depth.
function circle(layer, cx, cy, d, depth) {
  return [[0, 'CIRCLE'], [8, layer], [39, f(depth)], [10, f(cx)], [20, f(cy)], [30, f(0)], [40, f(d / 2)]];
}

// A horizontal hole drilled into an edge: drawn as a closed rectangle d wide and `depth` long, from the edge inward.
function edgeHole(layer, x, y, L, W, h) {
  const r = h.d / 2;
  if (h.edge === 'u0') return rect(layer, x, y + h.v - r, h.depth, h.d);
  if (h.edge === 'u1') return rect(layer, x + L - h.depth, y + h.v - r, h.depth, h.d);
  if (h.edge === 'v0') return rect(layer, x + h.u - r, y, h.d, h.depth);
  return rect(layer, x + h.u - r, y + W - h.depth, h.d, h.depth);
}

// panels: [{ name, length, width, thickness, holes? }] ; layers: { contour, label, drill_v, drill_v_through, drill_h }
// Returns the DXF text. Panels are laid out flat, left to right, wrapping rows at rowWidth.
function panelsToDxf(panels, layers, opts = {}) {
  const spacing = opts.spacing ?? 50;
  const rowWidth = opts.rowWidth ?? 3000;
  const withLabels = opts.labels !== false;
  const withHoles = opts.holes !== false;
  const ents = [];
  const used = new Set([layers.contour]);
  let x = 0; let y = 0; let rowH = 0;
  for (const p of panels) {
    if (x > 0 && x + p.length > rowWidth) { x = 0; y += rowH + spacing + 40; rowH = 0; }
    ents.push(...rect(layers.contour, x, y, p.length, p.width));
    if (withHoles) {
      for (const h of p.holes || []) {
        const layer = h.kind === 'H' ? layers.drill_h : h.kind === 'VT' ? layers.drill_v_through : layers.drill_v;
        used.add(layer);
        ents.push(...(h.kind === 'H' ? edgeHole(layer, x, y, p.length, p.width, h) : circle(layer, x + h.u, y + h.v, h.d, h.depth)));
      }
    }
    if (withLabels) {
      const th = Math.max(5, Math.min(20, p.width / 8));
      ents.push(...text(layers.label, x + 5, y + p.width + 5, th, `${p.name} ${p.length}x${p.width}x${p.thickness}`));
      used.add(layers.label);
    }
    x += p.length + spacing;
    rowH = Math.max(rowH, p.width);
  }
  const usedLayers = [...used];
  return [header(), tables([...new Set(usedLayers)]), pairs([[0, 'SECTION'], [2, 'ENTITIES'], ...ents, [0, 'ENDSEC'], [0, 'EOF']])].join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------ 2020 CAD panel format
// What 2020 CAD's "20-20CAM" DXF export writes and 2020 CAM imports (read from Atet's Base CAD V7\Exports):
// one file per panel, the panel as a closed rectangle on layer PIECE whose thickness (39) is the board thickness,
// and each hole as a 3D CIRCLE: radius = Ø/2, thickness = depth, extrusion = drilling direction.
//   face holes: on the top face (z = t), extrusion (0,0,-1)    edge holes: on the edge, at mid-thickness,
//   extrusion pointing into the panel ((1,0,0) at x = 0, (-1,0,0) at x = L, (0,1,0) at y = 0, (0,-1,0) at y = W)
// Coordinates of extruded entities are in the entity's own system (AutoCAD's arbitrary axis algorithm).
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function toOcs(N, P) {
  if (N[0] === 0 && N[1] === 0 && N[2] === 1) return P;
  const Ax = unit(Math.abs(N[0]) < 1 / 64 && Math.abs(N[1]) < 1 / 64 ? cross([0, 1, 0], N) : cross([0, 0, 1], N));
  const Ay = unit(cross(N, Ax));
  return [dot(P, Ax), dot(P, Ay), dot(P, N)];
}

function circle3d(layer, P, N, d, depth) {
  const [x, y, z] = toOcs(N, P);
  return [[0, 'CIRCLE'], [8, layer], [39, f(depth)], [10, f(x)], [20, f(y)], [30, f(z)], [40, f(d / 2)], [210, f(N[0])], [220, f(N[1])], [230, f(N[2])]];
}

function piece(layer, L, W, t) {
  const out = [[0, 'POLYLINE'], [8, layer], [66, 1], [70, 1], [39, f(t)], [10, f(0)], [20, f(0)], [30, f(0)]];
  for (const [x, y] of [[0, 0], [0, W], [L, W], [L, 0]]) out.push([0, 'VERTEX'], [8, layer], [10, f(x)], [20, f(y)], [30, f(0)]);
  out.push([0, 'SEQEND'], [8, layer]);
  return out;
}

// panel: { name, length, width, thickness, holes } (holes as cabinet.js gives them)
function panelTo2020Dxf(p, layers = {}) {
  const L = p.length, W = p.width, t = p.thickness;
  const lay = { piece: layers.piece || 'PIECE', v: layers.drill_v || 'PERCAGE_VERTICAL', vt: layers.drill_v_through || 'PERCAGE_VERTICAL_DEBOUCHANT', h: layers.drill_h || 'PERCAGE_HORIZONTAL' };
  const ents = [...piece(lay.piece, L, W, t)];
  const used = new Set([lay.piece]);
  for (const h of p.holes || []) {
    if (h.kind === 'H') {
      const [P, N] = {
        u0: [[0, h.v, t / 2], [1, 0, 0]], u1: [[L, h.v, t / 2], [-1, 0, 0]],
        v0: [[h.u, 0, t / 2], [0, 1, 0]], v1: [[h.u, W, t / 2], [0, -1, 0]],
      }[h.edge || 'u0'];
      ents.push(...circle3d(lay.h, P, N, h.d, h.depth)); used.add(lay.h);
    } else {
      const layer = h.kind === 'VT' ? lay.vt : lay.v;
      ents.push(...circle3d(layer, [h.u, h.v, t], [0, 0, -1], h.d, h.kind === 'VT' ? Math.max(h.depth, t) : h.depth)); used.add(layer);
    }
  }
  return [header(), tables([...used]), pairs([[0, 'SECTION'], [2, 'ENTITIES'], ...ents, [0, 'ENDSEC'], [0, 'EOF']])].join('\r\n') + '\r\n';
}

// File name like 2020's: the part name cut to 10 characters, "_", an 8-digit hex checksum of the panel.
function crc32(s) {
  let c, crc = 0xffffffff;
  for (let i = 0; i < s.length; i++) { c = (crc ^ s.charCodeAt(i)) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}
function fileName2020(name, content) {
  const n = String(name).normalize('NFKD').replace(/[^\x20-\x7e]/g, '').toUpperCase().replace(/[\\/:*?"<>|]/g, '-').slice(0, 10).trim() || 'PIECE';
  return `${n}_${crc32(content)}.dxf`;
}

// Read layer usage from any ASCII DXF (R12 or newer).
function readLayers(dxfText) {
  const lines = dxfText.split(/\r?\n/);
  const declared = new Set();
  const used = {};
  let section = null; let prevValue = null; let inLayerTable = false; let entityType = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    const value = lines[i + 1].trim();
    if (Number.isNaN(code)) throw new Error(`Ce n'est pas un DXF texte valide (ligne ${i + 1}). Les DXF binaires et les DWG ne peuvent pas être vérifiés : exportez en DXF ASCII.`);
    if (code === 0) {
      entityType = value;
      if (value === 'ENDSEC') section = null;
      if (value === 'ENDTAB') inLayerTable = false;
    } else if (code === 2 && prevValue === 'SECTION') {
      section = value;
    } else if (code === 2 && section === 'TABLES' && prevValue === 'TABLE') {
      inLayerTable = value === 'LAYER';
    } else if (code === 2 && inLayerTable && entityType === 'LAYER') {
      declared.add(value);
    } else if (code === 8 && (section === 'ENTITIES' || section === 'BLOCKS')) {
      used[value] = (used[value] || 0) + 1;
    }
    prevValue = value;
  }
  return { declared: [...declared], used };
}

function checkLayers(dxfText, allowed) {
  const { declared, used } = readLayers(dxfText);
  const allowedSet = new Set(allowed);
  const usedNames = Object.keys(used);
  const unknown = usedNames.filter((n) => !allowedSet.has(n));
  const caseMismatch = unknown
    .map((n) => ({ found: n, expected: allowed.find((a) => a.toLowerCase() === n.trim().toLowerCase()) }))
    .filter((m) => m.expected);
  return {
    ok: unknown.length === 0 && usedNames.length > 0,
    entities_per_layer: used,
    unknown_layers: unknown,
    probable_typos: caseMismatch,
    declared_but_empty: declared.filter((n) => !used[n] && n !== '0'),
    empty_drawing: usedNames.length === 0,
  };
}

module.exports = { panelsToDxf, panelTo2020Dxf, fileName2020, toOcs, readLayers, checkLayers };
