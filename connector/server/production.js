'use strict';
// Étape 6: the production dossier (GO PROD), from the validated layout: cut list with edge banding, consumption
// (panels, edging, hardware, bars, worktops), assembly drawings per cabinet, and the per-cabinet DXF for 2020 CAM.
const cabinet = require('./cabinet');
const kitchen = require('./kitchen');
const { CSS, esc, val } = require('./dossier');

const SHEET = { length: 2800, width: 1220, yield: 0.8 };   // Atet's SCM panels; yield until 2020 CAM nests for real
const BAR = 3000;                                          // J profile and plinth bars
const FRONT_ROLES = ['door', 'drawer_front'];
const ROLE_FR = { side: 'Côté', bottom: 'Dessous', top: 'Dessus', rail: 'Traverse', back: 'Dos', shelf: 'Tablette', door: 'Porte', drawer_front: 'Façade tiroir', drawer_bottom: 'Fond tiroir', drawer_back: 'Dos tiroir', plinth: 'Plinthe' };

// Which edges get banding, in the cut's own axes: L = along the length, W = along the width.
// As in Atet's 2020 CAM jobs: all four edges of the sides and the fronts, front and back edges of the bottom, top
// and rail, the front edge of the shelves, the bottom edge of the plinth; none on the back and the drawer boxes.
function edges(p) {
  const along = (dim, other, n) => (dim >= other ? { L: n, W: 0 } : { L: 0, W: n });
  switch (p.role) {
    case 'door': case 'drawer_front': case 'side': return { L: 2, W: 2 };
    case 'bottom': case 'top': case 'rail': return along(p.dx, p.dy, 2);
    case 'shelf': return along(p.dx, p.dy, 1);
    case 'plinth': return { L: 1, W: 0 };
    default: return { L: 0, W: 0 };
  }
}
const edgeCode = (e) => [e.L ? `${e.L}L` : '', e.W ? `${e.W}l` : ''].join('') || '-';

function build(rel, layout, recap = {}) {
  const res = kitchen.resolve(rel, layout);
  const C = recap.couleurs || {};
  const noTh = (m) => String(m).replace(/\s*\d+([.,]\d+)?\s*mm/i, '');   // the thickness comes from the part itself
  const facade = (type) => noTh((type === 'wall' ? C.haut : type === 'tall' ? C.colonne : C.bas) || C.bas || 'MEVA cachemire 18 mm, poignée J');
  const body = noTh(C.interieur || 'KRONOSPAN INT gris anthracite 18 mm');
  const cabs = res.cabs.map((c, i) => {
    const { spec: s, parts } = cabinet.buildParts(c.spec);
    const ref = `M${String(i + 1).padStart(2, '0')}`;
    const rows = parts.map((p, k) => {
      const e = edges(p);
      const material = FRONT_ROLES.includes(p.role) || p.role === 'plinth' ? facade(s.type) : p.role.startsWith('drawer_') ? 'Tiroir' : body;
      return { ref: `${ref}-${String(k + 1).padStart(2, '0')}`, cabinet: s.name, part: p.name, role: p.role, material, ...p.cut, edges: e,
        edgeLength: e.L * p.cut.length + e.W * p.cut.width, holes: p.holes || [] };
    });
    return { ref, wall: res.r.walls[c.wall].name, from: c.from, spec: s, parts, rows };
  });
  const all = cabs.flatMap((c) => c.rows);

  // panels and edging per material
  const panels = new Map();
  for (const r of all) {
    const k = `${r.material}|${r.thickness}`;
    if (!panels.has(k)) panels.set(k, { material: r.material, thickness: r.thickness, area: 0, pieces: 0, edge: 0 });
    const m = panels.get(k);
    m.area += (r.length * r.width) / 1e6; m.pieces += 1; m.edge += r.edgeLength / 1000;
  }
  const sheetArea = (SHEET.length * SHEET.width) / 1e6;
  for (const m of panels.values()) m.sheets = Math.ceil(m.area / (sheetArea * SHEET.yield));

  // hardware, counted from the drilling and the specs
  const n = (f) => cabs.reduce((a, c) => a + f(c), 0);
  const holes = (pred) => all.reduce((a, r) => a + r.holes.filter(pred).length, 0);
  const fronts = all.filter((r) => FRONT_ROLES.includes(r.role));
  const hw = [
    ['Charnières Salice (boîtier Ø35 + 2 tourillons Ø10)', holes((h) => h.d === 35), 'une par trou de boîtier Ø35, embase sur le côté à 20 / 52 du chant avant'],
    ['Coulisses de tiroir (côtés métal, fond et dos 16 mm)', fronts.filter((r) => r.role === 'drawer_front').length, 'une paire par tiroir, longueur selon la profondeur (500 pour 530)'],
    ['Pieds réglables', n((c) => (c.spec.plinth > 0 ? (c.spec.width > 900 ? 6 : 4) : 0)), '4 par meuble au sol, 6 au-delà de 900 mm'],
    ['Clips de plinthe', n((c) => (c.spec.plinth > 0 ? 2 : 0)), '2 par meuble au sol'],
    ['Suspentes murales', n((c) => (c.spec.type === 'wall' ? 2 : 0)), '2 par meuble haut'],
    ['Taquets d\'étagère', n((c) => c.spec.shelves * 4), '4 par étagère'],
    ['Tourillons Ø8', holes((h) => h.kind === 'H' && h.d === 8), 'un par perçage de chant Ø8'],
    ['Vis d\'assemblage Ø4', holes((h) => h.kind === 'H' && h.d === 4), 'une par perçage de chant Ø4'],
  ];
  const jLen = fronts.reduce((a, r) => a + (r.role === 'door' ? r.width : r.length), 0);   // handle along each front's width
  const plinthLen = all.filter((r) => r.role === 'plinth').reduce((a, r) => a + r.length, 0);
  const bars = [
    ['Profil poignée J', jLen, Math.ceil(jLen / BAR)],
    ['Plinthe (si plinthe alu au lieu du panneau)', plinthLen, Math.ceil(plinthLen / BAR)],
  ];
  const worktops = kitchen.worktopParts(res).map((w) => ({ name: w.name, length: Math.round(Math.max(w.dx, w.dy)), depth: Math.round(Math.min(w.dx, w.dy)), thickness: Math.round(w.dz) }));
  return { res, cabs, all, panels: [...panels.values()], hw, bars, worktops, apps: res.apps };
}

function csv(P) {
  const head = ['Repère', 'Meuble', 'Pièce', 'Matière', 'Longueur', 'Largeur', 'Épaisseur', 'Qté', 'Chant', 'Chant (m)', 'Perçages'];
  const q = (v) => (/[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
  const lines = P.all.map((r) => [r.ref, r.cabinet, r.part, r.material, r.length, r.width, r.thickness, 1, edgeCode(r.edges), (r.edgeLength / 1000).toFixed(2).replace('.', ','), r.holes.length].map(q).join(';'));
  return '﻿' + [head.join(';'), ...lines].join('\r\n') + '\r\n';     // BOM + ; so French Excel opens it right
}

// 2020 CAM names of the materials and edgings (Materiau.plcdat), the ones Atet's real kitchens use.
const CAM_DEFAULTS = { caisson: 'Cachemir 18 caisson', chant_caisson: 'chant 0.8mm Cachemir', facade: 'Cachemir22 MAT F', chant_facade: 'chant 1mm FAC', tiroir: 'Blanc Caisson' };

function camNames(r, cam = {}) {
  const C = { ...CAM_DEFAULTS, ...cam };
  const front = FRONT_ROLES.includes(r.role) || r.role === 'plinth';
  return { material: front ? C.facade : r.role.startsWith('drawer_') ? C.tiroir : C.caisson, edge: front ? C.chant_facade : C.chant_caisson };
}

// The cut list 2020 CAM imports (Base CAD's "Debits_2020CAM" model): ";" separated, text in quotes, no header,
// 20 columns: ref; description; parent; length; width; thickness; grain (0 none); qty; over-size L; over-size W;
// material; edge 1..4; bottom face material; top face material; machining block; classification; DXF full path.
// Edges: 1 = front long edge (y = 0), 2 = x = L, 3 = back long edge, 4 = x = 0.
function csv2020(P, files, cam) {
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const n = (v) => String(v).replace('.', ',');
  const lines = P.all.map((r) => {
    const { material, edge } = camNames(r, cam);
    const e = [r.edges.L >= 1, r.edges.W >= 1, r.edges.L >= 2, r.edges.W >= 2].map((on) => (on ? edge : ''));
    return [q(r.ref), q(r.part), q(r.ref.split('-')[0] + ' ' + r.cabinet), n(r.length), n(r.width), n(r.thickness), 0, 1, 0, 0,
      q(material), ...e.map(q), q(''), q(''), q(''), q(r.role), q(files[r.ref] || '')].join(';');
  });
  return lines.join('\r\n') + '\r\n';
}

// Assembly drawing: front view without the fronts (dashed outline) and side section, with the overall sizes.
function assemblySvg(c) {
  const s = c.spec, H = s.plinth + s.height, W = s.width, D = s.depth, gap = 260, m = 140;
  const fill = { side: '#d9cbb3', bottom: '#d9cbb3', top: '#d9cbb3', rail: '#d9cbb3', shelf: '#e8dcc8', back: '#bbb', plinth: '#a89a85', door: 'none', drawer_front: 'none', drawer_bottom: '#cfd6dc', drawer_back: '#cfd6dc' };
  const rect = (x, z, w, h, f, dash) => `<rect x="${x}" y="${H - z - h}" width="${w}" height="${h}" fill="${f}" stroke="#333" stroke-width="3"${dash ? ' stroke-dasharray="14 10"' : ''}/>`;
  const fs = Math.max(45, Math.round(Math.max(H, W + gap + D) / 22));
  const out = [];
  const front = c.parts.filter((p) => !FRONT_ROLES.includes(p.role) && p.role !== 'back').sort((a, b) => (a.role === 'side') - (b.role === 'side'));
  for (const p of front) out.push(rect(p.x, p.z, p.dx, p.dz, fill[p.role]));
  for (const p of c.parts.filter((x) => FRONT_ROLES.includes(x.role))) out.push(rect(p.x, p.z, p.dx, p.dz, 'none', true));
  const ox = W + gap;   // side section: y = depth runs to the right, fronts at the left
  for (const p of c.parts.filter((x) => x.role !== 'side')) out.push(rect(ox + p.y + s.front_thickness, p.z, p.dy, p.dz, fill[p.role] === 'none' ? '#f3eee6' : fill[p.role]));
  const side = c.parts.find((p) => p.role === 'side');
  out.push(rect(ox + s.front_thickness, side.z, side.dy, side.dz, 'none', true));
  const dim = (x1, y1, x2, y2, label, vertical) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#1f4fc4" stroke-width="3"/><text x="${(x1 + x2) / 2 + (vertical ? -fs / 3 : 0)}" y="${(y1 + y2) / 2 + (vertical ? 0 : -fs / 4)}" font-size="${fs}" fill="#1f4fc4" text-anchor="middle"${vertical ? ` transform="rotate(-90 ${(x1 + x2) / 2 - fs / 3} ${(y1 + y2) / 2})"` : ''}>${label}</text>`;
  out.push(dim(0, H + 80, W, H + 80, W), dim(-60, 0, -60, H, H, true), dim(ox + s.front_thickness, H + 80, ox + s.front_thickness + D, H + 80, D));
  if (s.plinth) out.push(dim(ox + s.front_thickness + D + 60, H - s.plinth, ox + s.front_thickness + D + 60, H, s.plinth, true));
  const vw = ox + s.front_thickness + D + 2 * m, vh = H + 2 * m + 60;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-m - 60} ${-m} ${vw + 60} ${vh}" preserveAspectRatio="xMidYMid meet">${out.join('')}</svg>`;
}

function html(P, { project, recap = {}, version = 'V1', date, files = [] }) {
  const client = recap.nom || P.res.r.client || project.client || P.res.r.name;
  const title = `${project.name || 'Cuisine'} - ${client}`;
  const today = date || new Date().toLocaleDateString('fr-FR');
  const pages = [];
  let n = 0;
  const page = (h1, body) => { n += 1; pages.push(`<section class="page"><header><h1>${esc(h1)}</h1><div class="brand">ATET DESIGN - Kitchen Space<br>${esc(title)}</div></header>${body}<footer><span>GO PROD - dossier ${esc(version)} - ${esc(today)}</span><span>Page ${n}</span></footer></section>`); };
  const row = (k, v) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;
  const table = (head, rows, cls = '') => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const C = recap.couleurs || {};

  page('GO PROD - RÉCAP', `<div class="grid"><div><h2>Client</h2><table>
    ${row('Nom', val(client))}${row('Adresse', val(recap.adresse))}${row('Téléphone', val(recap.telephone))}
    ${row('Date de commande', val(recap.date_commande))}${row('Validation plan technique', val(recap.date_validation))}${row('Date de Go Prod', esc(today))}${row('Date prévue fourniture et pose', val(recap.date_pose))}
    ${row('Disposition', val(recap.disposition))}${row('Hauteur sous plafond', val(P.res.r.height ? `${P.res.r.height} mm` : ''))}</table></div>
    <div><h2>Couleurs</h2><table>${row('Meubles bas', val(C.bas))}${row('Meubles hauts', val(C.haut))}${row('Colonnes', val(C.colonne))}${row('Intérieur', val(C.interieur))}${row('Plan de travail', val(C.plan_travail))}</table>
    <h2 style="margin-top:5mm">Équipement</h2><table>${(recap.equipement || []).map((e) => row(e.name, val(e.ref))).join('') || row('Équipement', val(''))}</table>
    <h2 style="margin-top:5mm">Accessoires et quincaillerie</h2><table>${row('Accessoires', val(recap.accessoires))}${row('Quincaillerie', val(recap.quincaillerie))}</table></div></div>`);

  const fmt = (v, d = 2) => v.toFixed(d).replace('.', ',');
  page('CONSOMMATION', `<div class="grid"><div>
    <h2>Panneaux</h2>${table(['Matière', 'Ép.', 'Pièces', 'Surface m²', `Panneaux ${SHEET.length}×${SHEET.width}`], P.panels.map((m) => [esc(m.material), m.thickness, m.pieces, fmt(m.area), `<b>${m.sheets}</b>`]))}
    <div class="note">Estimation à ${SHEET.yield * 100} % de rendement ; le nombre exact sort de l'imbrication dans 2020 CAM.</div>
    <h2 style="margin-top:4mm">Chants</h2>${table(['Chant assorti à', 'Ép.', 'Mètres', 'Avec 10 % de chute'], P.panels.filter((m) => m.edge > 0).map((m) => [esc(m.material), m.thickness, fmt(m.edge, 1), `<b>${fmt(m.edge * 1.1, 1)}</b>`]))}
    <h2 style="margin-top:4mm">Plan de travail</h2>${table(['Pièce', 'Longueur', 'Profondeur', 'Ép.'], P.worktops.map((w) => [esc(w.name), w.length, w.depth, w.thickness]))}
    </div><div>
    <h2>Quincaillerie</h2>${table(['Article', 'Qté', 'Règle'], P.hw.map(([a, q, r]) => [esc(a), `<b>${q}</b>`, `<span class="note">${esc(r)}</span>`]))}
    <h2 style="margin-top:4mm">Barres (${BAR} mm)</h2>${table(['Article', 'Longueur totale', 'Barres'], P.bars.map(([a, l, b]) => [esc(a), `${l} mm`, `<b>${b}</b>`]))}
    <h2 style="margin-top:4mm">Électroménager à fournir</h2>${table(['Appareil', 'L × H × P'], P.apps.map((a) => [esc(a.label), `${a.width} × ${a.height || '-'} × ${a.depth || '-'}`]))}
    </div></div>`);

  const per = 22;
  for (let i = 0; i < P.all.length; i += per) {
    page('FICHE DE DÉBIT', table(['Repère', 'Meuble', 'Pièce', 'Matière', 'L', 'l', 'Ép.', 'Chant', 'Perç.'],
      P.all.slice(i, i + per).map((r) => [`<b>${r.ref}</b>`, esc(r.cabinet), esc(r.part), esc(r.material), r.length, r.width, r.thickness, edgeCode(r.edges), r.holes.length]), 'small')
      + '<div class="note">Cotes finies en mm, chants compris. Chant : L = côté longueur, l = côté largeur. Perç. = nombre de perçages (dans le DXF du meuble).</div>');
  }

  for (let i = 0; i < P.cabs.length; i += 4) {
    page('PLANS DE MONTAGE', `<div class="asm">${P.cabs.slice(i, i + 4).map((c) => `<figure><div class="fig">${assemblySvg(c)}</div><figcaption><b>${c.ref} - ${esc(c.spec.name)}</b> · ${esc(c.wall)} à ${c.from} mm · ${c.spec.width} × ${c.spec.height} × ${c.spec.depth}${c.spec.plinth ? ` + plinthe ${c.spec.plinth}` : ''} · ${c.spec.fronts === 'drawers' ? `${c.spec.front_count} tiroir(s)` : c.spec.fronts === 'doors' ? `${c.spec.front_count} porte(s)` : 'sans façade'}${c.spec.shelves ? ` · ${c.spec.shelves} étagère(s)` : ''}</figcaption></figure>`).join('')}</div>
      <div class="note">À gauche : vue de face sans façades (façades en pointillés). À droite : coupe de côté, façade à gauche, fond à droite.</div>`);
  }

  if (files.length) {
    page('FICHIERS MACHINE', `${table(['Meuble', 'Fichier DXF pour 2020 CAM'], files.map((f) => [esc(f.cabinet), esc(f.file)]), 'small')}
      <div class="note">Un DXF par meuble : contours et perçages sur les calques de l'atelier. Les programmes .pgm de la SCM TECH Z2 sont générés et vérifiés dans 2020 CAM par l'atelier.</div>`);
  }

  const css = `${CSS} table.small { font-size: 8.5pt; } table.small td, table.small th { padding: 1mm 1.8mm; }
    .asm { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 4mm; flex: 1; min-height: 0; }
    .asm figure { margin: 0; display: flex; flex-direction: column; min-height: 0; border: 1px solid #ddd; padding: 2mm; }
    .asm figcaption { font-size: 8.5pt; color: #444; }`;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(`GO PROD ${version} - ${client}`)}</title><style>${css}</style></head><body>${pages.join('')}</body></html>`;
}

module.exports = { build, csv, csv2020, camNames, CAM_DEFAULTS, html, assemblySvg, edges, edgeCode, SHEET };
