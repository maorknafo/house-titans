// Local stand-in for Supabase (RPC + Realtime broadcast) that also serves dist/. For tests only.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import pg from 'pg';
import { WebSocketServer } from 'ws';
const port = Number(process.env.PORT ?? 4180);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const listener = new pg.Client({ connectionString: process.env.DATABASE_URL });
await listener.connect();
await listener.query('listen rt');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname.startsWith('/rest/v1/rpc/')) {
    // As far as a real server: LAG=300 is a round trip across the world.
    if (process.env.LAG) await new Promise((r) => setTimeout(r, Number(process.env.LAG)));
    let body = '';
    // A browser may close in the middle of a request.
    try {
      for await (const c of req) body += c;
    } catch {
      return;
    }
    const args = Object.entries(JSON.parse(body || '{}'));
    const fn = pathname.slice(13);
    if (!/^[a-z_]+$/.test(fn) || args.some(([k]) => !/^[a-z_]+$/.test(k))) return res.writeHead(400).end();
    const client = await pool.connect();
    try {
      await client.query('begin; set local role anon');
      const r = await client.query(`select public.${fn}(${args.map(([k], i) => `${k} => $${i + 1}`)}) as out`, args.map(([, v]) => v));
      await client.query('commit');
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r.rows[0].out || null));
    } catch (e) {
      await client.query('rollback');
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ code: e.code, message: e.message }));
    } finally {
      client.release();
    }
    return;
  }
  const file = normalize(pathname === '/' ? '/index.html' : pathname);
  try {
    const body = await readFile(join('dist', file));
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
  ws.topics = new Map();
  ws.on('message', (m) => {
    const [join, ref, topic, event] = JSON.parse(m);
    if (event === 'phx_join') ws.topics.set(topic, join);
    if (event === 'phx_leave') ws.topics.delete(topic);
    ws.send(JSON.stringify([join, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
  });
});
listener.on('notification', ({ payload }) => {
  const m = JSON.parse(payload);
  const topic = `realtime:${m.topic}`;
  for (const ws of wss.clients)
    if (ws.topics.has(topic)) ws.send(JSON.stringify([ws.topics.get(topic), null, topic, 'broadcast', { type: 'broadcast', event: m.event, payload: m.payload }]));
});
server.listen(port, () => console.log('test server', port));
