'use strict';
// Talks to the Atet Connect plugin running inside SketchUp (127.0.0.1 only).
const net = require('net');

let counter = 0;

function call(port, command, params = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const id = ++counter;
    const sock = net.createConnection({ host: '127.0.0.1', port });
    sock.setEncoding('utf8');
    let buf = '';
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      err ? reject(err) : resolve(val);
    };
    const timer = setTimeout(() => finish(new Error("SketchUp n'a pas répondu à temps (une boîte de dialogue est-elle ouverte dans SketchUp ?).")), timeoutMs);
    sock.on('connect', () => sock.write(JSON.stringify({ id, command, params }) + '\n'));
    sock.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i < 0) return;
      let res;
      try { res = JSON.parse(buf.slice(0, i)); } catch (e) { return finish(new Error('Réponse illisible de SketchUp.')); }
      if (res.ok) finish(null, res.result);
      else finish(new Error(`SketchUp: ${res.error}`));
    });
    sock.on('error', (e) => {
      if (e.code === 'ECONNREFUSED') {
        finish(new Error(`SketchUp n'est pas ouvert, ou le plugin Atet Connect est arrêté (port ${port}). Ouvrez SketchUp, puis Extensions › Atet Connect › Démarrer la liaison Claude.`));
      } else finish(e);
    });
    sock.on('close', () => finish(new Error("SketchUp a fermé la connexion sans répondre.")));
  });
}

module.exports = { call };
