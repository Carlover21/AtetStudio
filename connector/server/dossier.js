'use strict';
// Étape 5: the client validation dossier (A4 landscape HTML, printed to PDF), laid out like Atet's GO PROD deck:
// recap, renders, kitchen plan, one elevation per furnished wall, composition, and the signature page.
const fs = require('fs');
const path = require('path');
const kitchen = require('./kitchen');
const { dxfToSvg } = require('./svg');

const TODO = 'à compléter';
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const val = (v) => (v === undefined || v === null || v === '' ? `<span class="todo">${TODO}</span>` : esc(v));
const TYPES = { base: 'Bas', wall: 'Haut', tall: 'Colonne' };
const EQUIP = /four|plaque|hotte|évier|evier|micro|frigo|réfrig|lave|LL|LV/i;

function defaults(res, recap) {
  const walls = new Set([...res.cabs.map((c) => c.wall), ...res.apps.map((a) => a.wall)]);
  const disposition = { 1: 'linéaire', 2: 'en L', 3: 'en U' }[walls.size] || `${walls.size} murs`;
  const equip = [...res.cabs.filter((c) => EQUIP.test(c.spec.name)).map((c) => c.spec.name), ...res.apps.map((a) => a.label)];
  const c = recap.couleurs || {};
  return {
    ...recap,
    disposition: recap.disposition || disposition,
    couleurs: {
      bas: c.bas || 'MEVA cachemire 18 mm, poignée J',
      haut: c.haut || c.bas || 'MEVA cachemire 18 mm, poignée J',
      colonne: c.colonne || c.bas || 'MEVA cachemire 18 mm, poignée J',
      interieur: c.interieur || 'KRONOSPAN INT gris anthracite 18 mm',
      plan_travail: c.plan_travail,
    },
    equipement: recap.equipement || equip.map((name) => ({ name })),
    quincaillerie: recap.quincaillerie || 'Charnières Salice, tiroirs à côtés métal',
  };
}

function images(dir) {
  // AI renders (Rendus\IA) win over the plain SketchUp views; the perspective comes first.
  const pick = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).map((f) => path.join(folder, f)) : []);
  let files = pick(path.join(dir, 'Rendus', 'IA'));
  const ai = files.length > 0;
  if (!ai) files = pick(path.join(dir, 'Rendus')).filter((f) => /^Vue_/i.test(path.basename(f)));
  files.sort((a, b) => (/perspective/i.test(b) ? 1 : 0) - (/perspective/i.test(a) ? 1 : 0) || a.localeCompare(b));
  const mime = (f) => ({ '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' })[path.extname(f).toLowerCase()] || 'png';
  return {
    ai,
    list: files.map((f) => ({
      name: path.basename(f).replace(/\.[^.]+$/, '').replace(/^Vue_/, '').replace(/_/g, ' '),
      src: `data:image/${mime(f)};base64,${fs.readFileSync(f).toString('base64')}`,
    })),
  };
}

const CSS = `
@page { size: A4 landscape; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #222; }
.page { width: 297mm; height: 210mm; padding: 12mm 14mm 10mm; page-break-after: always; display: flex; flex-direction: column; overflow: hidden; }
.page:last-child { page-break-after: auto; }
header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #8a6d3b; padding-bottom: 3mm; margin-bottom: 5mm; }
header h1 { font-size: 20pt; margin: 0; letter-spacing: .5px; }
header .brand { font-size: 10pt; color: #8a6d3b; text-align: right; }
footer { margin-top: auto; padding-top: 3mm; font-size: 8pt; color: #888; display: flex; justify-content: space-between; border-top: 1px solid #ddd; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; flex: 1; min-height: 0; }
table { border-collapse: collapse; width: 100%; font-size: 10pt; }
td, th { border: 1px solid #ccc; padding: 1.6mm 2.5mm; text-align: left; vertical-align: top; }
th { background: #f3eee6; width: 38%; font-weight: 600; }
thead th { width: auto; }
h2 { font-size: 12pt; margin: 0 0 2mm; color: #8a6d3b; }
.todo { color: #c0392b; font-style: italic; }
.fig { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
.fig svg, .fig img { max-width: 100%; max-height: 100%; width: 100%; height: 100%; object-fit: contain; }
.views { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; flex: 1; min-height: 0; }
.views figure { margin: 0; display: flex; flex-direction: column; min-height: 0; }
.views img { width: 100%; flex: 1; min-height: 0; object-fit: contain; background: #f6f6f6; }
.views figcaption { font-size: 9pt; color: #555; padding-top: 1mm; }
.note { font-size: 9pt; color: #666; margin-top: 2mm; }
.sign { display: grid; grid-template-columns: 1fr 1fr; gap: 10mm; margin-top: 6mm; }
.sign div { border: 1px solid #999; height: 45mm; padding: 3mm; font-size: 10pt; }
.legend { font-size: 8.5pt; color: #555; display: flex; gap: 5mm; flex-wrap: wrap; margin-top: 2mm; }
.legend i { display: inline-block; width: 10px; height: 10px; margin-right: 4px; vertical-align: middle; }
`;

function buildHtml({ project, rel, layout, recap = {}, version = 'V1', dir, date }) {
  const res = kitchen.resolve(rel, layout);
  const R = defaults(res, recap);
  const client = R.nom || rel.client || project.client || rel.name;
  const today = date || new Date().toLocaleDateString('fr-FR');
  const title = `${project.name || 'Cuisine'} - ${client}`;
  let n = 0;
  const pages = [];
  const page = (h1, body) => {
    n += 1;
    pages.push(`<section class="page"><header><h1>${esc(h1)}</h1><div class="brand">ATET DESIGN - Kitchen Space<br>${esc(title)}</div></header>${body}<footer><span>Dossier de validation ${esc(version)} - ${esc(today)}</span><span>Page ${n}</span></footer></section>`);
  };
  const row = (k, v) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;

  // 1. Récap client
  const C = R.couleurs;
  page('RÉCAP CLIENT', `<div class="grid"><div>
    <h2>Client</h2><table>
    ${row('Nom', val(client))}${row('Adresse', val(R.adresse))}${row('Téléphone', val(R.telephone))}
    ${row('Date de commande', val(R.date_commande))}${row('Date de validation', val(R.date_validation))}${row('Date prévue fourniture et pose', val(R.date_pose))}
    ${row('Disposition', val(R.disposition))}${row('Hauteur sous plafond', val(rel.height ? `${rel.height} mm` : ''))}
    </table>
    <h2 style="margin-top:5mm">Choix de couleur</h2><table>
    ${row('Meubles bas', val(C.bas))}${row('Meubles hauts', val(C.haut))}${row('Colonnes', val(C.colonne))}${row('Intérieur (caissons)', val(C.interieur))}${row('Plan de travail', val(C.plan_travail))}
    </table></div><div>
    <h2>Équipement</h2><table>${R.equipement.map((e) => row(e.name, val(e.ref))).join('')}</table>
    <h2 style="margin-top:5mm">Accessoires et quincaillerie</h2><table>
    ${row('Accessoires', val(R.accessoires))}${row('Quincaillerie', val(R.quincaillerie))}
    ${row('Remarques', val(R.remarques))}
    </table></div></div>`);

  // 2. Rendus
  const img = images(dir);
  if (img.list.length) {
    const [first, ...rest] = img.list;
    page('VUES 3D', `<div class="fig"><img src="${first.src}" alt=""></div><div class="note">${esc(first.name)}${img.ai ? '' : ' - vue de travail SketchUp (couleurs indicatives ; le rendu photo réaliste suit la même implantation).'}</div>`);
    for (let i = 0; i < rest.length; i += 2) {
      page('VUES 3D', `<div class="views">${rest.slice(i, i + 2).map((v) => `<figure><img src="${v.src}" alt=""><figcaption>${esc(v.name)}</figcaption></figure>`).join('')}</div>`);
    }
  }

  // 3. Plan + 4. Élévations
  const legend = '<div class="legend"><span><i style="background:#2a9d3a"></i>Meubles bas</span><span><i style="background:#2b6cb0"></i>Meubles hauts</span><span><i style="background:#b5179e"></i>Colonnes</span><span><i style="background:#9a9a9a"></i>Électroménager</span><span><i style="background:#c99700"></i>Gaz / plan de travail</span><span><i style="background:#1f4fc4"></i>Eau / cotes</span><span><i style="background:#d62828"></i>Électricité</span><span><i style="background:#e07a00"></i>À vérifier</span></div>';
  page('PLAN DE LA CUISINE', `<div class="fig">${dxfToSvg(kitchen.kitchenSheet(rel, layout, title, 'plan').dxf())}</div>${legend}<div class="note">Cotes en millimètres. Vue de dessus.</div>`);
  const walls = [...new Set([...res.cabs.map((c) => c.wall), ...res.apps.map((a) => a.wall)])].sort((a, b) => a - b);
  for (const wi of walls) {
    page(`ÉLÉVATION - ${res.r.walls[wi].name.toUpperCase()}`, `<div class="fig">${dxfToSvg(kitchen.kitchenSheet(rel, layout, title, wi).dxf())}</div>${legend}<div class="note">Vue de face depuis l'intérieur de la pièce. Cotes en millimètres.</div>`);
  }

  // 5. Composition
  const items = [
    ...res.cabs.map((c) => [res.r.walls[c.wall].name, c.from, c.spec.name, TYPES[c.spec.type] || c.spec.type, `${c.spec.width} × ${c.spec.height} × ${c.spec.depth}`]),
    ...res.apps.map((a) => [res.r.walls[a.wall].name, a.from, a.label, 'Appareil', `${a.width} × ${a.height || '-'} × ${a.depth || '-'}`]),
  ].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  const half = Math.ceil(items.length / 2);
  const tbl = (rows) => `<table><thead><tr><th>Mur</th><th>Position</th><th>Élément</th><th>Type</th><th>L × H × P (mm)</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  page('COMPOSITION', `<div class="grid"><div>${tbl(items.slice(0, half))}</div><div>${tbl(items.slice(half))}</div></div><div class="note">Position = distance depuis l'extrémité gauche du mur, vu de l'intérieur.</div>`);

  // 6. Bon de validation
  page('BON DE VALIDATION', `<div style="font-size:11pt;line-height:1.6">
    <p>Je soussigné(e) <b>${esc(client)}</b> déclare avoir pris connaissance du présent dossier (${esc(version)}, ${n + 1} pages) :
    implantation, plan, élévations, choix de couleurs, équipements et vues 3D de ma cuisine.</p>
    <p>☐ Je valide le projet tel que présenté, pour lancement en fabrication.<br>
    ☐ Je demande les modifications suivantes avant validation :</p>
    <div style="border:1px solid #999;height:28mm"></div>
    <p class="note">Les vues 3D sont des illustrations : teintes et matières réelles selon les échantillons présentés en magasin. Les cotes seront revérifiées sur place avant fabrication.</p>
    </div>
    <div class="sign"><div><b>Le client</b><br>Nom : ${esc(client)}<br>Date : ____ / ____ / ________ &nbsp; Lieu : ______________<br><br>Signature :</div>
    <div><b>Atet Design - Kitchen Space</b><br>Nom : ______________________<br>Date : ____ / ____ / ________<br><br>Signature et cachet :</div></div>`);

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(`Dossier de validation ${version} - ${client}`)}</title><style>${CSS}</style></head><body>${pages.join('')}</body></html>`;
}

// Print an HTML file to PDF with Edge (installed on every Windows 10/11 PC). Returns null when Edge is missing.
function printPdf(htmlFile, pdfFile) {
  const edge = ['ProgramFiles(x86)', 'ProgramFiles'].map((k) => process.env[k] && path.join(process.env[k], 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((p) => p && fs.existsSync(p));
  if (!edge) return null;
  const prof = path.join(require('os').tmpdir(), 'atet-pdf-profile');
  const r = require('child_process').spawnSync(edge, ['--headless=new', '--disable-gpu', `--user-data-dir=${prof}`, '--no-pdf-header-footer', `--print-to-pdf=${pdfFile}`, `file:///${htmlFile.replace(/\\/g, '/')}`], { timeout: 120000 });
  if (!fs.existsSync(pdfFile)) throw new Error(`L'impression PDF a échoué (${r.error ? r.error.message : `code ${r.status}`}). HTML : ${htmlFile}`);
  return pdfFile;
}

module.exports = { buildHtml, printPdf, defaults, CSS, esc, val, TODO };
