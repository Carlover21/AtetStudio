#!/usr/bin/env node
'use strict';
// Atet Connect - MCP server (stdio, newline-delimited JSON-RPC 2.0). No external packages.
// stdout is reserved for protocol messages; logs go to stderr.
const { TOOLS } = require('./tools');

const VERSION = '0.1.0';
const byName = new Map(TOOLS.map((t) => [t.name, t]));
const log = (...a) => process.stderr.write(`[atet-connect] ${a.join(' ')}\n`);

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  switch (method) {
    case 'initialize':
      return reply(id, {
        protocolVersion: (params && params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'atet-connect', version: VERSION },
        instructions: 'Atet Connect links Claude to SketchUp, 2020 CAD (via DXF) and the CNC machine folder of Atet Design, a kitchen-furniture workshop. Answer in French. All sizes are millimetres. '
          + 'Work inside an Atet Studio project: find it with project_list or make one with project_create (put the room dimensions read from any photos, and which were estimated, in its notes). '
          + 'Save the cabinet list with project_save_cabinets, then draw each cabinet with sketchup_create_cabinet and make its DXF with cad_generate_dxf, always passing the same `project`. '
          + 'Place cabinets side by side (next x = x + width); wall cabinets usually sit at z = 1400. '
          + 'The CNC software stays manual: never claim a program was checked. Only copy .pgm files the user names; never overwrite without asking.',
      });
    case 'ping':
      return isRequest && reply(id, {});
    case 'tools/list':
      return reply(id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = byName.get(params && params.name);
      if (!tool) return fail(id, -32602, `Unknown tool: ${params && params.name}`);
      try {
        return reply(id, await tool.run((params && params.arguments) || {}));
      } catch (e) {
        log(`${tool.name} failed:`, e.message);
        return reply(id, { content: [{ type: 'text', text: `Erreur : ${e.message}` }], isError: true });
      }
    }
    default:
      if (method && method.startsWith('notifications/')) return undefined;
      if (isRequest) return fail(id, -32601, `Method not found: ${method}`);
      return undefined;
  }
}

let buf = '';
const pending = new Set();
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { fail(null, -32700, 'Parse error'); continue; }
    const p = handle(msg).catch((e) => { log('internal error', e.stack); if (msg.id != null) fail(msg.id, -32603, e.message); });
    pending.add(p);
    p.finally(() => pending.delete(p));
  }
});
// input closed: answer what is still running (a one-shot client writes its requests then closes), then exit
process.stdin.on('end', () => Promise.allSettled([...pending]).then(() => process.exit(0)));
log(`v${VERSION} started`);
