'use strict';
// Atet's own 2020 data, read from the workshop's folders (never from 2020's program code):
//   2020 CAM V7\Serveur\Data\Agencement.plcdat   fittings: dowels, screws, minifix, hinges, plates, slides, locks, feet, handles
//   2020 CAM V7\Serveur\Data\Materiau.plcdat     materials, edgings and sheet / offcut formats
//   2020 CAM V7\Serveur\Data\Outil.plcdat, *.plccnc   tools and machines (table size, post-processor)
//   Base CAD V7\Configuration\Modèles\Matières\*.csv  supplier catalogues (EGGER, POLYREY, HUBLER…)
//   Base CAD V7\Configuration\Modèles\DXF\20-20CAM.xml layer names 2020 CAM expects
// The .plcdat / .plccnc files are Access databases: they are read with Windows' Access driver (ACE OLEDB) through
// PowerShell, then everything is kept in one JSON file next to the projects.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const projects = require('./projects');

const DESKTOP = path.join(os.homedir(), 'Desktop');
// the 2020 folders: the app's settings (env), else found by the auto-detect scan, else the usual Desktop copies
const envDir = (n) => { const v = process.env[n]; return v && !v.includes('${') ? v.trim() : ''; };
const DEFAULTS = {
  get cam() { return envDir('ATET_2020_CAM') || require('./detect').folders2020().cam || path.join(DESKTOP, '2020 CAM V7'); },
  get cad() { return envDir('ATET_BASE_CAD') || require('./detect').folders2020().cad || path.join(DESKTOP, 'Base CAD V7'); },
};
const FILE = () => path.join(path.dirname(projects.root()), 'Bibliotheque', 'atet-2020.json');
const KIND = { 1: 'tourillon', 2: 'vis', 3: 'assemblage', 4: 'charnière', 5: 'platine', 6: 'coulisse', 7: 'serrure', 8: 'pied', 9: 'poignée' };
const MAT_KIND = { 0: 'panneau', 1: 'stratifié', 2: 'chant' };

const PS = String.raw`param([string]$Out, [string]$List)
$Files = $List.Split('|')
$ErrorActionPreference = 'Stop'
foreach ($p in $Files) {
  $c = New-Object System.Data.OleDb.OleDbConnection("Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$p;Mode=Read")
  $c.Open(); $res = @{}
  foreach ($n in ($c.GetSchema('Tables') | Where-Object TABLE_TYPE -eq 'TABLE').TABLE_NAME) {
    $da = New-Object System.Data.OleDb.OleDbDataAdapter("SELECT * FROM [$n]", $c); $dt = New-Object System.Data.DataTable; [void]$da.Fill($dt)
    if ($dt.Rows.Count -eq 0) { continue }
    $cols = $dt.Columns | Where-Object { $_.DataType -ne [byte[]] } | ForEach-Object ColumnName
    $res[$n] = @($dt.Rows | ForEach-Object { $row = $_; $o = [ordered]@{}; foreach ($k in $cols) { if ($row[$k] -isnot [DBNull]) { $o[$k] = $row[$k] } }; $o })
  }
  $c.Close()
  $res | ConvertTo-Json -Depth 4 -Compress | Out-File -Encoding utf8 (Join-Path $Out ([IO.Path]::GetFileName($p) + '.json'))
}`;

function readAccess(files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atet-2020-'));
  const script = path.join(tmp, 'export.ps1');
  fs.writeFileSync(script, PS, 'utf8');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Out', tmp, '-List', files.join('|')], { encoding: 'utf8', timeout: 180000 });
  const out = {};
  for (const f of files) {
    const j = path.join(tmp, `${path.basename(f)}.json`);
    if (fs.existsSync(j)) out[path.basename(f)] = JSON.parse(fs.readFileSync(j, 'utf8').replace(/^﻿/, '') || '{}');
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!Object.keys(out).length) throw new Error(`Lecture des bases 2020 CAM impossible (pilote Access ACE requis). ${(r.stderr || r.error?.message || '').slice(0, 300)}`);
  return out;
}

const arr = (v) => (v == null ? [] : [].concat(v));
const num = (s) => { const n = parseFloat(String(s).replace(',', '.')); return Number.isFinite(n) ? n : null; };

// "MP08 12" = drill Ø8, 12 deep ; "ML04 Z+2" = Ø4 through the panel + 2 ; plain numbers are offsets / spacings
function drills(params) {
  const out = [];
  for (let i = 0; i < params.length; i++) {
    const m = /^M([PL])\s*(\d+(?:[.,]\d+)?)$/i.exec(params[i]);
    if (m) { out.push({ tool: params[i], d: num(m[2]), depth: params[i + 1] ?? '', through: /z\s*\+/i.test(params[i + 1] || '') }); i++; }
  }
  return out;
}

function hardware(ag) {
  const items = arr(ag.Tg_Item).map((it) => {
    const params = [];
    for (let k = 1; k <= 20; k++) { const v = it[`Gt_Param${String(k).padStart(2, '0')}`]; if (v !== undefined && v !== '') params.push(String(v)); }
    const h = { id: it.Gt_Item, ref: it.Gt_Reference, kind: KIND[it.Gt_Type] || `type ${it.Gt_Type}`, drills: drills(params), params };
    if (h.kind === 'poignée') h.entraxe = num(params[params.length - 1]);
    const sizes = arr(ag.Tg_Items).filter((s) => s.Gs_Gt_Item === it.Gt_Item);
    if (sizes.length) h.lengths = sizes.map((s) => ({ length: s.Gs_Dimension, holes: [1, 2, 3, 4, 5, 6].map((k) => s[`Gs_Position${k}`]).filter((v) => v) }));
    return h;
  });
  // how many fixings, and how far apart, for a joint of a given length (Tg_Methode → Tg_Distance → Tg_Disposition)
  const methods = arr(ag.Tg_Methode).map((m) => ({
    id: m.Ge_Methode, ref: m.Ge_Reference,
    rules: arr(ag.Tg_Distance).filter((d) => d.Gd_Ge_Methode === m.Ge_Methode).sort((a, b) => a.Gd_Valeur - b.Gd_Valeur).map((d) => ({
      upTo: d.Gd_Valeur,
      fixings: arr(ag.Tg_Disposition).filter((x) => x.Gp_Gd_Distance === d.Gd_Distance).map((x) => ({ item: x.Gp_Item, from: num(x.Gp_Position) ?? x.Gp_Position, spacing: num(x.Gp_Entraxe), count: num(x.Gp_Nombre) })),
    })),
  }));
  return { items, methods };
}

function materials(mt) {
  return arr(mt.Tt_Materiau).filter((m) => m.Co_Reference && m.Co_Reference !== '...').map((m) => {
    const f = arr(mt.Tt_Format).filter((x) => x.Ad_Co_Materiau === m.Co_Materiau);
    const o = { ref: m.Co_Reference.trim(), kind: MAT_KIND[m.Co_Type] || `type ${m.Co_Type}`, grain: !!m.Co_Fil };
    if (o.kind === 'chant') Object.assign(o, { height: m.Co_Dim2, thickness: m.Co_Dim3 });
    const sheets = f.filter((x) => x.Ad_Dim1 > 1 && x.Ad_Dim2 > 1).map((x) => ({ length: x.Ad_Dim1, width: x.Ad_Dim2, thickness: x.Ad_Dim3, ref: x.Ad_Reference, ...(x.Ad_Type === 1 ? {} : { chute: true }) }));
    if (sheets.length) o.formats = sheets;
    const th = [...new Set(sheets.map((s) => s.thickness).filter((t) => t > 0))];
    if (th.length) o.thicknesses = th;
    return o;
  });
}

function catalogues(cad) {
  const dir = path.join(cad, 'Configuration', 'Modèles', 'Matières');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).filter((x) => /\.csv$/i.test(x))) {
    const [head, ...rows] = fs.readFileSync(path.join(dir, f), 'latin1').split(/\r?\n/).filter(Boolean);
    const H = head.split(';');
    const col = (n) => H.indexOf(n);
    const [ref, fin, cls, L, W, T, coll] = ['Référence GP', 'Finition', 'Classe', 'Longueur', 'Largeur', 'Epaisseur', 'Collection'].map(col);
    for (const r of rows) {
      const c = r.split(';');
      if (!c[ref]) continue;
      out.push({ catalogue: f.replace(/\.csv$/i, ''), ref: c[ref], finish: c[fin], kind: (c[cls] || '').toLowerCase(), length: num(c[L]), width: num(c[W]), thickness: num(c[T]), collection: c[coll] });
    }
  }
  return out;
}

function camLayers(cad) {
  const f = path.join(cad, 'Configuration', 'Modèles', 'DXF', '20-20CAM.xml');
  if (!fs.existsSync(f)) return null;
  const s = fs.readFileSync(f, 'utf8');
  const dec = (x) => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const ops = {};
  for (const m of s.matchAll(/<Operation typeName="CSCDxf(\w+)"[\s\S]*?<layerColor>(\d+)[\s\S]*?<layerName>([\s\S]*?)<\/layerName>/g)) {
    ops[m[1]] = { color: +m[2], layer: [...dec(m[3]).matchAll(/ClassName="(\w+)"(?: Name="(\w+)")?>(?:<Val><!\[CDATA\[(.*?)\]\]>)?/g)].map((p) => (p[3] !== undefined ? p[3] : `{${p[2] || p[1]}}`)).join('') || dec(m[3]) };
  }
  return ops;
}

function machines(list) {
  return Object.entries(list).map(([file, db]) => {
    const m = arr(db.Tm_Machine)[0] || {};
    return { file, name: file.replace(/\.plccnc\.json$|\.plccnc$/i, ''), postprocessor: m.Mc_Postprocesseur, table: { length: m.Mc_TableLongueur, width: m.Mc_TableLargeur },
      spindles: arr(db.Tm_Broche).length, tools: [...new Set(arr(db.Tm_Outillage).map((o) => o.Mb_Lo_Reference).filter(Boolean))] };
  });
}

function importFrom({ cam = DEFAULTS.cam, cad = DEFAULTS.cad } = {}) {
  const data = path.join(cam, 'Serveur', 'Data');
  if (!fs.existsSync(data)) throw new Error(`Dossier 2020 CAM introuvable : ${data}`);
  const want = ['Agencement.plcdat', 'Materiau.plcdat', 'Outil.plcdat', ...fs.readdirSync(data).filter((f) => /\.plccnc$/i.test(f) && !/default/i.test(f))];
  const db = readAccess(want.map((f) => path.join(data, f)).filter((f) => fs.existsSync(f)));
  const tools = arr((db['Outil.plcdat'] || {}).Tl_Outil).map((o) => ({ ref: o.Lo_Reference, d: o.Lo_Diametre, depth: o.Lo_Profondeur }));
  const lib = {
    imported: new Date().toISOString(), sources: { cam, cad },
    hardware: hardware(db['Agencement.plcdat'] || {}),
    materials: materials(db['Materiau.plcdat'] || {}),
    tools,
    machines: machines(Object.fromEntries(Object.entries(db).filter(([k]) => /\.plccnc$/i.test(k)))),
    camLayers: camLayers(cad),
    catalogues: catalogues(cad),
  };
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(lib, null, 1), 'utf8');
  return lib;
}

function load() {
  if (!fs.existsSync(FILE())) return null;
  return JSON.parse(fs.readFileSync(FILE(), 'utf8'));
}

function summary(lib) {
  const by = (list, k) => list.reduce((m, x) => ((m[x[k]] = (m[x[k]] || 0) + 1), m), {});
  return {
    fichier: FILE(),
    importe_le: lib.imported,
    quincaillerie: by(lib.hardware.items, 'kind'),
    regles_de_fixation: lib.hardware.methods.length,
    matieres_atelier: by(lib.materials, 'kind'),
    catalogues_fournisseurs: by(lib.catalogues, 'catalogue'),
    outils: lib.tools.length,
    machines: lib.machines.map((m) => `${m.name} (${m.postprocessor}, table ${m.table.length} x ${m.table.width})`),
  };
}

// search the library: fittings, workshop materials and supplier catalogues
function search(lib, q, kind) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s) => words.every((w) => s.toLowerCase().includes(w));
  const res = [];
  if (!kind || kind === 'quincaillerie') for (const h of lib.hardware.items) if (hit(`${h.ref} ${h.kind}`)) res.push({ type: 'quincaillerie', ...h });
  if (!kind || kind === 'regle') for (const m of lib.hardware.methods) if (hit(m.ref)) res.push({ type: 'règle de fixation', ...m });
  if (!kind || kind === 'matiere') for (const m of lib.materials) if (hit(`${m.ref} ${m.kind}`)) res.push({ type: 'matière atelier', ...m });
  if (!kind || kind === 'catalogue') for (const c of lib.catalogues) if (hit(`${c.ref} ${c.finish} ${c.collection} ${c.catalogue} ${c.kind}`)) res.push({ type: 'catalogue', ...c });
  return res;
}

// fixings for one joint of length L with a fixing method, e.g. ('Tourillon + Vis', 530)
function fixingsFor(lib, methodRef, L) {
  const m = lib.hardware.methods.find((x) => x.ref.toLowerCase() === String(methodRef).toLowerCase());
  if (!m) return null;
  const rule = m.rules.find((r) => L <= r.upTo) || m.rules[m.rules.length - 1];
  return { method: m.ref, length: L, rule: rule.upTo, fixings: rule.fixings };
}

module.exports = { importFrom, load, summary, search, fixingsFor, FILE, DEFAULTS, readAccess };
