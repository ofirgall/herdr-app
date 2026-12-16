import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer, type Server, type Socket } from 'node:net';
import { createServer as createHttp, type Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { startRelay, type RelayConfig, type RelayHandle } from '../src/relay.js';

let echo: Server;
let echoPort: number;
let echoConns: number;
let echoSockets: Socket[];
let handles: RelayHandle[];
let https: HttpServer[];

beforeEach(async () => {
  echoConns = 0;
  echoSockets = [];
  handles = [];
  https = [];
  echo = createServer((s) => {
    echoConns++;
    echoSockets.push(s);
    s.on('error', () => {});
    s.pipe(s);
  });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  echoPort = (echo.address() as { port: number }).port;
});

afterEach(async () => {
  for (const h of handles) await h.close();
  for (const s of https) await new Promise((r) => (s.closeAllConnections(), s.close(r)));
  for (const s of echoSockets) s.destroy();
  await new Promise((r) => echo.close(r));
});

const target = () => `127.0.0.1:${echoPort}`;
const q = () => `host=127.0.0.1&port=${echoPort}`;

function rejection(ws: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('open', () => reject(new Error('should not open')));
    ws.on('error', () => {});
  });
}

async function roundTrip(ws: WebSocket, msg = 'hello'): Promise<string> {
  return new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(Buffer.from(msg)));
    ws.on('message', (d: Buffer) => resolve(d.toString()));
    ws.on('error', reject);
  });
}

async function start(cfg: Record<string, unknown>): Promise<RelayHandle> {
  const h = await startRelay({
    port: 0,
    host: '127.0.0.1',
    allow: [target()],
    connectTimeoutMs: 2000,
    log: () => {},
    ...cfg,
  } as unknown as RelayConfig);
  handles.push(h);
  return h;
}

describe('authorize hook', () => {
  it('rejects a revoked token with 401 and no TCP connection; accepts others', async () => {
    const seen: string[] = [];
    const r = await start({
      authorize: (t: string) => (seen.push(t), t !== 'revoked'),
    });
    const bad = new WebSocket(`ws://127.0.0.1:${r.port}/ssh?${q()}`, ['herdr-relay', 'token.revoked']);
    expect(await rejection(bad)).toBe(401);
    expect(echoConns).toBe(0);
    const good = new WebSocket(`ws://127.0.0.1:${r.port}/ssh?${q()}`, ['herdr-relay', 'token.fine']);
    expect(await roundTrip(good)).toBe('hello');
    expect(seen).toEqual(['revoked', 'fine']);
    good.close();
  });

  it('awaits an async authorize before connecting', async () => {
    const r = await start({
      authorize: async (t: string) => {
        await new Promise((res) => setTimeout(res, 50));
        return t === 'ok';
      },
    });
    const good = new WebSocket(`ws://127.0.0.1:${r.port}/ssh?${q()}`, ['herdr-relay', 'token.ok']);
    expect(await roundTrip(good, 'async')).toBe('async');
    good.close();
    const bad = new WebSocket(`ws://127.0.0.1:${r.port}/ssh?${q()}`, ['herdr-relay', 'token.no']);
    expect(await rejection(bad)).toBe(401);
    expect(echoConns).toBe(1);
  });

  it('gives 401 without calling authorize when the token is missing, and when authorize throws', async () => {
    let calls = 0;
    const r = await start({
      authorize: (t: string) => {
        calls++;
        if (t === 'boom') throw new Error('secret detail');
        return true;
      },
    });
    const none = new WebSocket(`ws://127.0.0.1:${r.port}/ssh?${q()}`, ['herdr-relay']);
    expect(await rejection(none)).toBe(401);
    expect(calls).toBe(0);
    const boom = new WebSocket(`ws://127.0.0.1:${r.port}/ssh?${q()}`, ['herdr-relay', 'token.boom']);
    expect(await rejection(boom)).toBe(401);
    expect(echoConns).toBe(0);
  });
});

describe('function-valued allow', () => {
  it('applies a removal to the next connection only', async () => {
    let list = [target()];
    const r = await start({ token: 't', allow: () => list });
    const url = `ws://127.0.0.1:${r.port}/ssh?${q()}`;
    const first = new WebSocket(url, ['herdr-relay', 'token.t']);
    expect(await roundTrip(first, 'one')).toBe('one');
    list = [];
    const second = new WebSocket(url, ['herdr-relay', 'token.t']);
    expect(await rejection(second)).toBe(403);
    expect(echoConns).toBe(1);
    // the existing session keeps working
    const again = new Promise<string>((res) => first.once('message', (d: Buffer) => res(d.toString())));
    first.send(Buffer.from('two'));
    expect(await again).toBe('two');
    first.close();
  });
});

describe('mount mode', () => {
  it('pipes at /ssh, leaves GET and other upgrades alone, and close() keeps the server up', async () => {
    const server = createHttp((req, res) => {
      if (req.url === '/hello') return void res.writeHead(200).end('world');
      res.writeHead(404).end();
    });
    https.push(server);
    const other = new WebSocketServer({ noServer: true });
    other.on('connection', (ws) => ws.on('message', (d) => ws.send(`other:${d}`)));
    const upgraded: import('node:stream').Duplex[] = [];
    server.on('upgrade', (req, socket, head) => {
      upgraded.push(socket);
      if (req.url === '/other') other.handleUpgrade(req, socket, head, (ws) => other.emit('connection', ws, req));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;

    const relay = await startRelay({
      server,
      path: '/ssh',
      token: 't',
      allow: [target()],
      connectTimeoutMs: 2000,
      log: () => {},
    });
    handles.push(relay);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ssh?${q()}`, ['herdr-relay', 'token.t']);
    expect(await roundTrip(ws, 'mounted')).toBe('mounted');

    expect(await (await fetch(`http://127.0.0.1:${port}/hello`)).text()).toBe('world');

    const o = new WebSocket(`ws://127.0.0.1:${port}/other`);
    const otherReply = await new Promise<string>((res, rej) => {
      o.on('open', () => o.send('x'));
      o.on('message', (d) => res(d.toString()));
      o.on('error', rej);
    });
    expect(otherReply).toBe('other:x');
    o.terminate();

    for (const c of other.clients) c.terminate();
    await relay.close();
    handles.pop();
    expect(server.listening).toBe(true);
    expect(await (await fetch(`http://127.0.0.1:${port}/hello`)).text()).toBe('world');
    // handler detached: the relay no longer answers /ssh (nobody else does either)
    const after = new WebSocket(`ws://127.0.0.1:${port}/ssh?${q()}`, ['herdr-relay', 'token.t']);
    after.on('error', () => {});
    await new Promise((res) => setTimeout(res, 200));
    expect(after.readyState).not.toBe(WebSocket.OPEN);
    after.terminate();
    for (const u of upgraded) u.destroy();
    expect(echoConns).toBe(1);
  });
});
