'use strict';
// Settings = config.default.json, overridden by %APPDATA%\AtetConnect\config.json,
// overridden by values typed in Claude Desktop's extension settings (env vars).
// Read on every tool call, so edits apply without restarting Claude.
const fs = require('fs');
const path = require('path');
const os = require('os');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const CONFIG_DIR = process.env.ATET_CONFIG_DIR || path.join(APPDATA, 'AtetConnect');
const USER_CONFIG = path.join(CONFIG_DIR, 'config.json');
const DEFAULT_CONFIG = path.join(__dirname, '..', 'config.default.json');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`Impossible de lire le fichier de réglages ${file} : ${e.message}`);
  }
}

function merge(a, b) {
  const out = Object.assign({}, a);
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? merge(a[k], v) : v;
  }
  return out;
}

function envValue(name) {
  const v = process.env[name];
  // Claude Desktop leaves "${user_config.x}" untouched when a setting is empty
  return v && !v.includes('${') ? v.trim() : '';
}

function load() {
  let cfg = merge(readJson(DEFAULT_CONFIG), readJson(USER_CONFIG));
  const env = {
    machineFolder: envValue('ATET_MACHINE_FOLDER'),
    outputFolder: envValue('ATET_OUTPUT_FOLDER'),
    sketchupPort: envValue('ATET_SKETCHUP_PORT'),
    programSourceFolder: envValue('ATET_PROGRAM_SOURCE'),
    cadExportFolder: envValue('ATET_CAD_EXPORT'),
  };
  for (const [k, v] of Object.entries(env)) if (v) cfg[k] = v;
  cfg.sketchupPort = Number(cfg.sketchupPort) || 9876;
  if (!cfg.outputFolder) cfg.outputFolder = path.join(os.homedir(), 'Documents', 'AtetConnect');
  cfg.machineExtensions = (cfg.machineExtensions || ['.pgm']).map((e) => e.toLowerCase());
  cfg._files = { user: USER_CONFIG, defaults: DEFAULT_CONFIG };
  return cfg;
}

module.exports = { load, USER_CONFIG };
