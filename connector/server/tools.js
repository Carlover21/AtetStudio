'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');
const cabinet = require('./cabinet');
const dxf = require('./dxf');
const sketchup = require('./sketchup');
const machine = require('./machine');
const projects = require('./projects');
const room = require('./room');
const plans = require('./plans');
const kitchen = require('./kitchen');
const dossier = require('./dossier');
const production = require('./production');
const library2020 = require('./library2020');
const cam2020 = require('./cam2020');
const detect = require('./detect');

const PROJECT = { type: 'string', description: 'Atet Studio project slug (from project_list / project_create). Files go to that project and its cabinet list is kept in step.' };

const RUN_ITEM = { type: 'object', properties: {
  type: { type: 'string', enum: ['base', 'tall', 'wall', 'appliance', 'gap'] }, width: { type: 'number' }, name: { type: 'string' }, label: { type: 'string' },
  fronts: { type: 'string', enum: ['doors', 'drawers', 'none'] }, front_count: { type: 'number' }, shelves: { type: 'number' },
  height: { type: 'number' }, depth: { type: 'number' }, z: { type: 'number' } }, required: ['type', 'width'] };
const CABINET_SCHEMA = {
  type: 'object',
  description: 'Cabinet specification. All sizes in millimetres. Omitted values use the defaults for the type.',
  properties: {
    name: { type: 'string', description: 'Cabinet name, e.g. "Bas évier 800".' },
    type: { type: 'string', enum: ['base', 'wall', 'tall'], description: 'base = bas (760 high, 530 deep, 100 plinth, front rail 170, no top), wall = haut (720 x 330, no plinth), tall = colonne (2000 x 530). Atet construction: 18 mm carcass, 18 mm back fitted inside, 22 mm fronts, Salice hinges.' },
    width: { type: 'number', description: 'Overall width, 150-1500.' },
    height: { type: 'number', description: 'Carcass height WITHOUT plinth, 150-2700.' },
    depth: { type: 'number', description: 'Carcass depth without doors, 100-900.' },
    thickness: { type: 'number', description: 'Panel thickness (default 18).' },
    back_thickness: { type: 'number', description: 'Back panel thickness (default 18, fitted between the sides).' },
    plinth: { type: 'number', description: 'Plinth / leg height, 0 for none.' },
    shelves: { type: 'integer', description: 'Number of shelves (ignored for drawers).' },
    fronts: { type: 'string', enum: ['doors', 'drawers', 'none'] },
    front_count: { type: 'integer', description: 'Number of doors (side by side) or drawers (stacked), 0-6.' },
    gap: { type: 'number', description: 'Gap around fronts (default 2).' },
  },
};

const text = (s) => ({ content: [{ type: 'text', text: typeof s === 'string' ? s : JSON.stringify(s, null, 2) }] });

function safeFileName(name) {
  return String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'meuble';
}

function outputPath(cfg, fileName) {
  fs.mkdirSync(cfg.outputFolder, { recursive: true });
  return path.join(cfg.outputFolder, safeFileName(fileName));
}

// the layers the app itself writes are always allowed, even with an older settings file
function allowedLayers(cfg) {
  return [...new Set([...(cfg.allowedCadLayers || []), ...Object.values(cfg.cadLayers || {})])];
}

async function specFromSketchup(cfg, name) {
  const list = await sketchup.call(cfg.sketchupPort, 'list_cabinets');
  const hit = list.find((c) => c.name === name);
  if (!hit) throw new Error(`Aucun meuble Atet nommé « ${name} » dans le modèle SketchUp ouvert. Existants : ${list.map((c) => c.name).join(', ') || 'aucun'}.`);
  return hit.spec;
}

const TOOLS = [
  {
    name: 'atet_status',
    description: 'Check the whole chain: settings, SketchUp connection, output folder and machine folder. Call this first when something does not work.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const cfg = config.load();
      const out = { settings_file: cfg._files.user, output_folder: cfg.outputFolder, machine_folder: cfg.machineFolder || '(non réglé)', cad_layers: cfg.cadLayers, allowed_cad_layers: cfg.allowedCadLayers };
      try { out.sketchup = await sketchup.call(cfg.sketchupPort, 'ping', {}, 5000); } catch (e) { out.sketchup = `NON CONNECTÉ : ${e.message}`; }
      try { machine.requireFolder(cfg.machineFolder, 'dossier de la machine'); out.machine_folder_ok = true; } catch (e) { out.machine_folder_ok = e.message; }
      return text(out);
    },
  },
  {
    name: 'cabinet_preview',
    description: 'Compute the panels and cut list of a cabinet WITHOUT drawing it. Use it to check sizes with the user before drawing.',
    inputSchema: { type: 'object', properties: { cabinet: CABINET_SCHEMA }, required: ['cabinet'] },
    async run({ cabinet: spec }) {
      const { spec: s, parts } = cabinet.buildParts(spec);
      return text(`${s.name} (${s.type}) ${s.width} x ${s.height} x ${s.depth} mm, plinthe ${s.plinth}\n${parts.length} panneaux :\n${cabinet.cutListText(parts)}`);
    },
  },
  {
    name: 'sketchup_create_cabinet',
    description: 'Draw a cabinet in the open SketchUp model as one group of panels, each on its own tag. One undo step (Ctrl+Z). Position is the front-left-bottom corner in mm. A cabinet with the same name is replaced, not duplicated. With `project`, the cabinet is marked as drawn in that project (save it there first with project_save_cabinets).',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        cabinet: CABINET_SCHEMA,
        position: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }, description: 'mm, default 0,0,0. Place cabinets side by side by adding widths to x.' },
      },
      required: ['cabinet'],
    },
    async run({ project, cabinet: spec, position }) {
      const cfg = config.load();
      if (project) projects.dir(project);                       // fail before drawing if the project is wrong
      const { spec: s, parts } = cabinet.buildParts(spec);
      for (const p of parts) p.tag = (cfg.sketchupTags || {})[p.role] || '';
      try { await sketchup.call(cfg.sketchupPort, 'delete_cabinet', { name: s.name }); } catch (e) { /* not drawn yet */ }
      const res = await sketchup.call(cfg.sketchupPort, 'create_cabinet', { name: s.name, position: position || { x: 0, y: 0, z: 0 }, spec: s, parts });
      const marked = project ? projects.markDrawn(project, s.name) : null;
      return text(`Dessiné dans SketchUp : « ${res.name} » (${res.parts} panneaux).`
        + (marked === false ? `\nAttention : « ${s.name} » n'est pas dans la liste du projet ; enregistrez-le avec project_save_cabinets.` : '')
        + `\nListe de débit :\n${cabinet.cutListText(parts)}`);
    },
  },
  {
    name: 'sketchup_list_cabinets',
    description: 'List the cabinets created with Atet Connect in the open SketchUp model, with their specifications and positions.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const cfg = config.load();
      return text(await sketchup.call(cfg.sketchupPort, 'list_cabinets'));
    },
  },
  {
    name: 'sketchup_delete_cabinet',
    description: 'Delete an Atet cabinet from the SketchUp model by name (undoable with Ctrl+Z). Confirm with the user first.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    async run({ name }) {
      const cfg = config.load();
      const r = await sketchup.call(cfg.sketchupPort, 'delete_cabinet', { name });
      return text(`${r.deleted} meuble(s) « ${name} » supprimé(s).`);
    },
  },
  {
    name: 'sketchup_create_room',
    description: 'Draw the EXISTING room from the relevé (step 1 of Atet\'s workflow) in SketchUp: walls with windows/doors/passages, and the gas, water, drain, socket, hood-exhaust and radiator points, on "Relevé - …" tags. Read the paper "Fiche relevé" and its Face 1/2/3 sketches from photos; show the user your reading and mark every value you are unsure of with uncertain: true. Walls go clockwise seen from above (first wall heading +x, then turning right); on each wall, positions are measured from the LEFT end as seen from inside the room, like the Faces of the relevé. With `project`, the relevé is saved as releve.json in that project. Same name = replaced.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        releve: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'e.g. "Relevé Daoudi"' },
            client: { type: 'string' },
            height: { type: 'number', description: 'Hauteur sous plafond, mm.' },
            wall_thickness: { type: 'number', description: 'Drawn wall thickness (default 150).' },
            notes: { type: 'string' },
            walls: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'e.g. "Face 1"' },
                  length: { type: 'number' },
                  height: { type: 'number', description: 'If different from the room height.' },
                  turn: { type: 'string', enum: ['right', 'left'], description: 'Turn into the next wall (right = convex corner of a normal room).' },
                  uncertain: { type: 'boolean' },
                  openings: { type: 'array', items: { type: 'object', properties: {
                    kind: { type: 'string', enum: ['fenetre', 'porte', 'passage'] }, from: { type: 'number' }, width: { type: 'number' },
                    sill: { type: 'number', description: 'Allège (0 for a door).' }, top: { type: 'number', description: 'Top of the opening from the floor.' },
                    label: { type: 'string' }, uncertain: { type: 'boolean' } } } },
                  points: { type: 'array', items: { type: 'object', properties: {
                    kind: { type: 'string', enum: ['gaz', 'eau', 'evacuation', 'prise', 'hotte', 'radiateur', 'compteur', 'poteau', 'autre'] },
                    from: { type: 'number' }, z: { type: 'number', description: 'Height from the floor.' }, width: { type: 'number' }, height: { type: 'number' },
                    label: { type: 'string' }, uncertain: { type: 'boolean' } } } },
                },
                required: ['length'],
              },
            },
          },
          required: ['walls'],
        },
      },
      required: ['releve'],
    },
    async run({ project, releve }) {
      const cfg = config.load();
      const dir = project ? projects.dir(project) : null;
      const { room: r, parts } = room.buildParts(releve);
      // the relevé is kept even when SketchUp is closed: the 2D plans and the kitchen planner only need it
      if (dir) fs.writeFileSync(path.join(dir, 'releve.json'), JSON.stringify(r, null, 2), 'utf8');
      let res;
      try { res = await sketchup.call(cfg.sketchupPort, 'create_room', { name: r.name, room: r, parts }, 60000); } catch (e) {
        if (!dir) throw e;
        return text(`Relevé enregistré dans le projet, mais pas dessiné dans SketchUp (${e.message}). Relancez cet outil quand SketchUp est ouvert.\n${room.summary(r)}`);
      }
      return text(`Pièce dessinée dans SketchUp : « ${res.name} » (${res.parts} éléments).${dir ? ' Relevé enregistré dans le projet.' : ''}\n${room.summary(r)}`);
    },
  },
  {
    name: 'cad_existing_plans',
    description: 'Step 2 of Atet\'s workflow: from the project\'s saved relevé (drawn first with sketchup_create_room), write the existing-room technical sheet for AutoCAD: floor plan plus one dimensioned elevation per wall seen from inside, with openings and gas/water/electric points. One DXF in the project\'s "Plans" folder. Values the relevé marked uncertain go on the A_VERIFIER layer.',
    inputSchema: { type: 'object', properties: { project: PROJECT }, required: ['project'] },
    async run({ project }) {
      const src = path.join(projects.dir(project), 'releve.json');
      if (!fs.existsSync(src)) throw new Error('Ce projet n\'a pas encore de relevé : dessinez-le d\'abord avec sketchup_create_room.');
      const rel = JSON.parse(fs.readFileSync(src, 'utf8'));
      const file = path.join(projects.plansDir(project), `Existant_${safeFileName(rel.client || rel.name)}.dxf`);
      fs.writeFileSync(file, plans.releveToDxf(rel), 'latin1');
      return text(`Plan de l'existant écrit : ${file}\nCalques : ${Object.keys(plans.LAYERS).join(', ')}. À ouvrir dans AutoCAD.`);
    },
  },
  {
    name: 'kitchen_layout',
    description: 'Step 3 of Atet\'s workflow: place the kitchen against the walls of the project\'s relevé. Each cabinet gives its wall (name like "Face 1" or index), `from` = distance from the LEFT end of that wall seen from inside, optional z (default 0, wall cabinets 1500) and its spec; free-standing appliances (frigo, LL, LV pose libre) give wall, from, width, height, depth, label. Checks overlaps, saves the layout and the cabinet list (with SketchUp positions turned to face each wall) into the project, writes the kitchen technical sheet (plan + elevations, AutoCAD DXF) into "Plans", and with draw: true draws everything in SketchUp. Put sinks under windows / near the water points and the hob at the gas point of the relevé.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        draw: { type: 'boolean', description: 'Also draw the cabinets and appliances in SketchUp now.' },
        layout: {
          type: 'object',
          properties: {
            cabinets: { type: 'array', items: { type: 'object', properties: { wall: {}, from: { type: 'number' }, z: { type: 'number' }, spec: CABINET_SCHEMA }, required: ['wall', 'from', 'spec'] } },
            appliances: { type: 'array', items: { type: 'object', properties: { wall: {}, from: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' }, depth: { type: 'number' }, z: { type: 'number' }, label: { type: 'string' } }, required: ['wall', 'from', 'width', 'label'] } },
          },
        },
        runs: {
          type: 'array',
          description: 'Easier than layout for I / L / U kitchens: one run per wall, modules listed left to right (seen from inside); positions are computed. The run listed first owns a shared corner (its modules go into the corner, the other run starts one depth away). Wall units skip over tall units.',
          items: { type: 'object', properties: {
            wall: {}, start: { type: 'number', description: 'Extra space before the first module (mm).' }, align: { type: 'string', enum: ['start', 'end'] },
            base: { type: 'array', items: RUN_ITEM }, wall_units: { type: 'array', items: RUN_ITEM },
          }, required: ['wall'] },
        },
        room: { type: 'object', description: 'Only when the project has no relevé: a rectangular room. L = Face 1 + Face 2; U = Face 4, Face 1, Face 2.',
          properties: { shape: { type: 'string', enum: ['I', 'L', 'U'] }, a: { type: 'number', description: 'Face 1 length' }, b: { type: 'number', description: 'Face 2 length' }, height: { type: 'number' } } },
        dry_run: { type: 'boolean', description: 'Only compute: answer JSON (plan geometry, free space per wall, warnings), save nothing.' },
      },
      required: ['project'],
    },
    async run({ project, layout, runs, room: shape, dry_run, draw }) {
      const cfg = config.load();
      const dir = projects.dir(project);
      const src = path.join(dir, 'releve.json');
      let rel;
      if (fs.existsSync(src)) rel = JSON.parse(fs.readFileSync(src, 'utf8'));
      else if (shape) rel = kitchen.roomFromShape({ ...shape, client: (projects.load(project) || {}).client || '' });
      else throw new Error('Ce projet n\'a pas encore de relevé : dessinez-le d\'abord avec sketchup_create_room (ou donnez room : forme et longueurs).');
      let ex = null;
      if (runs) { ex = kitchen.expandRuns(rel, runs); layout = ex.layout; }
      if (!layout) throw new Error('Donnez layout ou runs.');
      if (dry_run) {
        let geo = null, error = null;
        try { geo = kitchen.planGeometry(kitchen.resolve(rel, layout)); } catch (e) { error = e.message; }
        if (!geo) { const r = room.normalize(rel); geo = kitchen.planGeometry({ r, fr: room.frames(r), cabs: [], apps: [] }); }
        return text(JSON.stringify({ ...geo, report: ex ? ex.report : [], warnings: ex ? ex.warnings : [], error, layout }));
      }
      const res = kitchen.resolve(rel, layout);
      if (!fs.existsSync(src)) fs.writeFileSync(src, JSON.stringify(room.normalize(rel), null, 2), 'utf8');
      fs.writeFileSync(path.join(dir, 'implantation.json'), JSON.stringify(runs ? { ...layout, runs, room: shape || undefined } : layout, null, 2), 'utf8');
      projects.saveCabinets(project, res.cabs.map((c) => ({ spec: c.spec, position: c.position })));
      const file = path.join(projects.plansDir(project), `Cuisine_${safeFileName(res.r.client || res.r.name)}.dxf`);
      fs.writeFileSync(file, kitchen.kitchenToDxf(rel, layout), 'latin1');
      const lines = [`Implantation enregistrée : ${res.cabs.length} meubles, ${res.apps.length} appareils. Plan technique : ${file}`];
      if (ex) for (const w of ex.warnings) lines.push(`Attention : ${w}`);
      if (ex) for (const p of ex.report) if (p.used) lines.push(`${p.name} ${p.line === 'base' ? 'bas' : 'hauts'} : ${p.used} mm posés, ${p.free} mm libres.`);
      if (draw) {
        for (const c of res.cabs) {
          const { spec: s, parts } = cabinet.buildParts(c.spec);
          for (const p of parts) p.tag = (cfg.sketchupTags || {})[p.role] || '';
          try { await sketchup.call(cfg.sketchupPort, 'delete_cabinet', { name: s.name }); } catch (e) { /* not drawn yet */ }
          await sketchup.call(cfg.sketchupPort, 'create_cabinet', { name: s.name, position: c.position, spec: s, parts });
          projects.markDrawn(project, s.name);
        }
        const ap = [...kitchen.applianceParts(res), ...kitchen.worktopParts(res)];
        if (ap.length) await sketchup.call(cfg.sketchupPort, 'create_room', { name: `Électroménager ${res.r.client || res.r.name}`, room: { appliances: true }, parts: ap });
        lines.push('Dessiné dans SketchUp.');
      }
      for (const c of res.cabs) lines.push(`${res.r.walls[c.wall].name} à ${c.from} : ${c.spec.name} (${c.spec.type} ${c.spec.width})`);
      for (const a of res.apps) lines.push(`${res.r.walls[a.wall].name} à ${a.from} : ${a.label} ${a.width}`);
      return text(lines.join('\n'));
    },
  },
  {
    name: 'render_views',
    description: 'Step 4 of Atet\'s workflow (3D render with SketchUp + AI): after kitchen_layout with draw, dress the cabinets in the chosen finishes, add one SketchUp scene per furnished wall plus a perspective, save each view as PNG in the project\'s "Rendus" folder, and write the matching AI-render prompts (to paste with each image into Claude or ChatGPT). The PNGs are the client-facing base; the AI must keep the exact layout.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        finishes: {
          type: 'object',
          description: 'Each finish: { label: "MEVA cachemire 18 mm, poignée J", rgb: [r,g,b] }.',
          properties: { fronts: { type: 'object' }, body: { type: 'object' }, worktop: { type: 'object' }, walls: { type: 'string' }, floor: { type: 'string' } },
        },
      },
      required: ['project'],
    },
    async run({ project, finishes = {} }) {
      const cfg = config.load();
      const dir = projects.dir(project);
      const rel = JSON.parse(fs.readFileSync(path.join(dir, 'releve.json'), 'utf8'));
      const layoutFile = path.join(dir, 'implantation.json');
      if (!fs.existsSync(layoutFile)) throw new Error('Pas encore d\'implantation : faites d\'abord kitchen_layout (étape 3).');
      const res = kitchen.resolve(rel, JSON.parse(fs.readFileSync(layoutFile, 'utf8')));
      const F = {
        fronts: { label: 'MEVA cachemire 18 mm, poignée J', rgb: [205, 195, 180], ...(finishes.fronts || {}) },
        body: { label: 'KRONOSPAN gris anthracite 18 mm', rgb: [70, 70, 72], ...(finishes.body || {}) },
        worktop: { label: 'plan de travail pierre claire 38 mm', ...(finishes.worktop || {}) },
        walls: finishes.walls || 'murs blanc cassé',
        floor: finishes.floor || 'carrelage gris clair grand format',
      };
      const folder = path.join(dir, 'Rendus');
      const views = kitchen.renderViews(res).map((v) => ({ ...v, file: `Vue_${safeFileName(v.name)}` }));
      const out = await sketchup.call(cfg.sketchupPort, 'render_views', { folder, views, finishes: { fronts: F.fronts.rgb, body: F.body.rgb }, width: 1920, height: 1080 }, 120000);
      const prompt = (v) => [
        `Vue « ${v.name} » — image : ${v.file}.png`,
        'Transforme cette capture SketchUp en photo réaliste de la même cuisine.',
        'Garde EXACTEMENT la même implantation, les mêmes dimensions, le même point de vue, le même nombre de portes et de tiroirs, les mêmes fenêtres. N\'ajoute ni ne retire aucun meuble.',
        `Façades : ${F.fronts.label}. Caissons et intérieurs : ${F.body.label}. Plan de travail : ${F.worktop.label}.`,
        `${F.walls}, ${F.floor}. Électroménager inox à la place des blocs gris (frigo, lave-linge, lave-vaisselle), plaque de cuisson sur le meuble sous la hotte, évier inox sous la fenêtre.`,
        'Lumière naturelle douce par les fenêtres, réglette LED sous les meubles hauts. Photo d\'architecture d\'intérieur, objectif 24-35 mm, sans personnes, sans texte, sans logo.',
      ].join('\n');
      const prompts = views.map(prompt).join('\n\n---\n\n');
      const pf = path.join(folder, 'Prompts_rendu_IA.txt');
      fs.writeFileSync(pf, `Rendus IA — ${res.r.client || res.r.name}\nEnvoyez chaque image avec son texte dans Claude ou ChatGPT (génération d'image).\n\n${prompts}\n`, 'utf8');
      return text(`Vues enregistrées (scènes SketchUp « Atet - … ») :\n${out.files.join('\n')}\nTextes pour le rendu IA : ${pf}`);
    },
  },
  {
    name: 'validation_dossier',
    description: 'Step 5 of Atet\'s workflow: the client validation dossier, laid out like Atet\'s GO PROD deck. From the project\'s relevé, implantation and renders it writes an A4-landscape PDF (plus its HTML) into the project\'s "Validation" folder: client recap (contact, dates, disposition, colours, equipment, hardware), 3D views (AI renders put in Rendus\\IA win over the SketchUp views), kitchen plan, one elevation per furnished wall, composition list, and a signature page for the client and Atet Design. Fields not given print as "à compléter". The recap is saved in validation.json and reused on the next call; bump version (V2, V3…) after changes.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        version: { type: 'string', description: 'e.g. "V1".' },
        recap: {
          type: 'object',
          properties: {
            nom: { type: 'string' }, adresse: { type: 'string' }, telephone: { type: 'string' },
            date_commande: { type: 'string' }, date_validation: { type: 'string' }, date_pose: { type: 'string' },
            disposition: { type: 'string' },
            couleurs: { type: 'object', properties: { bas: { type: 'string' }, haut: { type: 'string' }, colonne: { type: 'string' }, interieur: { type: 'string' }, plan_travail: { type: 'string' } } },
            equipement: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, ref: { type: 'string' } }, required: ['name'] } },
            accessoires: { type: 'string' }, quincaillerie: { type: 'string' }, remarques: { type: 'string' },
          },
        },
      },
      required: ['project'],
    },
    async run({ project, recap, version }) {
      const dir = projects.dir(project);
      const need = (f, step) => { const p = path.join(dir, f); if (!fs.existsSync(p)) throw new Error(`Il manque ${f} : faites d'abord ${step}.`); return JSON.parse(fs.readFileSync(p, 'utf8')); };
      const rel = need('releve.json', 'sketchup_create_room (étape 1)');
      const layout = need('implantation.json', 'kitchen_layout (étape 3)');
      const vfile = path.join(dir, 'validation.json');
      const saved = fs.existsSync(vfile) ? JSON.parse(fs.readFileSync(vfile, 'utf8')) : {};
      const R = { ...(saved.recap || {}), ...(recap || {}) };
      const V = version || saved.version || 'V1';
      fs.writeFileSync(vfile, JSON.stringify({ version: V, recap: R, updated: new Date().toISOString() }, null, 2), 'utf8');
      const html = dossier.buildHtml({ project: projects.load(project), rel, layout, recap: R, version: V, dir });
      const out = path.join(dir, 'Validation');
      fs.mkdirSync(out, { recursive: true });
      const base = `Dossier_validation_${safeFileName(R.nom || rel.client || rel.name)}_${safeFileName(V)}`;
      const hf = path.join(out, `${base}.html`);
      const pf = path.join(out, `${base}.pdf`);
      fs.writeFileSync(hf, html, 'utf8');
      if (!dossier.printPdf(hf, pf)) return text(`Dossier écrit en HTML : ${hf}\nEdge introuvable : ouvrez-le et imprimez-le en PDF (A4 paysage).`);
      const todo = (html.match(/class="todo"/g) || []).length;
      return text(`Dossier de validation ${V} : ${pf}\n(HTML : ${hf})${todo ? `\n${todo} champ(s) « à compléter » : complétez-les avec recap puis relancez.` : ''}`);
    },
  },
  {
    name: 'production_dossier',
    description: 'Step 6 of Atet\'s workflow (dossier d\'exécution CAD→CAM, GO PROD) after the client signed the validation dossier: from the project\'s implantation and the recap saved by validation_dossier, writes into the project\'s "Production" folder the GO PROD PDF (recap, consumption: panels / edging / hardware / bars / worktops / appliances, cut list with part numbers and edge banding, one assembly drawing per cabinet, list of machine files), the cut list as CSV for Excel, and one DXF per cabinet (contours + drilling on the workshop layers) in "DXF\\Production" for 2020 CAM. The .pgm programs stay with 2020 CAM.',
    inputSchema: { type: 'object', properties: { project: PROJECT }, required: ['project'] },
    async run({ project }) {
      const cfg = config.load();
      const dir = projects.dir(project);
      const need = (f, step) => { const p = path.join(dir, f); if (!fs.existsSync(p)) throw new Error(`Il manque ${f} : faites d'abord ${step}.`); return JSON.parse(fs.readFileSync(p, 'utf8')); };
      const rel = need('releve.json', 'sketchup_create_room (étape 1)');
      const layout = need('implantation.json', 'kitchen_layout (étape 3)');
      const vfile = path.join(dir, 'validation.json');
      const v = fs.existsSync(vfile) ? JSON.parse(fs.readFileSync(vfile, 'utf8')) : {};
      const P0 = production.build(rel, layout, {});
      const recap = dossier.defaults(P0.res, v.recap || {});
      const P = production.build(rel, layout, recap);
      const client = safeFileName(recap.nom || rel.client || rel.name);
      const version = v.version || 'V1';
      const dxfOut = path.join(projects.dxfDir(project), 'Production');
      fs.mkdirSync(dxfOut, { recursive: true });
      // like 2020 CAD's export: DXF\Production\<cabinet>\<PART NAME>_<checksum>.dxf, one 3D file per panel
      fs.rmSync(dxfOut, { recursive: true, force: true });
      const byRef = {};
      const files = P.cabs.map((c) => {
        const cdir = path.join(dxfOut, `${c.ref} ${safeFileName(c.spec.name)}`);
        fs.mkdirSync(cdir, { recursive: true });
        for (const r of c.rows) {
          const t = dxf.panelTo2020Dxf({ name: r.part, length: r.length, width: r.width, thickness: r.thickness, holes: r.holes }, cfg.cadLayers);
          const f = path.join(cdir, dxf.fileName2020(r.part, t + r.ref));
          fs.writeFileSync(f, t, 'latin1');
          byRef[r.ref] = f;
        }
        return { cabinet: `${c.ref} - ${c.spec.name}`, file: `${path.basename(cdir)}\\ (${c.rows.length} pièces)`, path: cdir };
      });
      const allowed = [...allowedLayers(cfg), 'PIECE'];
      const bad = Object.values(byRef).map((f) => ({ file: path.basename(f), ...dxf.checkLayers(fs.readFileSync(f, 'latin1'), allowed) })).filter((c) => !c.ok);
      const out = path.join(dir, 'Production');
      fs.mkdirSync(out, { recursive: true });
      const csvFile = path.join(out, `Fiche_debit_${client}_${safeFileName(version)}.csv`);
      fs.writeFileSync(csvFile, production.csv(P), 'utf8');
      const camCsv = path.join(out, `Debits_2020CAM_${client}_${safeFileName(version)}.csv`);
      fs.writeFileSync(camCsv, production.csv2020(P, byRef, recap.cam), 'latin1');
      const hf = path.join(out, `GO_PROD_${client}_${safeFileName(version)}.html`);
      const pf = hf.replace(/\.html$/, '.pdf');
      fs.writeFileSync(hf, production.html(P, { project: projects.load(project), recap, version, files }), 'utf8');
      const pdf = dossier.printPdf(hf, pf);
      const lines = [
        `GO PROD ${version} : ${pdf || `${hf} (Edge introuvable : imprimez-le en PDF)`}`,
        `Fiche de débit (Excel) : ${csvFile}`,
        `Liste de débit pour 2020 CAM (import, une ligne par pièce avec son DXF) : ${camCsv}`,
        `${Object.keys(byRef).length} DXF pièces (format 2020 CAD, un dossier par meuble) dans ${dxfOut} - calques : ${bad.length ? `PROBLÈMES ${JSON.stringify(bad)}` : 'conformes'}`,
        `${P.all.length} pièces. Panneaux : ${P.panels.map((m) => `${m.material} ${m.thickness} mm = ${m.sheets}`).join(' ; ')}.`,
        `Quincaillerie : ${P.hw.map(([a, q]) => `${a} ${q}`).join(', ')}.`,
      ];
      if (!recap.date_validation) lines.push('Attention : aucune date de validation client enregistrée (validation_dossier, recap.date_validation).');
      return text(lines.join('\n'));
    },
  },
  {
    name: 'library_2020_import',
    description: 'Read Atet\'s own 2020 data (not 2020\'s program code) into Atet Studio\'s library: the fittings of 2020 CAM (dowels, screws, minifix/confirmat, hinges, hinge plates, drawer slides with their hole positions per length, locks, feet, handles, each with drill Ø and depth), the fixing rules (how many fixings for a joint length), the workshop materials, edgings and sheet formats, the tools, the machines (SCM TECH Z2, Busellato…) and the supplier catalogues of Base CAD (EGGER, POLYREY, HUBLER). Run again after the workshop changes its 2020 data.',
    inputSchema: { type: 'object', properties: { cam_folder: { type: 'string', description: 'Default: Desktop\\2020 CAM V7' }, cad_folder: { type: 'string', description: 'Default: Desktop\\Base CAD V7' } } },
    async run({ cam_folder, cad_folder }) {
      const lib = library2020.importFrom({ cam: cam_folder || undefined, cad: cad_folder || undefined });
      return text(library2020.summary(lib));
    },
  },
  {
    name: 'detect_software',
    description: "Auto-detect the software of Atet's workflow on this PC: SketchUp and AutoCAD (installed versions), 2020 CAM (the folder with 2020Cam.exe), Base CAD (the folder with Exports) and the folder where 2020 CAM writes the .pgm machine programs. Read-only. Returns JSON {sketchup, autocad, cam2020, basecad, programs, text}; use it when a folder is not set or a 2020 tool says a folder is missing.",
    inputSchema: { type: 'object', properties: {} },
    async run() { const cfg = config.load(); const r = detect.scan({ extensions: cfg.machineExtensions }); return text(JSON.stringify({ ...r, text: detect.reportText(r) })); },
  },
  {
    name: 'library_2020_status',
    description: "Is Atet Studio's 2020 library up to date? Compares the date of the last library_2020_import with the 2020 CAM / Base CAD data files it was read from. Returns JSON {imported, stale, changed, missing}; when stale, run library_2020_import again.",
    inputSchema: { type: 'object', properties: {} },
    async run() { return text(JSON.stringify(cam2020.status())); },
  },
  {
    name: 'cam_send',
    description: "Hand the project's GO PROD to 2020 CAM through Base CAD's Exports folder (no API: 2020 CAM imports from that folder): copies the per-part DXF files to Exports/DXF/<project> and writes the 2020 CAM cut list (Debits_2020CAM model) to Exports/CSV/<project>.csv with each line pointing at its copied DXF. Run production_dossier first. Never overwrites an earlier send unless overwrite is true (ask the user first). The import, the check and the .pgm generation stay manual in 2020 CAM.",
    inputSchema: { type: 'object', properties: { project: PROJECT, overwrite: { type: 'boolean', description: 'Replace an earlier send of the same version (only after the user agreed).' } }, required: ['project'] },
    async run({ project, overwrite }) {
      const cfg = config.load();
      const p = projects.load(project);
      const r = cam2020.send({ dir: projects.dir(project), dxfDir: path.join(projects.dxfDir(project), 'Production'), label: p.name || project, cfg, overwrite: overwrite === true });
      return text(cam2020.sendText(r));
    },
  },
  {
    name: 'cam_check_jobs',
    description: "Compare Atet's newest 2020 CAM jobs (the .plccam files 2020 CAM keeps) with Atet Studio's construction rules: carcass, back, rail, shelves, fronts and Salice hinge drilling per cabinet. Lists the cabinets that match and the parts that differ, so the rules can be updated when the workshop changes how it builds. Reads Access databases: slow (up to a few minutes).",
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'How many of the newest jobs to read (default 10).' } } },
    async run({ limit }) {
      const jobs = require('./jobs2020');
      return text(jobs.jobsReportText(jobs.checkJobs({ limit: Number(limit) || 10 })));
    },
  },
  {
    name: 'library_search',
    description: 'Search Atet\'s 2020 library (after library_2020_import): fittings with their drillings ("salice", "minifix", "coulisse blum", "poignee 128"), fixing rules ("Tourillon + Vis"), workshop materials and edgings ("cachemir"), supplier catalogues ("U702", "egger blanc"). With method + length, returns the fixings 2020 CAM puts on a joint of that length.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        kind: { type: 'string', enum: ['quincaillerie', 'regle', 'matiere', 'catalogue'] },
        method: { type: 'string', description: 'Fixing rule name, e.g. "Tourillon + Vis".' },
        length: { type: 'number', description: 'Joint length in mm, with method.' },
        limit: { type: 'number' },
      },
    },
    async run({ query, kind, method, length, limit }) {
      const lib = library2020.load();
      if (!lib) throw new Error('Bibliothèque 2020 pas encore importée : lancez library_2020_import.');
      if (method) {
        const r = library2020.fixingsFor(lib, method, Number(length) || 500);
        if (!r) throw new Error(`Règle inconnue « ${method} ». Règles : ${lib.hardware.methods.map((m) => m.ref).join(', ')}`);
        return text(r);
      }
      const res = library2020.search(lib, query, kind);
      return text({ total: res.length, results: res.slice(0, Math.min(Number(limit) || 25, 200)) });
    },
  },
  {
    name: 'sketchup_export_cad',
    description: 'Export the whole open SketchUp model as a 3D DWG or DXF file into the output folder (needs SketchUp Pro).',
    inputSchema: { type: 'object', properties: { file_name: { type: 'string', description: 'e.g. "cuisine_client.dwg"' } }, required: ['file_name'] },
    async run({ file_name }) {
      const cfg = config.load();
      const ext = path.extname(file_name).toLowerCase();
      if (!['.dwg', '.dxf'].includes(ext)) throw new Error('Le nom du fichier doit finir par .dwg ou .dxf');
      const target = outputPath(cfg, file_name);
      await sketchup.call(cfg.sketchupPort, 'export', { path: target }, 120000);
      return text(`Exporté : ${target}`);
    },
  },
  {
    name: 'cad_generate_dxf',
    description: 'Create flat 2D DXF files of a cabinet\'s panels for 2020 CAD / 2020 CAM, using the workshop\'s layer names. Give either a cabinet spec or the name of a cabinet already in SketchUp.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        cabinet: CABINET_SCHEMA,
        sketchup_name: { type: 'string', description: 'Name of an Atet cabinet in the open SketchUp model.' },
        split: { type: 'boolean', description: 'true = one DXF per panel, false = all panels in one DXF (default).' },
        labels: { type: 'boolean', description: 'Write part names on the label layer (default true).' },
        drilling: { type: 'boolean', description: 'Draw the drilling (dowels, screws, shelf pins, hinge cups) on the workshop drilling layers (default true).' },
      },
    },
    async run({ project, cabinet: spec, sketchup_name, split, labels, drilling }) {
      const cfg = config.load();
      if (project) cfg.outputFolder = projects.dxfDir(project);
      if (!spec && !sketchup_name) throw new Error('Donnez un meuble (cabinet) ou le nom d\'un meuble SketchUp (sketchup_name).');
      if (!spec) spec = await specFromSketchup(cfg, sketchup_name);
      const { spec: s, parts } = cabinet.buildParts(spec);
      const panels = parts.map((p) => ({ name: p.name, ...p.cut, holes: p.holes }));
      const opts = { labels: labels !== false, holes: drilling !== false };
      const files = [];
      if (split) {
        for (const p of panels) {
          const file = outputPath(cfg, `${s.name}_${p.name}.dxf`);
          fs.writeFileSync(file, dxf.panelsToDxf([p], cfg.cadLayers, opts), 'latin1');
          files.push(file);
        }
      } else {
        const file = outputPath(cfg, `${s.name}.dxf`);
        fs.writeFileSync(file, dxf.panelsToDxf(panels, cfg.cadLayers, opts), 'latin1');
        files.push(file);
      }
      const check = files.map((f) => ({ file: f, ...dxf.checkLayers(fs.readFileSync(f, 'latin1'), allowedLayers(cfg)) }));
      const bad = check.filter((c) => !c.ok);
      return text(`${files.length} fichier(s) DXF écrit(s) :\n${files.join('\n')}\nVérification des calques : ${bad.length ? 'PROBLÈMES\n' + JSON.stringify(bad, null, 2) : 'tous les calques sont conformes'}`);
    },
  },
  {
    name: 'cad_check_layers',
    description: 'Check an ASCII DXF file against the workshop\'s allowed layer names before it goes to 2020 CAM. Reports unknown layers, likely typos and empty drawings.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Full path of the .dxf file.' } }, required: ['path'] },
    async run({ path: file }) {
      const cfg = config.load();
      if (path.extname(file).toLowerCase() !== '.dxf') throw new Error('Seuls les fichiers .dxf peuvent être vérifiés (exportez les DWG en DXF ASCII).');
      const r = dxf.checkLayers(fs.readFileSync(file, 'latin1'), allowedLayers(cfg));
      return text({ file, verdict: r.ok ? 'OK - prêt pour 2020 CAM' : 'À CORRIGER avant 2020 CAM', allowed_layers: allowedLayers(cfg), ...r });
    },
  },
  {
    name: 'machine_list_programs',
    description: 'List the program files (.pgm) in the machine folder, or in another folder if given (e.g. where 2020 CAM saves programs).',
    inputSchema: { type: 'object', properties: { folder: { type: 'string', description: 'Optional folder to list instead of the machine folder.' } } },
    async run({ folder }) {
      const cfg = config.load();
      const items = machine.list(cfg, folder);
      return text(items.length ? items : `Aucun fichier ${cfg.machineExtensions.join('/')} dans ${folder || cfg.machineFolder}.`);
    },
  },
  {
    name: 'machine_send_program',
    description: 'COPY a finished program (.pgm, already checked in 2020 CAM by the programmer) into the machine folder. Never edits it and never starts the machine - the operator starts it at the machine. Confirm the file name with the user before sending.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Full path of the .pgm file.' },
        overwrite: { type: 'boolean', description: 'Replace a program with the same name. Only after the user said yes.' },
      },
      required: ['path'],
    },
    async run({ path: file, overwrite }) {
      const cfg = config.load();
      const r = machine.send(cfg, file, !!overwrite);
      return text(`Copié dans le dossier de la machine : ${r.sent} (${r.bytes} octets${r.replaced ? ', ancien fichier remplacé' : ''}). L'opérateur doit le contrôler et le lancer à la machine.`);
    },
  },
  {
    name: 'project_list',
    description: 'List the Atet Studio kitchen projects (slug, name, client, number of cabinets), most recent first.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const l = projects.list();
      return text(l.length ? l : 'Aucun projet. Créez-en un avec project_create.');
    },
  },
  {
    name: 'project_create',
    description: 'Create a new Atet Studio kitchen project (its folder and DXF folder). Returns its slug. Put the kitchen description, the room dimensions read from the photos and what was estimated in `notes`.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'e.g. "Cuisine Benali"' }, client: { type: 'string' }, notes: { type: 'string' } },
      required: ['name'],
    },
    async run({ name, client, notes }) {
      const slug = projects.create(name, client, notes);
      return text(`Projet créé : « ${name} » (slug : ${slug}). Dossier : ${projects.dir(slug)}`);
    },
  },
  {
    name: 'project_get',
    description: 'Read one project: its notes, its cabinet list (spec, position, drawn) and its DXF files.',
    inputSchema: { type: 'object', properties: { project: PROJECT }, required: ['project'] },
    async run({ project }) {
      const P = projects.load(project);
      const dxfFiles = fs.readdirSync(projects.dxfDir(project)).filter((f) => /\.(dxf|dwg)$/i.test(f));
      return text({ slug: project, ...P, dxf_files: dxfFiles });
    },
  },
  {
    name: 'project_save_cabinets',
    description: 'Replace the project\'s whole cabinet list (what Atet Studio shows). Send every cabinet to keep, each {spec, position: {x, y, z} in mm, drawn}. Names must be unique. Save before drawing, then draw each one with sketchup_create_cabinet and the same project.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT,
        cabinets: {
          type: 'array',
          items: {
            type: 'object',
            properties: { spec: CABINET_SCHEMA, position: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } } }, drawn: { type: 'boolean' } },
            required: ['spec'],
          },
        },
      },
      required: ['project', 'cabinets'],
    },
    async run({ project, cabinets }) {
      const P = projects.saveCabinets(project, cabinets);
      return text(`${P.cabinets.length} meuble(s) enregistré(s) dans « ${P.name} » : ${P.cabinets.map((c) => c.spec.name).join(', ') || 'aucun'}.`);
    },
  },
];

module.exports = { TOOLS };
