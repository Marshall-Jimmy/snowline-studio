#!/usr/bin/env node
/**
 * Snowline sync server — zero dependencies.
 *   node server.mjs            → http://localhost:3030
 *   PORT=8080 node server.mjs
 *
 * Serves dist/index.html and a tiny CRDT op relay:
 *   GET  /api/health
 *   GET  /api/doc/:id?since=N
 *   POST /api/doc/:id/ops
 *   GET  /api/doc/:id/stream?since=N&actor=...
 *   POST /api/doc/:id/presence
 *
 * State is persisted as JSON in ./data so a restart keeps the room alive.
 * There is no auth: anyone with the link can edit. Run it on a trusted LAN
 * or behind your own access control.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, 'dist');
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 3030);
const VERSION = '2.0.0';

fs.mkdirSync(DATA, { recursive: true });

/** docId -> {seq, ops:[{s,op}], ids:Set, clients:Set, presence:Map, saveTimer} */
const docs = new Map();

function safeId(id) {
  return typeof id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(id) ? id : null;
}

function docFile(id) { return path.join(DATA, `${id}.json`); }

function loadDoc(id) {
  if (docs.has(id)) return docs.get(id);
  let state = { seq: 0, ops: [], ids: new Set(), clients: new Set(), presence: new Map(), saveTimer: 0 };
  try {
    if (fs.existsSync(docFile(id))) {
      const raw = JSON.parse(fs.readFileSync(docFile(id), 'utf8'));
      state.seq = Number(raw.seq) || 0;
      state.ops = Array.isArray(raw.ops) ? raw.ops : [];
      state.ids = new Set(state.ops.map(o => o.op?._oid).filter(Boolean));
    }
  } catch (err) {
    console.warn('[snowline] failed to load doc', id, err.message);
  }
  docs.set(id, state);
  return state;
}

function scheduleSave(id) {
  const state = loadDoc(id);
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    const payload = { seq: state.seq, updatedAt: Date.now(), ops: state.ops };
    fs.writeFile(docFile(id), JSON.stringify(payload), err => {
      if (err) console.warn('[snowline] save failed', id, err.message);
    });
  }, 250);
}

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(`http://${net.address}:${PORT}`);
    }
  }
  return out;
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(data);
}

function readBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (err) { reject(err); }
    });
    req.on('error', reject);
  });
}

function broadcast(id, actor, payload) {
  const state = loadDoc(id);
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of state.clients) {
    if (client.actor && client.actor === actor) continue;
    try { client.res.write(data); } catch { /* noop */ }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [id, state] of docs) {
    for (const c of state.clients) {
      try { c.res.write(': ping\n\n'); } catch { /* noop */ }
    }
    for (const [actor, entry] of state.presence) {
      if (now - entry.at > 12000) {
        state.presence.delete(actor);
        broadcast(id, null, { type: 'bye', actor });
      }
    }
  }
}, 8000).unref();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function serveStatic(req, res) {
  let pathname = '/index.html';
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { /* noop */ }
  if (pathname === '/') pathname = '/index.html';
  const file = path.join(DIST, pathname);
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) {
      // SPA fallback
      fs.readFile(path.join(DIST, 'index.html'), (e2, html) => {
        if (e2) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found. Run `node build.mjs` first.'); return; }
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(html);
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  if (pathname === '/api/health') {
    json(res, 200, { ok: true, version: VERSION, docs: docs.size, lan: lanUrls(), now: Date.now() });
    return;
  }

  const m = pathname.match(/^\/api\/doc\/([^/]+)(\/.*)?$/);
  if (m) {
    const id = safeId(m[1]);
    if (!id) { json(res, 400, { error: 'bad doc id' }); return; }
    const rest = m[2] || '';
    const state = loadDoc(id);

    if (rest === '' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since') || 0);
      const ops = (since > 0 ? state.ops.filter(o => o.s > since) : state.ops).map(o => o.op);
      json(res, 200, { seq: state.seq, ops });
      return;
    }

    if (rest === '/ops' && req.method === 'POST') {
      try {
        const body = await readBody(req);
        const ops = Array.isArray(body.ops) ? body.ops : [];
        let added = 0;
        const addedOps = [];
        for (const op of ops) {
          if (!op || !op.k || !op.t) continue;
          if (op._oid && state.ids.has(op._oid)) continue;
          state.seq += 1;
          const entry = { s: state.seq, op };
          state.ops.push(entry);
          if (op._oid) state.ids.add(op._oid);
          addedOps.push(op);
          added++;
        }
        if (added) {
          scheduleSave(id);
          broadcast(id, body.actor, { type: 'ops', seq: state.seq, ops: addedOps });
        }
        json(res, 200, { seq: state.seq, added });
      } catch (err) {
        json(res, 400, { error: err.message });
      }
      return;
    }

    if (rest === '/stream' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since') || 0);
      const actor = url.searchParams.get('actor') || null;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Access-Control-Allow-Origin': '*'
      });
      res.write(`retry: 2000\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'hello', seq: state.seq })}\n\n`);
      const backlog = state.ops.filter(o => o.s > since).map(o => o.op);
      if (backlog.length) {
        res.write(`data: ${JSON.stringify({ type: 'ops', seq: state.seq, ops: backlog })}\n\n`);
      }
      for (const p of state.presence.values()) {
        if (p.peer?.actor === actor) continue;
        res.write(`data: ${JSON.stringify({ type: 'presence', peer: p.peer })}\n\n`);
      }
      const client = { res, actor };
      state.clients.add(client);
      req.on('close', () => { state.clients.delete(client); });
      return;
    }

    if (rest === '/presence' && req.method === 'POST') {
      try {
        const body = await readBody(req, 256 * 1024);
        const peer = body.peer;
        if (!peer || !peer.actor) { json(res, 400, { error: 'bad presence' }); return; }
        state.presence.set(peer.actor, { peer, at: Date.now() });
        broadcast(id, peer.actor, { type: 'presence', peer });
        json(res, 200, { ok: true });
      } catch (err) {
        json(res, 400, { error: err.message });
      }
      return;
    }

    if (rest === '/presence' && req.method === 'GET') {
      json(res, 200, { peers: [...state.presence.values()].map(p => p.peer) });
      return;
    }

    json(res, 404, { error: 'not found' });
    return;
  }

  if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`\n  Snowline Studio`);
  console.log(`  local   http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  lan     ${u}`);
  console.log(`  data    ${DATA}\n`);
});

process.on('SIGINT', () => {
  for (const [id, state] of docs) {
    if (!state.ops.length) continue;
    try { fs.writeFileSync(docFile(id), JSON.stringify({ seq: state.seq, updatedAt: Date.now(), ops: state.ops })); }
    catch { /* noop */ }
  }
  process.exit(0);
});
