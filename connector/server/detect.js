'use strict';
// Auto-detect the software of Atet's workflow on this PC: SketchUp, AutoCAD, 2020 CAM, Base CAD (2020's CAD) and the
// folder where 2020 CAM writes the machine programs. Read-only: only folder listings and the Windows uninstall list.
// 2020 is often a copied folder (no installer entry), so it is found by its files: 2020Cam.exe, Base CAD's Exports.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ls = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const verOf = (name) => { const m = String(name).match(/(\d+(?:\.\d+)?)/g); return m ? parseFloat(m[m.length - 1]) : 0; };

// places a workshop PC keeps 2020: the desktops (OneDrive too), the user folder, Program Files, drive roots
function roots() {
  const home = os.homedir();
  const out = [path.join(home, 'Desktop'), path.join(home, 'Bureau'), path.join(home, 'Documents'), home];
  for (const d of ls(home)) if (d.isDirectory() && /^OneDrive/i.test(d.name)) out.push(path.join(home, d.name, 'Desktop'), path.join(home, d.name, 'Bureau'));
  out.push(path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'));
  for (const v of ['ProgramFiles', 'ProgramFiles(x86)']) if (process.env[v]) out.push(process.env[v]);
  if (process.platform === 'win32') for (const l of 'CDEFG') if (isDir(`${l}:\\`)) out.push(`${l}:\\`);
  return [...new Set(out.map((p) => path.resolve(p)))].filter(isDir);
}

// every folder at depth 0..1 under the roots
function candidates(rs) {
  const out = [];
  for (const r of rs || roots()) {
    out.push(r);
    for (const d of ls(r)) if (d.isDirectory() && !/^(Windows|\$|System Volume)/i.test(d.name)) out.push(path.join(r, d.name));
  }
  return [...new Set(out)];
}

function uninstallEntries(pattern) {
  if (process.platform !== 'win32') return [];
  const out = [];
  for (const hive of ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall']) {
    let txt = '';
    try { txt = execFileSync('reg', ['query', hive, '/s', '/f', pattern, '/d'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000 }); } catch { continue; }
    for (const block of txt.split(/\r?\n(?=HKEY_)/)) {
      const name = (block.match(/DisplayName\s+REG_SZ\s+(.+)/) || [])[1];
      const loc = (block.match(/InstallLocation\s+REG_SZ\s+(.+)/) || [])[1];
      if (name) out.push({ name: name.trim(), folder: loc ? loc.trim().replace(/\\$/, '') : '' });
    }
  }
  return out;
}

function sketchup(dirs) {
  const found = new Map();
  const add = (folder) => {
    // SketchUp 2025+ keeps its exe in a SketchUp subfolder
    const exe = [path.join(folder, 'SketchUp.exe'), path.join(folder, 'SketchUp', 'SketchUp.exe')].find(isFile);
    if (exe) found.set(exe.toLowerCase(), { name: path.basename(folder), version: verOf(path.basename(folder)), exe });
  };
  for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) for (const d of ls(path.join(pf, 'SketchUp'))) if (d.isDirectory()) add(path.join(pf, 'SketchUp', d.name));
  for (const e of dirs.reg.filter((x) => /sketchup/i.test(x.name) && x.folder)) add(e.folder);
  return [...found.values()].sort((a, b) => b.version - a.version);
}

function autocad(dirs) {
  const found = new Map();
  const add = (folder) => {
    const exe = path.join(folder, 'acad.exe');
    if (isFile(exe)) found.set(exe.toLowerCase(), { name: path.basename(folder), version: verOf(path.basename(folder)), exe });
  };
  for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) for (const d of ls(path.join(pf, 'Autodesk'))) if (d.isDirectory() && /autocad/i.test(d.name)) add(path.join(pf, 'Autodesk', d.name));
  for (const e of dirs.reg.filter((x) => /autocad/i.test(x.name) && x.folder)) add(e.folder);
  return [...found.values()].sort((a, b) => b.version - a.version);
}

// 2020 CAM: the folder holding 2020Cam.exe (newest version first)
function cam2020(cands) {
  const hits = cands.filter((d) => isFile(path.join(d, '2020Cam.exe'))).map((folder) => ({ folder, exe: path.join(folder, '2020Cam.exe'), version: verOf(path.basename(folder)), jobs: isDir(path.join(folder, 'Backup')) }));
  return hits.sort((a, b) => b.version - a.version);
}

// Base CAD: a folder with Exports next to Bibliothèque / Configuration (Base CAD's own layout)
function baseCad(cands) {
  const hits = cands.filter((d) => isDir(path.join(d, 'Exports')) && (/base\s*cad/i.test(path.basename(d)) || isDir(path.join(d, 'Bibliothèque')) || isDir(path.join(d, 'Configuration'))))
    .map((folder) => ({ folder, exports: path.join(folder, 'Exports'), version: verOf(path.basename(folder)) }));
  return hits.sort((a, b) => (/base\s*cad/i.test(path.basename(b.folder)) - /base\s*cad/i.test(path.basename(a.folder))) || b.version - a.version);
}

// the folder with the most (then the newest) .pgm under 2020 CAM, 4 levels deep at most
function programs(camFolder, exts = ['.pgm']) {
  if (!camFolder) return null;
  let best = null;
  const walk = (d, depth) => {
    let n = 0, newest = 0;
    for (const e of ls(d)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 4 && !/^(Backup|Help Files)$/i.test(e.name)) walk(p, depth + 1); }
      else if (exts.includes(path.extname(e.name).toLowerCase())) { n++; try { newest = Math.max(newest, fs.statSync(p).mtimeMs); } catch { /* skip */ } }
    }
    if (n && (!best || n > best.count || (n === best.count && newest > best.newest))) best = { folder: d, count: n, newest };
  };
  walk(camFolder, 0);
  return best && { folder: best.folder, count: best.count, modified: new Date(best.newest).toISOString() };
}

function scan({ extensions, roots: rs } = {}) {
  const reg = [...uninstallEntries('SketchUp'), ...uninstallEntries('AutoCAD')];
  const cands = candidates(rs);
  const cams = cam2020(cands), cads = baseCad(cands);
  return {
    scanned: new Date().toISOString(),
    sketchup: sketchup({ reg }),
    autocad: autocad({ reg }),
    cam2020: cams,
    basecad: cads,
    programs: programs(cams[0] && cams[0].folder, extensions),
  };
}

function reportText(r) {
  const one = (list, f) => (list.length ? list.map(f).join(' ; ') : 'introuvable');
  return [
    `SketchUp : ${one(r.sketchup, (x) => `${x.name} (${x.exe})`)}`,
    `AutoCAD : ${one(r.autocad, (x) => `${x.name} (${x.exe})`)}`,
    `2020 CAM : ${one(r.cam2020, (x) => x.folder)}`,
    `Base CAD : ${one(r.basecad, (x) => x.folder)}`,
    `Programmes machine (.pgm) : ${r.programs ? `${r.programs.folder} (${r.programs.count})` : 'aucun .pgm trouvé dans 2020 CAM'}`,
  ].join('\n');
}

let cached = null;
// the 2020 folders for the other modules: settings first, then this scan (once per process)
function folders2020() {
  if (!cached) { const cands = candidates(); cached = { cam: (cam2020(cands)[0] || {}).folder, cad: (baseCad(cands)[0] || {}).folder }; }
  return cached;
}

module.exports = { scan, reportText, folders2020 };
