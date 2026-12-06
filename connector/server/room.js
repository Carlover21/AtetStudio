'use strict';
// Relevé → pièce existante. Walls are chained clockwise seen from above, starting at the origin and heading +x,
// each one turning 90° (right by default) into the next, so a rectangular room is 4 walls. Sizes are interior
// millimetres; wall thickness grows outwards, so the inside matches the relevé. Seen from inside the room,
// "from" is measured from the LEFT end of the wall, exactly like the faces of the Atet relevé sheet.

const DIRS = [[1, 0], [0, -1], [-1, 0], [0, 1]];          // E, S, W, N — clockwise
const KINDS = {
  fenetre: { label: 'Fenêtre', color: [150, 200, 235] },
  porte: { label: 'Porte', color: null },
  passage: { label: 'Passage', color: null },
  gaz: { label: 'Gaz', color: [240, 200, 0] },
  eau: { label: 'Eau', color: [40, 120, 230] },
  evacuation: { label: 'Évacuation', color: [120, 80, 40] },
  prise: { label: 'Prise', color: [220, 40, 40] },
  hotte: { label: 'Évacuation hotte', color: [90, 90, 90] },
  radiateur: { label: 'Radiateur', color: [235, 235, 235] },
  compteur: { label: 'Compteur', color: [160, 60, 200] },
  poteau: { label: 'Poteau', color: [180, 180, 180] },
  autre: { label: 'Point', color: [255, 120, 0] },
};
const WALL_COLOR = [214, 208, 196];

const num = (v, def) => (v === undefined || v === null || v === '' ? def : Number(v));

function normalize(r) {
  if (!r || !Array.isArray(r.walls) || r.walls.length === 0) throw new Error('Relevé : au moins un mur est nécessaire.');
  const height = num(r.height, 2500);
  const thickness = num(r.wall_thickness, num(r.thickness, 150));   // `thickness` when re-reading a saved relevé
  if (!(height > 1000 && height < 6000)) throw new Error(`Relevé : hauteur sous plafond invalide (${r.height}).`);
  const walls = r.walls.map((w, i) => {
    const name = String(w.name || `Mur ${i + 1}`);
    const length = num(w.length);
    if (!(length > 0 && length < 30000)) throw new Error(`${name} : longueur invalide (${w.length}).`);
    const wh = num(w.height, height);
    const openings = (w.openings || []).map((o, j) => {
      const kind = KINDS[o.kind] ? o.kind : 'fenetre';
      const from = num(o.from, 0), width = num(o.width), sill = num(o.sill, kind === 'fenetre' ? 900 : 0);
      const top = num(o.top, kind === 'fenetre' ? Math.min(wh, sill + num(o.height, 1200)) : Math.min(wh, sill + num(o.height, 2100)));
      if (!(width > 0) || from < 0 || from + width > length + 0.5) throw new Error(`${name}, ouverture ${j + 1} : hors du mur (de ${from}, largeur ${o.width}, mur ${length}).`);
      if (!(top > sill)) throw new Error(`${name}, ouverture ${j + 1} : hauteur invalide.`);
      return { kind, from, width, sill, top, label: o.label || KINDS[kind].label, uncertain: !!o.uncertain };
    });
    const points = (w.points || []).map((p, j) => {
      const kind = KINDS[p.kind] ? p.kind : 'autre';
      const from = num(p.from), z = num(p.z, 0);
      if (!(from >= 0 && from <= length)) throw new Error(`${name}, point ${j + 1} : position hors du mur.`);
      return { kind, from, z, width: num(p.width, kind === 'radiateur' ? 800 : 80), height: num(p.height, kind === 'radiateur' ? 600 : 80),
        label: p.label || KINDS[kind].label, uncertain: !!p.uncertain };
    });
    return { name, length, height: wh, turn: w.turn === 'left' ? 'left' : 'right', openings, points, uncertain: !!w.uncertain };
  });
  return { name: String(r.name || 'Relevé'), client: r.client || '', height, thickness, walls, notes: r.notes || '' };
}

// one axis-aligned box from wall-local coordinates: u along the wall, v outwards (negative = inside the room), z up
function box(o, d, u0, u1, v0, v1, z0, z1, extra) {
  const n = [-d[1], d[0]];                                    // left of the direction = outside for a clockwise room
  const xs = [o[0] + d[0] * u0 + n[0] * v0, o[0] + d[0] * u1 + n[0] * v1];
  const ys = [o[1] + d[1] * u0 + n[1] * v0, o[1] + d[1] * u1 + n[1] * v1];
  const r = (v) => Math.round(v * 10) / 10;
  return { x: r(Math.min(...xs)), y: r(Math.min(...ys)), z: r(z0), dx: r(Math.abs(xs[1] - xs[0])), dy: r(Math.abs(ys[1] - ys[0])), dz: r(z1 - z0), ...extra };
}

function buildParts(input) {
  const room = normalize(input);
  const t = room.thickness;
  const parts = [];
  let o = [0, 0], di = 0;
  room.walls.forEach((w, i) => {
    const d = DIRS[di];
    const ext = w.turn === 'right' ? t : 0;                   // fill the outer corner on a right turn
    const H = w.height;
    const tag = 'Relevé - murs';
    const wall = (u0, u1, z0, z1, part) => { if (u1 - u0 > 0.5 && z1 - z0 > 0.5) parts.push(box(o, d, u0, u1, 0, t, z0, z1, { name: `${w.name} ${part}`, tag, color: WALL_COLOR, role: 'wall' })); };
    const ops = [...w.openings].sort((a, b) => a.from - b.from);
    let u = 0;
    ops.forEach((op, k) => {
      wall(u, op.from, 0, H, `plein ${k + 1}`);
      wall(op.from, op.from + op.width, 0, op.sill, `allège ${k + 1}`);
      wall(op.from, op.from + op.width, op.top, H, `linteau ${k + 1}`);
      if (op.kind === 'fenetre') parts.push(box(o, d, op.from, op.from + op.width, t / 2 - 5, t / 2 + 5, op.sill, op.top,
        { name: `${w.name} - ${op.label} ${op.width}`, tag: 'Relevé - ouvertures', color: KINDS.fenetre.color, alpha: 0.45, role: 'window' }));
      u = op.from + op.width;
    });
    wall(u, w.length + ext, 0, H, 'plein fin');
    w.points.forEach((p) => {
      const c = p.from, half = p.width / 2;
      const depth = p.kind === 'radiateur' ? 80 : 25;
      parts.push(box(o, d, Math.max(0, c - half), Math.min(w.length, c + half), -depth, 0, p.z, p.z + p.height,
        { name: `${w.name} - ${p.label} (à ${c} mm, h ${p.z})${p.uncertain ? ' ?' : ''}`, tag: 'Relevé - réseaux', color: KINDS[p.kind].color, role: 'point' }));
    });
    o = [o[0] + d[0] * w.length, o[1] + d[1] * w.length];
    di = (di + (w.turn === 'right' ? 1 : 3)) % 4;
  });
  return { room, parts };
}

// where each wall starts inside the room, its direction d and its outward normal n (all in plan, mm)
function frames(r) {
  const out = [];
  let o = [0, 0], di = 0;
  for (const w of r.walls) {
    const d = DIRS[di];
    out.push({ wall: w, o, d, n: [-d[1], d[0]], angle: Math.round(Math.atan2(d[1], d[0]) * 180 / Math.PI) });
    o = [o[0] + d[0] * w.length, o[1] + d[1] * w.length];
    di = (di + (w.turn === 'right' ? 1 : 3)) % 4;
  }
  return out;
}

function summary(room) {
  const lines = [`${room.name}${room.client ? ` — ${room.client}` : ''} : hauteur ${room.height} mm, murs ${room.thickness} mm`];
  for (const w of room.walls) {
    lines.push(`${w.name} : ${w.length} mm${w.height !== room.height ? `, h ${w.height}` : ''}${w.uncertain ? ' (à vérifier)' : ''}`);
    for (const o of w.openings) lines.push(`  ${o.label} : à ${o.from}, largeur ${o.width}, de ${o.sill} à ${o.top}${o.uncertain ? ' (à vérifier)' : ''}`);
    for (const p of w.points) lines.push(`  ${p.label} : à ${p.from}, hauteur ${p.z}${p.uncertain ? ' (à vérifier)' : ''}`);
  }
  return lines.join('\n');
}

module.exports = { normalize, buildParts, summary, frames, box, KINDS };
