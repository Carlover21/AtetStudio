'use strict';
// Machine folder: list and COPY finished programs. Never edits a program, never starts the machine.
const fs = require('fs');
const path = require('path');

function requireFolder(folder, label) {
  if (!folder) throw new Error(`Le ${label} n'est pas réglé : choisissez-le dans Atet Studio (Réglages › Atelier) ou dans Claude Desktop (Extensions › Atet Connect).`);
  let st;
  try { st = fs.statSync(folder); } catch (e) { throw new Error(`Le ${label} est inaccessible : ${folder} (${e.code}). Vérifiez le partage réseau et que le PC de la machine est allumé.`); }
  if (!st.isDirectory()) throw new Error(`Le ${label} n'est pas un dossier : ${folder}`);
}

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function list(cfg, folder) {
  const dir = folder || cfg.machineFolder;
  requireFolder(dir, folder ? 'dossier' : 'dossier de la machine');
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && cfg.machineExtensions.includes(path.extname(d.name).toLowerCase()))
    .map((d) => {
      const st = fs.statSync(path.join(dir, d.name));
      return { name: d.name, size: st.size, modified: st.mtime.toISOString() };
    })
    .sort((a, b) => b.modified.localeCompare(a.modified));
}

function send(cfg, source, overwrite) {
  requireFolder(cfg.machineFolder, 'dossier de la machine');
  if (!source || !path.isAbsolute(source)) throw new Error('Donnez le chemin complet du programme.');
  const ext = path.extname(source).toLowerCase();
  if (!cfg.machineExtensions.includes(ext)) throw new Error(`Seuls les fichiers ${cfg.machineExtensions.join(', ')} peuvent partir vers la machine (reçu : « ${ext || 'sans extension'} »).`);
  if (cfg.programSourceFolder && !isInside(source, cfg.programSourceFolder)) {
    throw new Error(`Les programmes ne peuvent partir que du dossier 2020 CAM : ${cfg.programSourceFolder}.`);
  }
  let st;
  try { st = fs.statSync(source); } catch (e) { throw new Error(`Fichier introuvable : ${source}`); }
  if (!st.isFile() || st.size === 0) throw new Error(`Programme invalide (vide ou pas un fichier) : ${source}`);

  const dest = path.join(cfg.machineFolder, path.basename(source));
  if (fs.existsSync(dest) && !overwrite) {
    throw new Error(`Un programme ${path.basename(source)} est déjà dans le dossier de la machine. Demandez l'accord avant de le remplacer (overwrite=true).`);
  }
  fs.copyFileSync(source, dest, overwrite ? 0 : fs.constants.COPYFILE_EXCL);
  const copied = fs.statSync(dest).size;
  if (copied !== st.size) throw new Error(`Copie incomplète (${copied} sur ${st.size} octets). Le fichier dans le dossier de la machine ne doit pas être utilisé.`);

  fs.mkdirSync(cfg.outputFolder, { recursive: true });
  const logLine = `${new Date().toISOString()}\t${source}\t->\t${dest}\t${st.size} octets${overwrite ? '\t(remplacé)' : ''}\r\n`;
  fs.appendFileSync(path.join(cfg.outputFolder, 'envois-machine.log'), logLine, 'utf8');
  return { sent: dest, bytes: st.size, replaced: !!overwrite };
}

module.exports = { list, send, requireFolder };
