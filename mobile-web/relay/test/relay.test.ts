import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createServer, type Server, type Socket } from 'node:net';
import { WebSocket } from 'ws';
import { startRelay } from '../src/relay.js';

const TOKEN = 'sekrit-token-123';

let echo: Server;
let echoPort: number;
let echoConns: number;
let echoSockets: Socket[];
let relay: { port: number; close(): Promise<void> };
let out: string[];

function listen(): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as { port: number }).port }),
    );
  });
}

beforeEach(async () => {
  echoConns = 0;
  echoSockets = [];
  const l = await listen();
  echo = l.server;
  echoPort = l.port;
  echo.on('connection', (s) => {
    echoConns++;
    echoSockets.push(s);
    s.on('error', () => {});
    s.pipe(s);
  });
  out = [];
  relay = await startRelay({
    port: 0,
    host: '127.0.0.1',
    token: TOKEN,
    allow: [`127.0.0.1:${echoPort}`],
    connectTimeoutMs: 2000,
    log: (l) => out.push(l),
  });
});

afterEach(async () => {
  await relay.close();
  for (const s of echoSockets) s.destroy();
  await new Promise((r) => echo.close(r));
});

function open(target: string, protocols: string[]): WebSocket {
  const [h, p] = target.split(':');
  return new WebSocket(`ws://127.0.0.1:${relay.port}/ssh?host=${h}&port=${p}`, protocols);
}

function rejection(ws: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('open', () => reject(new Error('should not open')));
    ws.on('error', () => {});
  });
}

function closed(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) =>
    ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
}

const okTarget = () => `127.0.0.1:${echoPort}`;
const goodProtocols = ['herdr-relay', `token.${TOKEN}`];

describe('relay', () => {
  it('passes bytes through unchanged in both directions', async () => {
    const ws = open(okTarget(), goodProtocols);
    await new Promise((r) => ws.on('open', r));
    expect(ws.protocol).toBe('herdr-relay');
    const got = new Promise<Buffer>((resolve) => {
      const parts: Buffer[] = [];
      let n = 0;
      ws.on('message', (d: Buffer) => {
        parts.push(d);
        n += d.length;
        if (n >= 11) resolve(Buffer.concat(parts));
      });
    });
    ws.send(Buffer.from('hello '));
    ws.send(Buffer.from('world'));
    expect((await got).toString()).toBe('hello world');
    ws.close();
  });

  it('keeps order and content for a 5 MB payload', async () => {
    const size = 5 * 1024 * 1024;
    const payload = Buffer.alloc(size);
    for (let i = 0; i < size; i++) payload[i] = (i * 31 + (i >> 8)) & 0xff;
    const ws = open(okTarget(), goodProtocols);
    await new Promise((r) => ws.on('open', r));
    const received = Buffer.alloc(size);
    let n = 0;
    const done = new Promise<void>((resolve) => {
      ws.on('message', (d: Buffer) => {
        d.copy(received, n);
        n += d.length;
        if (n >= size) resolve();
      });
    });
    const chunk = 16 * 1024;
    for (let off = 0; off < size; off += chunk) ws.send(payload.subarray(off, off + chunk));
    await done;
    expect(n).toBe(size);
    expect(received.equals(payload)).toBe(true);
    ws.close();
  }, 30000);

  it('rejects a wrong token with 401 and opens no TCP connection', async () => {
    const status = await rejection(open(okTarget(), ['herdr-relay', 'token.nope']));
    expect(status).toBe(401);
    await new Promise((r) => setTimeout(r, 50));
    expect(echoConns).toBe(0);
  });

  it('rejects a missing token with 401', async () => {
    const status = await rejection(open(okTarget(), ['herdr-relay']));
    expect(status).toBe(401);
    expect(echoConns).toBe(0);
  });

  it('rejects a target not on the allow list with 403 and no TCP connection', async () => {
    const status = await rejection(open(`127.0.0.1:${echoPort + 1}`, goodProtocols));
    expect(status).toBe(403);
    const status2 = await rejection(open(`localhost:${echoPort}`, goodProtocols));
    expect(status2).toBe(403);
    expect(echoConns).toBe(0);
  });

  it('rejects bad path and params with 400', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${relay.port}/other`, goodProtocols);
    expect(await rejection(ws)).toBe(400);
    const ws2 = new WebSocket(`ws://127.0.0.1:${relay.port}/ssh?host=x`, goodProtocols);
    expect(await rejection(ws2)).toBe(400);
  });

  it('closes with reason "refused" when nothing listens on an allowed port', async () => {
    const l = await listen();
    const deadPort = l.port;
    await new Promise((r) => l.server.close(r));
    await relay.close();
    relay = await startRelay({
      port: 0,
      host: '127.0.0.1',
      token: TOKEN,
      allow: [`127.0.0.1:${deadPort}`],
      connectTimeoutMs: 2000,
      log: (x) => out.push(x),
    });
    const ws = open(`127.0.0.1:${deadPort}`, goodProtocols);
    ws.on('error', () => {});
    const c = await closed(ws);
    expect(c.reason).toBe('refused');
    expect(c.code).toBe(1011);
  });

  it('closes with reason "closed" when the target closes its side', async () => {
    const ws = open(okTarget(), goodProtocols);
    await new Promise((r) => ws.on('open', r));
    ws.send(Buffer.from('x'));
    await new Promise((r) => ws.once('message', r));
    echoSockets[0].end();
    const c = await closed(ws);
    expect(c.reason).toBe('closed');
  });

  it('selects herdr-relay, never echoes the token, and logs no secrets', async () => {
    const spy = vi.spyOn(process.stdout, 'write');
    const ws = open(okTarget(), goodProtocols);
    await new Promise((r) => ws.on('open', r));
    expect(ws.protocol).toBe('herdr-relay');
    ws.send(Buffer.from('PAYLOAD-MARKER'));
    await new Promise((r) => ws.once('message', r));
    ws.close();
    await new Promise((r) => ws.on('close', r));
    await vi.waitFor(() => expect(out.length).toBe(1));
    const written = spy.mock.calls.map((c) => String(c[0])).join('');
    spy.mockRestore();
    const line = out.join('\n');
    const rec = JSON.parse(line);
    expect(Object.keys(rec).sort()).toEqual(
      ['bytesDown', 'bytesUp', 'closeReason', 'durationMs', 'target', 'time'].sort(),
    );
    expect(rec.target).toBe(okTarget());
    expect(rec.bytesUp).toBe(14);
    for (const text of [line, written]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain('PAYLOAD-MARKER');
    }
  });

  it('writes the session log to stdout by default without the token', async () => {
    await relay.close();
    const spy = vi.spyOn(process.stdout, 'write');
    relay = await startRelay({
      port: 0,
      host: '127.0.0.1',
      token: TOKEN,
      allow: [okTarget()],
      connectTimeoutMs: 2000,
    });
    const ws = open(okTarget(), goodProtocols);
    await new Promise((r) => ws.on('open', r));
    ws.close();
    await new Promise((r) => ws.on('close', r));
    await vi.waitFor(() =>
      expect(spy.mock.calls.some((c) => String(c[0]).includes('"target"'))).toBe(true),
    );
    const written = spy.mock.calls.map((c) => String(c[0])).join('');
    spy.mockRestore();
    expect(written).not.toContain(TOKEN);
  });
});
