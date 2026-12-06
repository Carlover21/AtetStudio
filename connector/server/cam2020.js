'use strict';
// The link with 2020 CAD / 2020 CAM, through their folders only (the 2020 programs have no API and are not opened):
//   send:   the GO PROD cut list + per-part DXF go into Base CAD's Exports folder, where 2020 CAM imports from
//           (Exports\DXF\<job>\<cabinet>\<part>.dxf and Exports\CSV\<job>.csv, like Base CAD's own exports)
//   status: is the 2020 library older than the 2020 data it was read from?
const fs = require('fs');
const path = require('path');
const library2020 = require('./library2020');

const exportsRoot = (cfg) => cfg.cadExportFolder || path.join(library2020.DEFAULTS.cad, 'Exports');
// the CSV is latin1: a name outside latin1 (œ, ’…) would point at a folder that doesn't exist
const safe = (s) => String(s).replace(/[’‘]/g, "'").replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/[^\x20-\xff]+/g, ' ').replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Projet';

// newest GO PROD cut list for 2020 CAM in the project's Production folder
function latestCamCsv(dir) {
  const out = path.join(dir, 'Production');
  const list = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => /^Debits_2020CAM_.*\.csv$/i.test(f)) : [];
  if (!list.length) throw new Error("Pas encore de GO PROD pour ce projet : générez-le d'abord (production_dossier).");
  list.sort((a, b) => fs.statSync(path.join(out, b)).mtimeMs - fs.statSync(path.join(out, a)).mtimeMs);
  return path.join(out, list[0]);
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  let n = 0;
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) n += copyDir(a, b);
    else { fs.copyFileSync(a, b); n++; }
  }
  return n;
}

// dxfDir = the project's DXF\Production folder the CSV points to
function send({ dir, dxfDir, label, cfg, overwrite = false }) {
  const csvFile = latestCamCsv(dir);
  if (!fs.existsSync(dxfDir)) throw new Error("Les DXF de production manquent : relancez le GO PROD (production_dossier).");
  const root = exportsRoot(cfg);
  if (!fs.existsSync(root)) throw new Error(`Dossier d'export de Base CAD introuvable : ${root}. Réglez-le dans les réglages (dossier d'export 2020).`);
  const version = (/_(V[^_]*)\.csv$/i.exec(path.basename(csvFile)) || [])[1] || '';
  const job = safe(`${label} ${version}`);
  const dxfTo = path.join(root, 'DXF', job);
  const csvTo = path.join(root, 'CSV', `${job}.csv`);
  // the last column holds each part's DXF path: every line must point into the GO PROD's DXF folder, checked before copying
  const src = path.resolve(dxfDir);
  const lines = fs.readFileSync(csvFile, 'latin1').split(/\r?\n/).filter((l) => l.trim());
  const bad = [];
  const csv = lines.map((line) => {
    const m = /;"([^"]*)"$/.exec(line);
    const rel = m && m[1] ? path.relative(src, m[1]) : '..';
    if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(m[1])) { bad.push((/^"([^"]*)"/.exec(line) || [])[1] || line.slice(0, 20)); return line; }
    return line.slice(0, m.index) + `;"${path.join(dxfTo, rel)}"`;
  });
  if (!lines.length) throw new Error(`La liste de débit ${path.basename(csvFile)} est vide : relancez le GO PROD.`);
  if (bad.length) throw new Error(`${bad.length} pièce(s) de ${path.basename(csvFile)} ne pointent pas vers un DXF du GO PROD (${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}) : relancez le GO PROD puis renvoyez.`);
  if (!overwrite && (fs.existsSync(dxfTo) || fs.existsSync(csvTo))) throw new Error(`EXISTE : ${job} a déjà été envoyé à 2020 CAM (${dxfTo}). Relancez avec overwrite pour le remplacer.`);
  if (overwrite) fs.rmSync(dxfTo, { recursive: true, force: true });
  const n = copyDir(dxfDir, dxfTo);
  const missing = csv.filter((l) => !fs.existsSync(/;"([^"]+)"$/.exec(l)[1])).length;
  fs.mkdirSync(path.dirname(csvTo), { recursive: true });
  fs.writeFileSync(csvTo, csv.join('\r\n') + '\r\n', 'latin1');
  const log = path.join(dir, 'Production', 'Envois_2020CAM.txt');
  fs.appendFileSync(log, `${new Date().toISOString()}  ${path.basename(csvFile)} -> ${csvTo} (${n} DXF)\r\n`, 'utf8');
  return { job, csv: csvTo, dxf: dxfTo, files: n, from: csvFile, missing };
}

function sendText(r) {
  return [
    `Envoyé à 2020 CAM : « ${r.job} »`,
    `Liste de débit : ${r.csv}`,
    `${r.files} DXF : ${r.dxf}`,
    r.missing ? `Attention : ${r.missing} ligne(s) pointent vers un DXF absent.` : 'Chaque ligne pointe vers son DXF.',
    `Dans 2020 CAM : importez ${path.basename(r.csv)} (modèle « Debits_2020CAM »), vérifiez les pièces puis générez les programmes .pgm.`,
  ].join('\n');
}

// the 2020 files the library is read from, with their dates
function sourceFiles(sources = {}) {
  const cam = sources.cam || library2020.DEFAULTS.cam, cad = sources.cad || library2020.DEFAULTS.cad;
  const out = [];
  const add = (f) => { if (fs.existsSync(f)) out.push({ file: f, mtime: fs.statSync(f).mtimeMs }); };
  const data = path.join(cam, 'Serveur', 'Data');
  for (const f of ['Agencement.plcdat', 'Materiau.plcdat', 'Outil.plcdat']) add(path.join(data, f));
  if (fs.existsSync(data)) for (const f of fs.readdirSync(data).filter((x) => /\.plccnc$/i.test(x) && !/default/i.test(x))) add(path.join(data, f));
  const mat = path.join(cad, 'Configuration', 'Modèles', 'Matières');
  if (fs.existsSync(mat)) for (const f of fs.readdirSync(mat).filter((x) => /\.csv$/i.test(x))) add(path.join(mat, f));
  add(path.join(cad, 'Configuration', 'Modèles', 'DXF', '20-20CAM.xml'));
  return out;
}

function status() {
  const lib = library2020.load();
  if (!lib) return { imported: null, stale: true, changed: [], missing: true };
  const t = Date.parse(lib.imported);
  const changed = sourceFiles(lib.sources).filter((f) => f.mtime > t).map((f) => path.basename(f.file));
  return { imported: lib.imported, stale: changed.length > 0, changed, missing: false };
}

module.exports = { send, sendText, status, sourceFiles, latestCamCsv, exportsRoot };
