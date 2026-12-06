'use strict';
// Atet Studio projects, read and written by the connector so Claude Desktop works on the same projects as the app:
//   <workspace>\Projets\<slug>\projet.json   {name, client, notes, created, updated, session_id, cabinets: [{spec, position, drawn}]}
//   <workspace>\Projets\<slug>\DXF\          the DXF files
// Same layout and rules as engine/atet_engine/projects.py. Workspace: ATET_WORKSPACE, else Documents\Atet Studio.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cabinet = require('./cabinet');

const SPEC_KEYS = ['name', 'type', 'width', 'height', 'depth', 'thickness', 'back_thickness', 'plinth', 'shelves', 'fronts', 'front_count', 'gap'];

function root() {
  const ws = (process.env.ATET_WORKSPACE || '').includes('${') ? '' : process.env.ATET_WORKSPACE;
  const d = path.join(ws || path.join(os.homedir(), 'Documents', 'Atet Studio'), 'Projets');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function slugify(name) {
  const s = String(name).normalize('NFKD').replace(/[^\x00-\x7f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return s.slice(0, 48) || 'projet';
}

function dir(slug) {
  if (!/^[a-z0-9-]{1,60}$/.test(slug || '')) throw new Error(`Projet introuvable : « ${slug} »`);
  const d = path.join(root(), slug);
  if (!fs.existsSync(path.join(d, 'projet.json'))) throw new Error(`Projet introuvable : « ${slug} ». Utilisez project_list.`);
  return d;
}

function load(slug) {
  return JSON.parse(fs.readFileSync(path.join(dir(slug), 'projet.json'), 'utf8').replace(/^﻿/, ''));
}

function write(slug, P) {
  const f = path.join(dir(slug), 'projet.json');
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(P, null, 2), 'utf8');
  fs.renameSync(tmp, f);
}

function cleanCabinet(c, i) {
  if (!c || typeof c !== 'object' || !c.spec || typeof c.spec !== 'object') throw new Error(`meuble ${i + 1} : « spec » manquant`);
  const spec = {};
  for (const k of SPEC_KEYS) if (c.spec[k] !== undefined && c.spec[k] !== null) spec[k] = c.spec[k];
  if (!spec.name) spec.name = `Meuble ${i + 1}`;
  spec.name = String(spec.name).slice(0, 80);
  cabinet.normalize(spec);                                   // throws with a French message when a size is wrong
  const pos = c.position || {};
  const position = {};
  for (const k of ['x', 'y', 'z', 'rot']) {                  // rot: degrees about the vertical axis
    if (k === 'rot' && pos.rot === undefined) continue;
    const v = pos[k] === undefined ? 0 : Number(pos[k]);
    if (!Number.isFinite(v)) throw new Error(`meuble ${i + 1} : position ${k} invalide`);
    position[k] = v;
  }
  return { spec, position, drawn: !!c.drawn };
}

function create(name, client, notes) {
  name = String(name || '').trim();
  if (!name) throw new Error('Donnez un nom au projet.');
  const base = slugify(name);
  let slug = base;
  for (let n = 2; fs.existsSync(path.join(root(), slug)); n++) slug = `${base}-${n}`;
  const d = path.join(root(), slug);
  fs.mkdirSync(path.join(d, 'DXF'), { recursive: true });
  const now = Date.now() / 1000;
  fs.writeFileSync(path.join(d, 'projet.json'), JSON.stringify({ name, client: String(client || '').trim(), notes: String(notes || '').trim(), created: now, updated: now, session_id: null, cabinets: [] }, null, 2), 'utf8');
  return slug;
}

function list() {
  const r = root();
  return fs.readdirSync(r, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(r, e.name, 'projet.json')))
    .map((e) => {
      try {
        const P = JSON.parse(fs.readFileSync(path.join(r, e.name, 'projet.json'), 'utf8').replace(/^﻿/, ''));
        return { slug: e.name, name: P.name, client: P.client || '', cabinets: (P.cabinets || []).length, updated: P.updated || 0 };
      } catch (err) {
        return { slug: e.name, name: e.name, error: 'projet.json illisible', cabinets: 0, updated: 0 };
      }
    })
    .sort((a, b) => b.updated - a.updated);
}

function saveCabinets(slug, cabs) {
  if (!Array.isArray(cabs)) throw new Error('« cabinets » doit être une liste.');
  const clean = cabs.map(cleanCabinet);
  const names = clean.map((c) => c.spec.name);
  const dup = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (dup.length) throw new Error(`Deux meubles portent le même nom : ${dup.join(', ')}`);
  const P = load(slug);
  P.cabinets = clean;
  P.updated = Date.now() / 1000;
  write(slug, P);
  return P;
}

function markDrawn(slug, name) {
  const P = load(slug);
  const c = (P.cabinets || []).find((x) => x.spec && x.spec.name === name);
  if (!c) return false;
  c.drawn = true;
  P.updated = Date.now() / 1000;
  write(slug, P);
  return true;
}

function dxfDir(slug) {
  const d = path.join(dir(slug), 'DXF');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

// the AutoCAD sheets (existing room, kitchen plans), kept apart from the CAM DXF files
function plansDir(slug) {
  const d = path.join(dir(slug), 'Plans');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

module.exports = { root, create, list, load, saveCabinets, markDrawn, dxfDir, plansDir, dir };
