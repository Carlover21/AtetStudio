'use strict';
// End-to-end test without SketchUp: starts a fake SketchUp plugin, runs the MCP server
// exactly as Claude Desktop would (stdio), and calls every tool.
// Run: node test/run-tests.js
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atet-test-'));
const out = path.join(tmp, 'sortie');
const machineDir = path.join(tmp, 'machine');
const camDir = path.join(tmp, 'cam');
fs.mkdirSync(machineDir); fs.mkdirSync(camDir);
const PORT = 19876;

// ---- fake SketchUp plugin (same protocol as main.rb) ----
const model = [];
const fake = net.createServer((sock) => {
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const req = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      let res;
      const p = req.params || {};
      if (req.command === 'ping') res = { ok: true, result: { plugin: 'fake', sketchup: '24.0', model: 'test', is_pro: true } };
      else if (req.command === 'create_cabinet') {
        for (const part of p.parts) assert(part.dx > 0 && part.dy > 0 && part.dz > 0, `bad part ${part.name}`);
        model.push({ name: p.name, spec: p.spec, parts: p.parts });
        res = { ok: true, result: { name: p.name, persistent_id: model.length, parts: p.parts.length } };
      } else if (req.command === 'list_cabinets') res = { ok: true, result: model.map((m) => ({ name: m.name, spec: m.spec })) };
      else res = { ok: false, error: `commande inconnue : ${req.command}` };
      sock.write(JSON.stringify({ id: req.id, ...res }) + '\n');
    }
  });
});

let passed = 0;
const check = (name, cond, detail) => {
  if (!cond) { console.error(`FAIL ${name}\n${detail || ''}`); process.exitCode = 1; } else { passed++; console.log(`ok   ${name}`); }
};

fake.listen(PORT, '127.0.0.1', async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: Object.assign({}, process.env, {
      ATET_CONFIG_DIR: path.join(tmp, 'cfg'), ATET_OUTPUT_FOLDER: out, ATET_MACHINE_FOLDER: machineDir,
      ATET_SKETCHUP_PORT: String(PORT), ATET_WORKSPACE: path.join(tmp, 'ws'), ATET_CAD_EXPORT: path.join(tmp, 'exports'),
    }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  srv.stderr.on('data', (d) => { stderr += d; });
  const pending = new Map();
  let buf = '';
  srv.stdout.setEncoding('utf8');
  srv.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      pending.get(msg.id)(msg); pending.delete(msg.id);
    }
  });
  let nextId = 1;
  const rpc = (method, params) => new Promise((res) => { const id = nextId++; pending.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const tool = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args || {} }); return { err: !!r.result.isError, text: r.result.content[0].text }; };

  try {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    check('initialize', init.result && init.result.serverInfo.name === 'atet-connect');
    srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const list = await rpc('tools/list', {});
    check('tools/list has 26 tools', list.result.tools.length === 26, JSON.stringify(list.result.tools.map((t) => t.name)));

    let r = await tool('atet_status');
    check('status sees SketchUp + machine folder', !r.err && r.text.includes('"plugin": "fake"') && r.text.includes('"machine_folder_ok": true'), r.text);

    r = await tool('cabinet_preview', { cabinet: { type: 'base', width: 800, front_count: 2, shelves: 1 } });
    check('preview base 800 2 doors', !r.err && r.text.includes('764 x 530 x 18') && r.text.includes('764 x 170 x 18') && r.text.includes('2 x Porte 1, Porte 2: 756 x 397.5 x 22'), r.text);

    r = await tool('cabinet_preview', { cabinet: { type: 'base', width: 5000 } });
    check('preview rejects bad width', r.err && r.text.includes('la largeur doit être entre'), r.text);

    r = await tool('sketchup_create_cabinet', { cabinet: { name: 'Bas évier 800', type: 'base', width: 800, front_count: 2 }, position: { x: 0, y: 0, z: 0 } });
    check('create in SketchUp', !r.err && r.text.includes('Bas évier 800') && model.length === 1, r.text);
    check('parts carry tags', model[0].parts.every((p) => p.tag && p.tag.startsWith('ATET_')));

    r = await tool('sketchup_create_cabinet', { cabinet: { name: 'Tiroirs 600', fronts: 'drawers', front_count: 3 }, position: { x: 800 } });
    check('create drawer unit', !r.err && model[1].parts.filter((p) => p.role === 'drawer_front').length === 3, r.text);

    r = await tool('cad_generate_dxf', { sketchup_name: 'Bas évier 800' });
    const dxfFile = path.join(out, 'Bas_evier_800.dxf');
    check('DXF from SketchUp cabinet', !r.err && fs.existsSync(dxfFile) && r.text.includes('tous les calques sont conformes'), r.text);

    r = await tool('cad_generate_dxf', { cabinet: { name: 'Haut 400', type: 'wall', width: 400 }, split: true });
    check('split DXF one file per panel', !r.err && fs.readdirSync(out).filter((f) => f.startsWith('Haut_400_')).length === 8, r.text + '\n' + fs.readdirSync(out).join(', '));

    r = await tool('cad_check_layers', { path: dxfFile });
    check('check good DXF', !r.err && r.text.includes('OK - prêt pour 2020 CAM'), r.text);

    const badFile = path.join(out, 'mauvais.dxf');
    fs.writeFileSync(badFile, fs.readFileSync(dxfFile, 'latin1').replace(/\r\nCONTOUR\r\n/g, '\r\nContour \r\n'), 'latin1');
    r = await tool('cad_check_layers', { path: badFile });
    check('check bad DXF finds typo', !r.err && r.text.includes('À CORRIGER') && r.text.includes('"expected": "CONTOUR"'), r.text);

    // ---- 2020 CAM job check: a 600 base as Atet's job lists it matches the app; a 510 bottom is reported
    {
      const jobs = require('../server/jobs2020');
      const pc = (id, des, L, W, T, g = 'CB 60') => ({ Pi_Piece: id, Pi_Groupe: g, Pi_Reference: `${des}_${id}`, Pi_Designation: des, Pi_Longueur: L, Pi_Largeur: W, Pi_Epaisseur: T });
      const cup = (id, x, y, ref) => ({ Pu_Pi_Piece: id, Pu_OutilReference: ref, Pu_PositionX: x, Pu_PositionY: y });
      const Tb_Piece = [pc(1, 'COTE GAUCHE', 760, 530, 18), pc(2, 'COTE DROIT', 760, 530, 18), pc(3, 'DESSOUS', 564, 530, 18), pc(4, 'TRAVERSE AV', 564, 170, 18),
        pc(5, 'DOS', 723.6, 563.6, 18), pc(6, 'Tablette mobile', 564, 482, 18), pc(7, 'PORTE DROITE', 756, 597, 22)];
      const Tb_Usinage = [110, 646].flatMap((x) => [cup(7, x, 22.5, '35mm'), cup(7, x - 22.5, 32, '10mm'), cup(7, x + 22.5, 32, '10mm')]);
      const ok = jobs.checkTables('test', { Tb_Piece, Tb_Usinage });
      const bad = jobs.checkTables('test', { Tb_Piece: Tb_Piece.map((p) => (p.Pi_Designation === 'DESSOUS' ? { ...p, Pi_Largeur: 510 } : p)), Tb_Usinage });
      check('2020 CAM job check: Atet base 600 matches, a 510 bottom is reported', ok.cabinets === 1 && ok.matching === 1 && bad.matching === 0 && bad.differences.some((d) => d.part === 'DESSOUS'), JSON.stringify({ ok, bad }).slice(0, 400));
    }

    // ---- auto-detect: a desktop with 2020 CAM V7 / V8, Base CAD V7 and programs in 2020 CAM's output folder
    {
      const detect = require('../server/detect');
      const desk = path.join(tmp, 'desk');
      const mk = (...p) => fs.mkdirSync(path.join(desk, ...p), { recursive: true });
      const touch = (...p) => fs.writeFileSync(path.join(desk, ...p), '');
      mk('2020 CAM V7', 'Backup'); touch('2020 CAM V7', '2020Cam.exe');
      mk('2020 CAM V8', 'Sorties', 'Programmes'); touch('2020 CAM V8', '2020Cam.exe');
      touch('2020 CAM V8', 'Sorties', 'Programmes', 'A.pgm'); touch('2020 CAM V8', 'Sorties', 'Programmes', 'B.pgm'); touch('2020 CAM V8', 'Sorties', 'C.pgm');
      mk('Base CAD V7', 'Exports'); mk('Base CAD V7', 'Bibliothèque'); mk('Autre', 'Exports');
      const r = detect.scan({ roots: [desk] });
      check('auto-detect finds the newest 2020 CAM, Base CAD and the .pgm folder',
        r.cam2020[0].folder.endsWith('2020 CAM V8') && r.cam2020.length === 2 && r.basecad.length === 1 && r.basecad[0].folder.endsWith('Base CAD V7')
        && r.programs.folder.endsWith(path.join('Sorties', 'Programmes')) && r.programs.count === 2 && detect.reportText(r).includes('Base CAD V7'), JSON.stringify(r).slice(0, 500));
    }

    // ---- drilling: Atet's own A019F1 (bottom 264x530) pattern, for a 300 base cabinet 530 deep (the bottom now runs the full depth)
    const cab = require('../server/cabinet');
    const { parts: dp } = cab.buildParts({ type: 'base', width: 300, depth: 530, front_count: 1 });
    const bas = dp.find((x) => x.role === 'bottom');
    const h4 = bas.holes.filter((h) => h.d === 4 && h.edge === 'v0').map((h) => h.u).join(',');
    const h8 = bas.holes.filter((h) => h.d === 8 && h.edge === 'v0').map((h) => `${h.u}x${h.depth}`).join(',');
    check('bottom drilling matches Atet A019F1', bas.cut.length === 530 && bas.cut.width === 264 && h4 === '20,265,510' && h8 === '60x25,470x25', `${h4} | ${h8}`);
    const cote = dp.find((x) => x.name === 'Côté gauche');
    check('side joint drilling (Ø4 through, Ø8 x10, 9 mm from the end)', cote.holes.filter((h) => h.kind === 'VT' && h.u === 9).length === 3 && cote.holes.filter((h) => h.d === 8 && h.depth === 10).length === 4);
    // ---- Atet's construction, as in its 2020 CAM jobs
    const cut = (spec) => cab.cutListText(cab.buildParts(spec).parts);
    const has = (txt, ...rows) => rows.every((x) => txt.includes(x));
    check('base 600 = Atet sizes', has(cut({ type: 'base', width: 600 }), '760 x 530 x 18', 'Dessous: 564 x 530 x 18', 'Traverse avant: 564 x 170 x 18', 'Dos: 723.6 x 563.6 x 18', 'Tablette 1: 564 x 482 x 18', 'Porte: 756 x 597 x 22'), cut({ type: 'base', width: 600 }));
    check('base 800 two doors 397.5', has(cut({ type: 'base', width: 800, front_count: 2 }), 'Porte 1, Porte 2: 756 x 397.5 x 22'));
    check('base 900 drawers = Atet sizes', has(cut({ type: 'base', width: 900, fronts: 'drawers', front_count: 2 }), '897 x 377 x 22', '829 x 490 x 16', '826 x 160 x 16', '760 x 560 x 18', 'Dessous: 864 x 510 x 18'), cut({ type: 'base', width: 900, fronts: 'drawers', front_count: 2 }));
    const sink = cut({ type: 'base', width: 800, front_count: 2, name: 'Bas évier 800' });
    check('sink unit: 560 deep, bottom 510, no back, no shelf', has(sink, '760 x 560 x 18', 'Dessous: 764 x 510 x 18', '756 x 397.5 x 22') && !sink.includes('Dos:') && !sink.includes('Tablette'), sink);
    const tir3 = cut({ type: 'base', width: 900, fronts: 'drawers', front_count: 3 });
    check('3 drawers: two small on a big one, backs 160', has(tir3, '897 x 376 x 22', '897 x 188 x 22', '3 x Dos tiroir 1, Dos tiroir 2, Dos tiroir 3: 826 x 160 x 16'), tir3);
    check('wall 600 x 800 = Atet sizes', has(cut({ type: 'wall', width: 600, height: 800 }), 'Dessous: 564 x 310 x 18', 'Dessus: 564 x 310 x 18', '564 x 272 x 18'));
    const b6 = cab.buildParts({ type: 'base', width: 600 }).parts;
    const hz = b6.find((x) => x.role === 'door').holes.map((h) => `${h.d}@${h.u},${h.v}`).sort().join(' ');
    check('Salice hinge drilling on the door', hz === '10@132.5,32 10@623.5,32 10@668.5,32 10@87.5,32 35@110,22.5 35@646,22.5', hz);
    const marks = (n) => b6.find((x) => x.name === n).holes.filter((h) => h.d === 3).map((h) => h.v);
    check('hinge plate marks at 478 / 510 (2020 CAM measures from the back), left side only', [...new Set(marks('Côté gauche'))].sort().join() === '478,510' && marks('Côté droit').length === 0, `${marks('Côté gauche')} | ${marks('Côté droit')}`);
    const m3 = cab.buildParts({ type: 'base', width: 1200, front_count: 3 }).parts;
    check('3 doors: plate marks only for the two outer doors', m3.filter((x) => x.role === 'side').every((x) => x.holes.filter((h) => h.d === 3).length === 4));
    r = await tool('cad_generate_dxf', { cabinet: { name: 'Bas 300', type: 'base', width: 300, depth: 530, front_count: 1 } });
    const dtxt = fs.readFileSync(path.join(out, 'Bas_300.dxf'), 'latin1');
    check('DXF has drilling on Atet layers and passes the check', !r.err && r.text.includes('tous les calques sont conformes') && /CIRCLE\r\n  8\r\nPERCAGE_VERTICAL\r\n/.test(dtxt) && dtxt.includes('PERCAGE_VERTICAL_DEBOUCHANT') && dtxt.includes('PERCAGE_HORIZONTAL'), r.text);

    // ---- project tools (Claude Desktop works on Atet Studio's projects)
    r = await tool('project_create', { name: 'Cuisine Benali', client: 'M. Benali', notes: 'mur 3,20 m' });
    const projDir = path.join(tmp, 'ws', 'Projets', 'cuisine-benali');
    check('project_create makes the folder', !r.err && fs.existsSync(path.join(projDir, 'projet.json')) && fs.existsSync(path.join(projDir, 'DXF')), r.text);
    r = await tool('project_save_cabinets', { project: 'cuisine-benali', cabinets: [
      { spec: { name: 'Évier 800', type: 'base', width: 800, front_count: 2 }, position: { x: 0, y: 0, z: 0 } },
      { spec: { name: 'Haut 800', type: 'wall', width: 800, front_count: 2 }, position: { x: 0, y: 0, z: 1400 } }] });
    check('project_save_cabinets', !r.err && r.text.includes('2 meuble(s)'), r.text);
    r = await tool('project_save_cabinets', { project: 'cuisine-benali', cabinets: [{ spec: { name: 'X', type: 'base', width: 5000 } }] });
    check('bad cabinet size refused', r.err && r.text.includes('largeur'), r.text);

    // ---- I / L / U builder: modules per wall, positions computed, corner owned by the first run
    await tool('project_create', { name: 'Cuisine L', client: 'Test L' });
    const runsL = [
      { wall: 'Face 1', base: [{ type: 'base', width: 600 }, { type: 'base', width: 800 }, { type: 'base', width: 600 }], wall_units: [{ type: 'wall', width: 600 }] },
      { wall: 'Face 2', base: [{ type: 'base', width: 600 }, { type: 'appliance', width: 600, height: 1850, label: 'Frigo' }], wall_units: [{ type: 'wall', width: 600 }, { type: 'wall', width: 600 }] }];
    r = await tool('kitchen_layout', { project: 'cuisine-l', runs: runsL, room: { shape: 'L', a: 3000, b: 2400 }, dry_run: true });
    const plan = r.err ? {} : JSON.parse(r.text);
    const f2 = (plan.items || []).filter((i) => i.wall === 1).map((i) => `${i.kind}@${i.from}`).join(',');
    check('L dry run: Face 1 packs into the corner, Face 2 starts one depth away, wall units skip the fridge',
      !plan.error && f2 === 'base@552,wall@352,wall@1752,appliance@1152', `${r.text.slice(0, 300)} | ${f2}`);
    r = await tool('kitchen_layout', { project: 'cuisine-l', runs: runsL, room: { shape: 'L', a: 3000, b: 2400 } });
    const lDir = path.join(tmp, 'ws', 'Projets', 'cuisine-l');
    check('L saved: relevé, runs and 7 cabinets', !r.err && fs.existsSync(path.join(lDir, 'releve.json'))
      && JSON.parse(fs.readFileSync(path.join(lDir, 'implantation.json'), 'utf8')).runs.length === 2
      && JSON.parse(fs.readFileSync(path.join(lDir, 'projet.json'), 'utf8')).cabinets.length === 7, r.text);
    // ---- link with 2020 CAM: the GO PROD goes into Base CAD's Exports folder
    fs.mkdirSync(path.join(tmp, 'exports'), { recursive: true });
    r = await tool('production_dossier', { project: 'cuisine-l' });
    check('GO PROD for the L kitchen', !r.err && r.text.includes('Debits_2020CAM_'), r.text);
    r = await tool('cam_send', { project: 'cuisine-l' });
    const xcsv = path.join(tmp, 'exports', 'CSV');
    const sent = fs.existsSync(xcsv) ? fs.readdirSync(xcsv) : [];
    const lines = sent.length ? fs.readFileSync(path.join(xcsv, sent[0]), 'latin1').split(/\r?\n/).filter(Boolean) : [];
    const dxfs = lines.map((l) => /;"([^"]+)"$/.exec(l)?.[1]).filter(Boolean);
    check('cam_send copies CSV + DXF and points each line at the copy', !r.err && sent.length === 1 && dxfs.length === lines.length && dxfs.every((f) => f.startsWith(path.join(tmp, 'exports', 'DXF')) && fs.existsSync(f)), `${r.text} | ${lines[0]}`);
    r = await tool('cam_send', { project: 'cuisine-l' });
    check('cam_send refuses to overwrite', r.err && r.text.includes('EXISTE'), r.text);
    r = await tool('cam_send', { project: 'cuisine-l', overwrite: true });
    check('cam_send overwrites when allowed', !r.err && r.text.includes('Envoyé à 2020 CAM'), r.text);
    const before = model.length;
    r = await tool('sketchup_create_cabinet', { project: 'cuisine-benali', cabinet: { name: 'Évier 800', type: 'base', width: 800, front_count: 2 } });
    const P = JSON.parse(fs.readFileSync(path.join(projDir, 'projet.json'), 'utf8'));
    check('drawing with a project marks it drawn', !r.err && P.cabinets[0].drawn === true && P.cabinets[1].drawn === false && model.length === before + 1, r.text);
    r = await tool('cad_generate_dxf', { project: 'cuisine-benali', cabinet: { name: 'Évier 800', type: 'base', width: 800, front_count: 2 } });
    check('DXF goes into the project DXF folder', !r.err && fs.existsSync(path.join(projDir, 'DXF', 'Evier_800.dxf')), r.text);
    r = await tool('project_list');
    check('project_list', !r.err && r.text.includes('"slug": "cuisine-benali"') && r.text.includes('"cabinets": 2'), r.text);
    r = await tool('project_get', { project: 'nope' });
    check('unknown project refused', r.err && r.text.includes('introuvable'), r.text);

    const pgm = path.join(camDir, 'BAS800.pgm');
    fs.writeFileSync(pgm, 'G0 X0 Y0\n');
    r = await tool('machine_send_program', { path: pgm });
    check('send .pgm', !r.err && fs.existsSync(path.join(machineDir, 'BAS800.pgm')), r.text);
    r = await tool('machine_send_program', { path: pgm });
    check('refuse overwrite without permission', r.err && r.text.includes('déjà dans le dossier de la machine'), r.text);
    r = await tool('machine_send_program', { path: pgm, overwrite: true });
    check('overwrite when allowed', !r.err && r.text.includes('remplacé'), r.text);
    const txt = path.join(camDir, 'notes.txt'); fs.writeFileSync(txt, 'x');
    r = await tool('machine_send_program', { path: txt });
    check('refuse non-.pgm file', r.err && r.text.includes('Seuls les fichiers .pgm'), r.text);
    check('send log written', fs.readFileSync(path.join(out, 'envois-machine.log'), 'utf8').split('\n').filter(Boolean).length === 2);

    r = await tool('machine_list_programs');
    check('list machine programs', !r.err && r.text.includes('BAS800.pgm'), r.text);

    fake.close();
    r = await tool('sketchup_list_cabinets');
    check('clear message when SketchUp closed', r.err && r.text.includes("SketchUp n'est pas ouvert"), r.text);

    const unknown = await rpc('foo/bar', {});
    check('unknown method -> error', unknown.error && unknown.error.code === -32601);
  } catch (e) {
    console.error('TEST CRASH', e, '\nserver stderr:\n', stderr);
    process.exitCode = 1;
  } finally {
    srv.stdin.end();
    fake.close();
    console.log(`\n${passed} checks passed${process.exitCode ? ', SOME FAILED' : ''}. Output kept in ${tmp}`);
  }
});
