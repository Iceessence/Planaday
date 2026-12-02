// @vitest-environment node
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildFixtureServer as buildDayplanaServer } from './helpers/serverFixture';

it('streams a large FLAC response immediately, preserves Range semantics and expires access on device revocation', async () => {
  let releaseTail!: () => void;
  const finish = new Promise<void>(resolve => { releaseTail = resolve; });
  const totalBytes = 8 * 1024 * 1024;
  const upstream = createServer((request, response) => {
    const range = request.headers.range;
    if (range === 'bytes=4096-8191') {
      response.writeHead(206, {
        'Content-Type': 'audio/flac', 'Content-Range': `bytes 4096-8191/${totalBytes}`,
        'Content-Length': 4096, 'Accept-Ranges': 'bytes',
      }).end(Buffer.alloc(4096, 5));
      return;
    }
    response.writeHead(200, { 'Content-Type': 'audio/flac', 'Content-Length': totalBytes, 'Accept-Ranges': 'bytes' });
    response.write(Buffer.alloc(4096, 5));
    void finish.then(async () => {
      const block = Buffer.alloc(4096, 5);
      for (let offset = 4096; offset < totalBytes && !response.destroyed; offset += block.length) {
        if (!response.write(block)) {
          await new Promise<void>(resolve => {
            const ready = () => {
              response.off('drain', ready);
              response.off('close', ready);
              resolve();
            };
            response.once('drain', ready);
            response.once('close', ready);
          });
        }
      }
      response.end();
    });
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const addr = upstream.address();
  if (!addr || typeof addr === 'string') throw new Error('Missing upstream fixture port');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const dir = await mkdtemp(join(tmpdir(), 'planaday-media-test-'));
  const { app, setupCode } = await buildDayplanaServer({ dataDir: dir, navidromeOrigins: baseUrl, requireAuth: true });
  const appUrl = await app.listen({ host: '127.0.0.1', port: 0 });
  const post = (path: string, body: unknown, token?: string) => fetch(appUrl + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  try {
    const owner = await post('/api/auth/setup', { setupCode, ownerName: 'Fixture', passphrase: 'fixture owner password' }).then(r => r.json());
    const issue = (url: string) => post('/api/navidrome/ticket', {
      baseUrl: url, username: 'fixture', password: 'fixture', endpoint: 'stream', params: { id: 'sample' },
    }, owner.token);
    expect((await issue('http://127.0.0.1:1')).status).toBe(400);
    const ticket = await issue(baseUrl).then(r => r.json());
    const media = appUrl + ticket.urlPath;
    const seek = await fetch(media, { headers: { Range: 'bytes=4096-8191' } });
    expect(seek.status).toBe(206);
    expect(seek.headers.get('content-range')).toBe(`bytes 4096-8191/${totalBytes}`);
    expect((await seek.arrayBuffer()).byteLength).toBe(4096);

    const streaming = await fetch(media, { signal: AbortSignal.timeout(2000) });
    const reader = streaming.body!.getReader();
    const first = await reader.read();
    expect(first.value?.byteLength).toBe(4096);
    releaseTail();
    let received = first.value!.byteLength;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
    }
    expect(received).toBe(totalBytes);

    const secondDevice = await post('/api/auth/signin', { passphrase: 'fixture owner password', deviceId: 'second' }).then(r => r.json());
    const status = await fetch(appUrl + '/api/auth/status', { headers: { Authorization: `Bearer ${owner.token}` } }).then(r => r.json());
    expect((await post('/api/auth/revoke', { tokenId: status.principal.tokenId }, secondDevice.token)).status).toBe(200);
    expect((await fetch(media)).status).toBe(404);
  } finally {
    releaseTail();
    app.server.closeAllConnections();
    upstream.closeAllConnections();
    await app.close();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
