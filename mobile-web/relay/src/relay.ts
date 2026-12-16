import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import { connect, type Socket } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket, type RawData } from 'ws';

interface RelayBase {
  /** "host:port" targets; a function is evaluated per connection. */
  allow: string[] | (() => string[]);
  connectTimeoutMs: number;
  /** Where session-end log lines go. Defaults to stdout. */
  log?: (line: string) => void;
  pingIntervalMs?: number;
}

/** Shared-secret auth, or a custom check that replaces it. */
type RelayAuth =
  | { token: string; authorize?: (token: string) => boolean | Promise<boolean> }
  | { token?: string; authorize: (token: string) => boolean | Promise<boolean> };

/** Listen mode: the relay owns an HTTP server. */
export type RelayConfig = RelayBase &
  RelayAuth & {
    port: number;
    host: string;
    server?: undefined;
    path?: undefined;
  };

/** Mount mode: attach to an existing http.Server; the caller owns it. */
export type RelayMountConfig = RelayBase &
  RelayAuth & {
    server: HttpServer;
    /** Only upgrades whose pathname equals this are handled. */
    path: string;
  };

export interface RelayHandle {
  port: number;
  close(): Promise<void>;
}

export type CloseReason = 'refused' | 'timed out' | 'closed' | 'unreachable';

const PROTOCOL = 'herdr-relay';
const TOKEN_PREFIX = 'token.';
const HIGH_WATER = 1 << 20;
const LOW_WATER = 1 << 18;

export function configFromEnv(env: NodeJS.ProcessEnv): RelayConfig {
  const token = env.RELAY_TOKEN;
  if (!token) throw new Error('RELAY_TOKEN is required');
  const allow = (env.RELAY_ALLOW ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allow.length === 0) throw new Error('RELAY_ALLOW is required (comma-separated host:port)');
  return {
    port: Number(env.RELAY_PORT ?? 8022),
    host: env.RELAY_HOST ?? '127.0.0.1',
    token,
    allow,
    connectTimeoutMs: Number(env.RELAY_CONNECT_TIMEOUT_MS ?? 10000),
  };
}

function tokenOk(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    timingSafeEqual(b, b); // keep work roughly constant
    return false;
  }
  return timingSafeEqual(a, b);
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
  socket.destroy();
}

function mapError(err: NodeJS.ErrnoException): CloseReason {
  if (err.code === 'ECONNREFUSED') return 'refused';
  if (err.code === 'ETIMEDOUT') return 'timed out';
  return 'unreachable';
}

export async function startRelay(config: RelayConfig): Promise<RelayHandle>;
export async function startRelay(config: RelayMountConfig): Promise<RelayHandle>;
export async function startRelay(config: RelayConfig | RelayMountConfig): Promise<RelayHandle> {
  const mounted = config.server !== undefined;
  const relayPath = mounted ? config.path : '/ssh';
  const currentAllow = (): Set<string> => {
    const list = typeof config.allow === 'function' ? config.allow() : config.allow;
    return new Set(list.map((s) => s.toLowerCase()));
  };
  const log = config.log ?? ((l: string) => process.stdout.write(l + '\n'));
  const server: HttpServer =
    config.server ??
    createServer((_req, res) => {
      res.writeHead(404).end();
    });
  const wss = new WebSocketServer({
    noServer: true,
    // Select only our protocol; never echo the token subprotocol.
    handleProtocols: (protocols) => (protocols.has(PROTOCOL) ? PROTOCOL : false),
  });
  const alive = new WeakMap<WebSocket, boolean>();

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let url: URL;
    try {
      url = new URL(req.url ?? '', 'http://relay');
    } catch {
      if (mounted) return; // not ours to judge
      socket.on('error', () => {});
      return refuse(socket, 400, 'Bad Request');
    }
    if (url.pathname !== relayPath) {
      if (mounted) return; // leave it to other handlers
      socket.on('error', () => {});
      return refuse(socket, 400, 'Bad Request');
    }
    socket.on('error', () => {});
    void handle(req, socket, head, url);
  };

  async function handle(req: IncomingMessage, socket: Duplex, head: Buffer, url: URL) {
    const offered = String(req.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const tokenProto = offered.find((p) => p.startsWith(TOKEN_PREFIX));
    if (!tokenProto) return refuse(socket, 401, 'Unauthorized');
    const given = tokenProto.slice(TOKEN_PREFIX.length);
    let ok = false;
    try {
      if (config.authorize) ok = (await config.authorize(given)) === true;
      else ok = config.token !== undefined && tokenOk(given, config.token);
    } catch {
      ok = false;
    }
    if (!ok) return refuse(socket, 401, 'Unauthorized');
    if (socket.destroyed) return;
    if (!offered.includes(PROTOCOL)) return refuse(socket, 400, 'Bad Request');

    const host = url.searchParams.get('host') ?? '';
    const portStr = url.searchParams.get('port') ?? '';
    const port = Number(portStr);
    if (!host || !/^\d+$/.test(portStr) || port < 1 || port > 65535) {
      return refuse(socket, 400, 'Bad Request');
    }
    const target = `${host}:${port}`;
    let allowed: boolean;
    try {
      allowed = currentAllow().has(target.toLowerCase());
    } catch {
      allowed = false;
    }
    if (!allowed) return refuse(socket, 403, 'Forbidden');

    wss.handleUpgrade(req, socket, head, (ws) => pipe(ws, host, port, target));
  }

  server.on('upgrade', onUpgrade);

  function pipe(ws: WebSocket, host: string, port: number, target: string): void {
    const started = Date.now();
    let bytesUp = 0;
    let bytesDown = 0;
    let reason: string | undefined;
    let logged = false;
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    ws.on('error', () => {});

    const tcp: Socket = connect({ host, port });
    tcp.setNoDelay(true);
    tcp.setTimeout(config.connectTimeoutMs, () => {
      tcp.setTimeout(0);
      if (tcp.connecting) tcp.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    });
    tcp.once('connect', () => tcp.setTimeout(0));

    const finish = (r: string) => {
      reason ??= r;
      if (logged) return;
      logged = true;
      log(
        JSON.stringify({
          time: new Date(started).toISOString(),
          target,
          durationMs: Date.now() - started,
          bytesUp,
          bytesDown,
          closeReason: reason,
        }),
      );
    };

    // ws -> tcp (browser upstream)
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (!isBinary) return ws.close(1003, 'binary only');
      const buf = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data);
      bytesUp += buf.length;
      if (!tcp.write(buf)) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const raw = (ws as any)._socket as Duplex | undefined;
        raw?.pause();
        tcp.once('drain', () => raw?.resume());
      }
    });

    // tcp -> ws (downstream)
    tcp.on('data', (chunk: Buffer) => {
      bytesDown += chunk.length;
      if (ws.readyState !== ws.OPEN) return;
      ws.send(chunk, { binary: true }, () => {
        if (ws.bufferedAmount < LOW_WATER) tcp.resume();
      });
      if (ws.bufferedAmount > HIGH_WATER) tcp.pause();
    });

    tcp.on('error', (err: NodeJS.ErrnoException) => {
      const r = mapError(err);
      finish(r);
      if (ws.readyState === ws.OPEN) ws.close(1011, r);
    });
    tcp.on('close', () => {
      finish('closed');
      if (ws.readyState === ws.OPEN) ws.close(1000, 'closed');
    });
    ws.on('close', () => {
      finish('client closed');
      tcp.destroy();
    });
  }

  const pingMs = config.pingIntervalMs ?? 30000;
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, pingMs);
  timer.unref();

  if (!mounted) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, resolve);
    });
  }
  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    port: boundPort,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(timer);
        server.off('upgrade', onUpgrade);
        for (const ws of wss.clients) ws.terminate();
        wss.close();
        if (mounted) return resolve();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

async function main(): Promise<void> {
  const config = configFromEnv(process.env);
  const relay = await startRelay(config);
  process.stderr.write(`relay listening on ${config.host}:${relay.port}\n`);
  const stop = () => void relay.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
