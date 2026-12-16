import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { WebSocket } from 'ws';

// Mirrors the env in README.md's `npm start` example.
describe('npm start entrypoint', () => {
  it('refuses to start without RELAY_TOKEN', async () => {
    const child = spawn('npx', ['tsx', 'src/relay.ts'], {
      env: { ...process.env, RELAY_TOKEN: '', RELAY_ALLOW: 'a:22' },
    });
    const code = await new Promise((r) => child.on('exit', r));
    expect(code).not.toBe(0);
  }, 30000);

  it('round-trips bytes through `npx tsx src/relay.ts`', async () => {
    const echo = createServer((s) => s.pipe(s));
    await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
    const echoPort = (echo.address() as { port: number }).port;
    // pick a free relay port
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const relayPort = (probe.address() as { port: number }).port;
    await new Promise((r) => probe.close(r));

    const child = spawn('npx', ['tsx', 'src/relay.ts'], {
      env: {
        ...process.env,
        RELAY_PORT: String(relayPort),
        RELAY_HOST: '127.0.0.1',
        RELAY_TOKEN: 'change-me',
        RELAY_ALLOW: `127.0.0.1:${echoPort}`,
      },
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.stderr.on('data', (d) => String(d).includes('listening') && resolve());
        child.on('exit', () => reject(new Error('relay exited early')));
      });
      const ws = new WebSocket(`ws://127.0.0.1:${relayPort}/ssh?host=127.0.0.1&port=${echoPort}`, [
        'herdr-relay',
        'token.change-me',
      ]);
      const reply = await new Promise<string>((resolve, reject) => {
        ws.on('open', () => ws.send(Buffer.from('ping-bytes')));
        ws.on('message', (d: Buffer) => resolve(d.toString()));
        ws.on('error', reject);
      });
      expect(reply).toBe('ping-bytes');
      ws.close();
    } finally {
      child.kill('SIGTERM');
      echo.close();
    }
  }, 60000);
});
