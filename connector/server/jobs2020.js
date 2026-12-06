'use strict';
// Learning from Atet's new jobs: read the latest 2020 CAM jobs (.plccam, Access databases kept by 2020 CAM in
// "2020 CAM V7\Backup\<date>\"), rebuild each standard carcass with the app's rules (cabinet.js) and list where
// Atet's real parts differ. Read-only: 2020 CAM's files are never written.
// In a job, Tb_Piece holds the parts; Pi_Groupe is the cabinet name ("CB 60X2", "EVIER 80X4"), Pi_Designation the
// part ("COTE GAUCHE", "DESSOUS", "TRAVERSE AV", "DOS", "PORTE DROITE"…); Tb_Usinage holds the drilling.
const fs = require('fs');
const path = require('path');
const cabinet = require('./cabinet');
const library2020 = require('./library2020');

const TOL = 1;                                   // mm
const T = 18;                                    // Atet's carcass board
const HINGE = { end: 110, cup: 22.5, pin: 32, spread: 22.5 };
const arr = (v) => (v == null ? [] : [].concat(v));
const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const near = (a, b) => Math.abs(a - b) <= TOL;
const fmt = (p) => `${p.length} × ${p.width} × ${p.thickness}`;

function findJobs({ cam, limit = 10 } = {}) {
  const root = cam || library2020.DEFAULTS.cam;
  const backup = path.join(root, 'Backup');
  if (!fs.existsSync(backup)) throw new Error(`Dossier introuvable : ${backup}. Indiquez le dossier 2020 CAM V7.`);
  const out = [];
  for (const d of fs.readdirSync(backup, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(backup, d.name))) {
      if (!/\.plccam$/i.test(f)) continue;
      const file = path.join(backup, d.name, f);
      out.push({ file, name: f.replace(/\.plccam$/i, ''), modified: fs.statSync(file).mtime.toISOString() });
    }
  }
  // 2020 CAM backs a job up again each day it is saved: keep the newest copy of each job
  const seen = new Set();
  return out.sort((a, b) => (a.modified < b.modified ? 1 : -1)).filter((j) => !seen.has(j.name.toLowerCase()) && seen.add(j.name.toLowerCase())).slice(0, limit);
}

// part role from the 2020 designation; null = not part of the standard carcass
function roleOf(des) {
  const d = des.trim().toUpperCase();
  if (/^COTE/.test(d)) return 'side';
  if (/^DESSOUS/.test(d)) return 'bottom';
  if (/^DESSUS/.test(d)) return 'top';
  if (/^TRAVERSE AV/.test(d)) return 'rail';
  if (/^DOS TIROIR/.test(d)) return 'drawer_back';
  if (/^FOND TIROIR/.test(d)) return 'drawer_bottom';
  if (/^DOS$/.test(d)) return 'back';
  if (/^TABLETTE/.test(d)) return 'shelf';
  if (/^PORTE/.test(d)) return 'door';
  if (/^FACADE TIROIR/.test(d)) return 'drawer_front';
  if (/^(FILEUR|TRAVERSE AR|SOCLE|PLINTHE)/.test(d)) return 'ignore';   // fillers, rear rail, plinth: fitted on site
  return 'special';                                                      // montant, séparation, panneau, retour…
}

const cut = (p) => {
  const [a, b] = [num(p.Pi_Longueur), num(p.Pi_Largeur)].sort((x, y) => y - x);
  return { length: a, width: b, thickness: num(p.Pi_Epaisseur) };
};

// one 2020 cabinet (its parts) -> the app spec, or a reason to skip it
function specOf(parts) {
  const by = (r) => parts.filter((p) => p.role === r);
  const sides = by('side'), bottoms = by('bottom');
  const special = parts.find((p) => p.role === 'special');
  if (special) return { skip: `meuble spécial (${special.des})` };
  if (!sides.length || !bottoms.length) return { skip: 'pas de côtés ou de dessous : pas un caisson standard' };
  if (parts.some((p) => ['side', 'bottom', 'top', 'rail', 'back', 'shelf'].includes(p.role) && p.cut.thickness !== T)) return { skip: `caisson qui n'est pas en ${T} mm` };
  const side = sides[0].raw;
  const H = num(side.Pi_Longueur), D = num(side.Pi_Largeur);
  if (!H || !D || H < D) return { skip: 'côté plus profond que haut : meuble spécial' };
  if (sides.some((p) => !near(num(p.raw.Pi_Longueur), H) || !near(num(p.raw.Pi_Largeur), D))) return { skip: 'côtés de tailles différentes' };
  const bot = bottoms[0].cut;
  const inner = Math.abs(bot.width - D) <= Math.abs(bot.length - D) ? bot.length : bot.width;   // the dimension that isn't the depth
  const W = Math.round((inner + 2 * T) * 10) / 10;
  const type = H >= 1200 ? 'tall' : D <= 400 ? 'wall' : 'base';
  const doors = by('door').length, drawers = by('drawer_front').length;
  if (doors && drawers) return { skip: 'portes et tiroirs mélangés' };
  const spec = { type, width: W, height: H, depth: D, fronts: drawers ? 'drawers' : doors ? 'doors' : 'none', front_count: drawers || doors, shelves: by('shelf').length };
  try { cabinet.normalize(spec); } catch (e) { return { skip: `hors des limites de l'app (${e.message})` }; }
  return { spec };
}

// Atet's door drilling against the Salice pattern of the app
function hingeIssues(door, ops) {
  const L = door.cut.length, w = door.cut.width;
  const at = (ref) => ops.filter((u) => String(u.Pu_OutilReference || '').toLowerCase().startsWith(ref)).map((u) => ({ x: num(u.Pu_PositionX), y: num(u.Pu_PositionY) })).filter((h) => h.x != null && h.y != null);
  const cups = at('35'), pins = at('10');
  if (!cups.length) return ['pas de boîtier Ø35'];
  const out = [];
  if (cups.some((c) => !near(c.y, HINGE.cup) && !near(c.y, w - HINGE.cup))) out.push(`boîtier Ø35 pas à ${HINGE.cup} du chant`);
  const xs = cups.map((c) => c.x).sort((a, b) => a - b);
  if (!near(xs[0], HINGE.end) || !near(L - xs[xs.length - 1], HINGE.end)) out.push(`charnières à ${xs[0]} / ${Math.round((L - xs[xs.length - 1]) * 10) / 10} des bouts (app : ${HINGE.end})`);
  for (const c of cups) {
    const mine = pins.filter((p) => near(Math.abs(p.x - c.x), HINGE.spread));
    if (mine.length !== 2 || mine.some((p) => !near(p.y, HINGE.pin) && !near(p.y, w - HINGE.pin))) { out.push(`tourillons Ø10 pas à ±${HINGE.spread} / ${HINGE.pin} du chant`); break; }
  }
  return out;
}

// compare one cabinet: every Atet part of the carcass must have an app part of the same role and size, and back
function compare(job, name, parts, ops) {
  const s = specOf(parts);
  if (s.skip) return { skip: s.skip };
  // the group name tells a sink unit (« EVIER 80X3 »), like the cabinet names in the app
  if (/[ée]vier/i.test(name) || parts.some((p) => /[ée]vier/i.test(p.des))) s.spec.sink = true;
  const app = cabinet.buildParts(s.spec).parts.map((p) => ({ role: p.role, name: p.name, cut: p.cut }));
  const diffs = [];
  const same = (a, b) => near(a.length, b.length) && near(a.width, b.width) && near(a.thickness, b.thickness);
  const roles = [...new Set([...parts.map((p) => p.role), ...app.map((p) => p.role)])].filter((r) => !['ignore', 'special', 'plinth'].includes(r));
  for (const role of roles) {
    const mine = parts.filter((p) => p.role === role), theirs = app.filter((p) => p.role === role);
    for (const p of mine) if (!theirs.some((q) => same(p.cut, q.cut))) diffs.push({ job, cabinet: name, part: p.des, atet: fmt(p.cut), app: theirs.length ? [...new Set(theirs.map((q) => fmt(q.cut)))].join(', ') : 'absent' });
    if (!mine.length && theirs.length && ['rail', 'top', 'back'].includes(role)) diffs.push({ job, cabinet: name, part: theirs[0].name, atet: 'absent', app: fmt(theirs[0].cut) });
  }
  for (const d of parts.filter((p) => p.role === 'door')) {
    for (const issue of hingeIssues(d, ops.filter((u) => u.Pu_Pi_Piece === d.raw.Pi_Piece))) diffs.push({ job, cabinet: name, part: `${d.des} (perçage)`, atet: issue, app: 'Salice : Ø35 à 22,5, 2 × Ø10 à ±22,5 / 32, à 110 des bouts' });
  }
  return { spec: s.spec, diffs };
}

// pure part: tables of one job -> per-cabinet results (used by checkJobs and by the tests)
function checkTables(job, tables) {
  const P = arr(tables.Tb_Piece), U = arr(tables.Tb_Usinage);
  const groups = new Map();
  const seen = new Set();
  for (const p of P) {
    // a job lists some parts twice (quantity rows); the reference identifies the part
    const key = `${p.Pi_Groupe}|${p.Pi_Reference || p.Pi_Piece}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const des = String(p.Pi_Designation || '').trim();
    const g = String(p.Pi_Groupe || '').trim() || '(sans groupe)';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ raw: p, des, role: roleOf(des), cut: cut(p) });
  }
  const out = { cabinets: 0, matching: 0, differences: [], skipped: [] };
  for (const [name, parts] of groups) {
    if (!parts.some((p) => p.role === 'side')) continue;                 // loose parts, not a cabinet
    const r = compare(job, name, parts, U);
    if (r.skip) { out.skipped.push({ job, cabinet: name, reason: r.skip }); continue; }
    out.cabinets++;
    if (!r.diffs.length) out.matching++;
    out.differences.push(...r.diffs);
  }
  return out;
}

function checkJobs({ cam, limit = 10 } = {}) {
  const jobs = findJobs({ cam, limit });
  const res = { jobs: jobs.length, cabinets: 0, matching: 0, differences: [], skipped: [] };
  if (!jobs.length) return res;
  // the reader keys its results by file name; two backups of the same job share a name, so read them one by one
  for (const j of jobs) {
    let tables;
    try { tables = Object.values(library2020.readAccess([j.file]))[0] || {}; } catch (e) { res.skipped.push({ job: j.name, reason: `illisible : ${e.message}` }); continue; }
    const r = checkTables(j.name, tables);
    res.cabinets += r.cabinets; res.matching += r.matching;
    res.differences.push(...r.differences); res.skipped.push(...r.skipped);
  }
  return res;
}

function jobsReportText(r) {
  const lines = [`${r.jobs} chantier(s) 2020 CAM lus : ${r.cabinets} caisson(s) standard comparés, ${r.matching} identique(s) aux règles de l'app, ${r.cabinets - r.matching} avec des écarts. ${r.skipped.length} meuble(s) non comparé(s) (spéciaux ou hors construction standard).`];
  if (r.differences.length) {
    lines.push('', 'Écarts (Atet → app) :');
    for (const d of r.differences.slice(0, 20)) lines.push(`- ${d.job} · ${d.cabinet} · ${d.part} : Atet ${d.atet} → app ${d.app}`);
    if (r.differences.length > 20) lines.push(`… et ${r.differences.length - 20} autre(s).`);
  }
  return lines.join('\n');
}

module.exports = { findJobs, checkJobs, checkTables, jobsReportText, roleOf };
