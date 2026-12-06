'use strict';
// A stand-in for the SketchUp plugin (same line protocol as sketchup-plugin/atet_connect/main.rb), for trying the app
// on a PC without SketchUp:  node connector/test/fake-sketchup.js [port]   (default 9876)
const net = require('net');

const port = Number(process.argv[2]) || 9876;
const model = [];
net.createServer((sock) => {
  let buf = '';
  sock.setEncoding('utf8');
  sock.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const req = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      const p = req.params || {};
      let res;
      if (req.command === 'ping') res = { ok: true, result: { plugin: 'fake', sketchup: 'fake', model: 'Sans titre', is_pro: true } };
      else if (req.command === 'create_cabinet') {
        model.push({ name: p.name, spec: p.spec });
        console.log(`drawn: ${p.name} (${p.parts.length} panels) at`, p.position);
        res = { ok: true, result: { name: p.name, persistent_id: model.length, parts: p.parts.length } };
      } else if (req.command === 'list_cabinets') res = { ok: true, result: model };
      else if (req.command === 'delete_cabinet') {
        const n = model.length;
        model.splice(0, model.length, ...model.filter((m) => m.name !== p.name));
        res = { ok: true, result: { deleted: n - model.length } };
      } else res = { ok: false, error: `commande inconnue : ${req.command}` };
      sock.write(JSON.stringify({ id: req.id, ...res }) + '\n');
    }
  });
}).listen(port, '127.0.0.1', () => console.log(`fake SketchUp on 127.0.0.1:${port}`));
