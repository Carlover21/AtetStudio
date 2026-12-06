'use strict';
// The sheets we write (LINE, POLYLINE, SOLID, TEXT on coloured layers) as SVG, for the client PDF and previews.

const ACI = { 1: '#d62828', 2: '#c99700', 3: '#2a9d3a', 4: '#0096a0', 5: '#1f4fc4', 6: '#b5179e', 7: '#1d1d1f', 8: '#9a9a9a', 30: '#e07a00', 140: '#2b6cb0' };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function dxfToSvg(dxfText, { hideLayers = [] } = {}) {
  const raw = dxfText.split(/\r?\n/);
  const colors = {};
  const ents = [];
  let cur = null, inEnt = false, layer = null;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const c = raw[i].trim(), v = raw[i + 1];
    if (c === '0' && v === 'LAYER') { layer = {}; continue; }
    if (layer && c === '2') layer.name = v;
    if (layer && c === '62') { colors[layer.name] = +v; layer = null; }
    if (c === '2' && v === 'ENTITIES') inEnt = true;
    if (!inEnt) continue;
    if (c === '0') { cur = { type: v, g: {}, pts: [] }; ents.push(cur); continue; }
    if (!cur) continue;
    if (cur.type === 'VERTEX' && c === '10') cur.pts.push([+v]);
    if (cur.type === 'VERTEX' && c === '20') cur.pts[cur.pts.length - 1].push(+v);
    if (!(c in cur.g)) cur.g[c] = v;
  }
  const merged = [];
  for (const e of ents) {
    if (e.type === 'VERTEX') { if (merged.length) merged[merged.length - 1].pts.push(...e.pts); } else if (e.type !== 'SEQEND') merged.push(e);
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  const out = [];
  for (const e of merged) {
    const g = e.g;
    if (hideLayers.includes(g[8])) continue;
    const col = ACI[colors[g[8]]] || '#1d1d1f';
    if (e.type === 'LINE') { grow(+g[10], +g[20]); grow(+g[11], +g[21]); out.push(`<line x1="${g[10]}" y1="${-g[20]}" x2="${g[11]}" y2="${-g[21]}" stroke="${col}" stroke-width="7"/>`); }
    if (e.type === 'POLYLINE' && e.pts.length) { e.pts.forEach(([x, y]) => grow(x, y)); out.push(`<polygon points="${e.pts.map(([x, y]) => `${x},${-y}`).join(' ')}" fill="none" stroke="${col}" stroke-width="9"/>`); }
    if (e.type === 'SOLID') {
      const p = [[g[10], g[20]], [g[11], g[21]], [g[13], g[23]], [g[12], g[22]]];
      p.forEach(([x, y]) => grow(+x, +y));
      out.push(`<polygon points="${p.map(([x, y]) => `${x},${-y}`).join(' ')}" fill="${col}"/>`);
    }
    if (e.type === 'TEXT') {
      const x = +(g[72] ? g[11] : g[10]), y = +(g[72] ? g[21] : g[20]);
      grow(x, y);
      const anchor = { 1: 'middle', 2: 'end' }[g[72]] || 'start';
      const rot = g[50] ? ` transform="rotate(${-g[50]} ${x} ${-y})"` : '';
      out.push(`<text x="${x}" y="${-y}" font-size="${g[40]}" font-family="Arial, sans-serif" fill="${col}" text-anchor="${anchor}"${rot}>${esc(g[1])}</text>`);
    }
  }
  const m = 300;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0 - m} ${-y1 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}" preserveAspectRatio="xMidYMid meet">${out.join('')}</svg>`;
}

module.exports = { dxfToSvg };
