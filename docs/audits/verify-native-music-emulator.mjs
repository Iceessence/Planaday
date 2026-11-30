import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [adbPath, device, output] = process.argv.slice(2);
const packageName = 'com.dayplana.planner';
const scope = 'music_emulator_fixture';
const adb = (...args) => execFileSync(adbPath, ['-s', device, ...args], { encoding: 'utf8' }).trim();
assert.ok(device.startsWith('emulator-'), 'This test force-stops a disposable emulator installation.');
await mkdir(output, { recursive: true });

const sampleRate = 8000;
const wav = Buffer.alloc(44 + sampleRate * 2 * 24);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sampleRate, 24);
wav.writeUInt32LE(sampleRate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < (wav.length - 44) / 2; i++) {
  wav.writeInt16LE(Math.round(600 * Math.sin(i * Math.PI * 2 * 220 / sampleRate)), 44 + i * 2);
}

const server = createServer((request, response) => {
  const range = request.headers.range?.match(/^bytes=(\d+)-$/);
  const start = range ? Number(range[1]) : 0;
  if (start >= wav.length) {
    response.writeHead(416, { 'Content-Range': `bytes */${wav.length}` }).end();
    return;
  }
  const headers = { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': wav.length - start };
  if (range) headers['Content-Range'] = `bytes ${start}-${wav.length - 1}/${wav.length}`;
  response.writeHead(range ? 206 : 200, headers).end(wav.subarray(start));
});
await new Promise(resolve => server.listen(18655, '127.0.0.1', resolve));
adb('reverse', 'tcp:18655', 'tcp:18655');

async function attach() {
  adb('shell', 'am', 'start', '-n', `${packageName}/.MainActivity`);
  let lastError;
  for (let i = 0; i < 20; i++) {
    try {
      const pid = adb('shell', 'pidof', packageName);
      adb('forward', 'tcp:9331', `localabstract:webview_devtools_remote_${pid}`);
      const tabs = await fetch('http://127.0.0.1:9331/json/list').then(response => response.json());
      const tab = tabs.find(target => target.type === 'page' && target.url.startsWith('http://localhost'));
      if (!tab) throw new Error('Waiting for the Planaday page');
      return tab.webSocketDebuggerUrl;
    } catch (error) {
      lastError = error;
      await delay(300);
    }
  }
  throw new Error('Could not connect to the debug WebView.', { cause: lastError });
}

let connection;
const evaluate = expression => new Promise((resolve, reject) => {
  const socket = new WebSocket(connection);
  const timeout = setTimeout(() => { socket.close(); reject(new Error('WebView evaluation timed out')); }, 8000);
  socket.addEventListener('open', () => socket.send(JSON.stringify({
    id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true },
  })));
  socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Could not open the WebView debugger')); });
  socket.addEventListener('message', ({ data }) => {
    const response = JSON.parse(data);
    if (response.id !== 1) return;
    clearTimeout(timeout);
    socket.close();
    if (response.error || response.result?.exceptionDetails) {
      reject(new Error(JSON.stringify(response.error || response.result.exceptionDetails)));
    } else resolve(response.result.result.value);
  });
});
const call = (method, options = {}) => evaluate(`window.Capacitor.Plugins.PlanadayMedia[${JSON.stringify(method)}](${JSON.stringify(options)})`);
const read = (profileScope = scope) => call('readPlaybackJournal', { profileScope }).then(value => value.events);
const results = { platform: adb('shell', 'getprop', 'ro.build.version.release'), checks: [] };
const until = async (predicate, label) => {
  for (let trial = 0; trial < 40; trial++) {
    const result = await predicate();
    if (result) return result;
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${label}.`);
};

try {
  connection = await attach();
  await until(() => evaluate('Boolean(window.Capacitor?.Plugins?.PlanadayMedia?.getState)').catch(() => false), 'Capacitor bridge');
  const prior = await read();
  if (prior.length) await call('acknowledgePlaybackJournal', { profileScope: scope, ids: prior.map(event => event.id) });
  const item = {
    id: 'duplicate_track', serverId: 'fixture_server', profileScope: scope, uri: 'http://127.0.0.1:18655/sample.wav',
    title: 'Synthetic WAV', artist: 'Planaday Test', album: 'Media3 Test', durationSec: 24,
  };
  await call('setQueue', { items: [{ ...item, queueIndex: 610 }, { ...item, queueIndex: 611 }],
    startIndex: 0, startPositionMs: 420, autoPlay: true });
  const initial = await until(async () => {
    const state = await call('getState');
    return state.playing && state.sessionId ? state : null;
  }, 'native rendering');
  assert.equal(initial.queueIndex, 610);
  assert.ok(initial.positionMs >= 400 && initial.positionMs < 1000, String(initial.positionMs));
  await delay(1600);
  await call('seekTo', { positionMs: 8000 });
  const afterSeek = await until(async () => {
    const state = await call('getState');
    return state.playing && state.positionMs >= 8900 ? state : null;
  }, 'playback after the seek');
  assert.equal(afterSeek.sessionId, initial.sessionId);
  adb('shell', 'cmd', 'media_session', 'dispatch', 'pause');
  const paused = await until(async () => {
    const state = await call('getState');
    return !state.playing ? state : null;
  }, 'Android system media pause');
  await delay(600);
  const stillPaused = await call('getState');
  assert.equal(stillPaused.playing, false);
  assert.ok(Math.abs(stillPaused.positionMs - paused.positionMs) < 100);
  await call('next');
  await until(async () => (await call('getState')).queueIndex === 611, 'next duplicate queue entry');
  const saved = await until(async () => (await read()).find(event => event.id === initial.sessionId), 'finished playback journal row');
  assert.ok(saved.segments.length >= 2, JSON.stringify(saved.segments));
  assert.ok(saved.segments[0][1] < 4 && saved.segments[1][0] >= 7.9, JSON.stringify(saved.segments));
  assert.ok(saved.listenedSec < 6, String(saved.listenedSec));
  assert.ok((await read()).some(event => event.id === saved.id));
  assert.equal((await read('another_emulator_profile')).length, 0);
  await call('acknowledgePlaybackJournal', { profileScope: 'another_emulator_profile', ids: [saved.id] });
  assert.ok((await read()).some(event => event.id === saved.id));
  await call('acknowledgePlaybackJournal', { profileScope: scope, ids: [saved.id] });
  assert.ok(!(await read()).some(event => event.id === saved.id));
  results.checks.push({ workflow: 'Live Media3 rendering, seek gap, pause, duplicate track IDs, scoped peek and acknowledgement',
    queueIndex: 610, segments: saved.segments, listenedSec: saved.listenedSec });

  adb('shell', 'cmd', 'media_session', 'dispatch', 'play');
  const checkpoint = await until(async () => {
    const state = await call('getState');
    return state.playing && state.listenedSec > 1 ? state : null;
  }, 'durable playback checkpoint');
  adb('shell', 'am', 'force-stop', packageName);
  connection = await attach();
  await until(() => evaluate('Boolean(window.Capacitor?.Plugins?.PlanadayMedia?.getState)').catch(() => false), 'restarted Capacitor bridge');
  const recovered = await until(async () => (await read()).find(event => event.id === checkpoint.sessionId), 'interrupted journal recovery');
  assert.equal(recovered.interrupted, true);
  assert.ok(recovered.segments.length >= 1);
  await call('acknowledgePlaybackJournal', { profileScope: scope, ids: [recovered.id] });
  results.checks.push({ workflow: 'Force-stopped Android process and recovered the same native session ID',
    listenedSec: recovered.listenedSec, interrupted: recovered.interrupted });

  const vault = await evaluate(`(${async () => {
    const plugin = window.Capacitor.Plugins.PlanadaySecureVault;
    const accountA = { scope: 'dayplana-v2.account.fixture.alice', name: 'fixture_token' };
    const accountB = { ...accountA, scope: 'dayplana-v2.account.fixture.bob' };
    await plugin.writeSecret({ ...accountA, value: 'alice-fixture' });
    const alice = await plugin.readSecret(accountA);
    const bob = await plugin.readSecret(accountB);
    await plugin.writeSecret({ ...accountA, value: '' });
    const deleted = await plugin.readSecret(accountA);
    return { alice: alice.value === 'alice-fixture', bob: bob.found, deleted: deleted.value === '' };
  }})()`);
  assert.deepEqual(vault, { alice: true, bob: false, deleted: true });
  results.checks.push({ workflow: 'Android Keystore round trip, account namespaces and credential deletion' });

  const downloadOptions = { profileScope: scope, trackId: 'offline_emulator', ext: 'wav', url: item.uri, maxStorageBytes: 4_000_000 };
  const offline = (method, options) => evaluate(`window.Capacitor.Plugins.PlanadayOfflineMusic[${JSON.stringify(method)}](${JSON.stringify(options)})`);
  const downloaded = await offline('downloadTrack', downloadOptions);
  assert.ok(downloaded.ok && downloaded.fileUri.startsWith('file:') && downloaded.sizeBytes === wav.length);
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable');
  adb('reverse', '--remove', 'tcp:18655');
  try {
    await call('setRepeatMode', { mode: 'one' });
    await call('setQueue', { items: [{ ...item, queueIndex: 0, offline: true, uri: downloaded.fileUri }],
      startIndex: 0, startPositionMs: 22_500, autoPlay: true });
    const lastSeconds = await until(async () => {
      const state = await call('getState');
      return state.playing && state.offline && state.positionMs >= 22_500 ? state : null;
    }, 'offline file playback in airplane mode');
    const replay = await until(async () => {
      const state = await call('getState');
      return state.playing && state.sessionId !== lastSeconds.sessionId && state.positionMs >= 700 ? state : null;
    }, 'repeat-one session');
    await call('stop');
    const rows = await until(async () => {
      const events = await read();
      return events.some(event => event.id === replay.sessionId) ? events : null;
    }, 'repeat-one journal after stopping');
    assert.ok(rows.some(event => event.id === lastSeconds.sessionId && event.completed && event.offline));
    assert.ok(rows.some(event => event.id === replay.sessionId && event.isRepeat && event.offline));
    await call('acknowledgePlaybackJournal', { profileScope: scope, ids: rows.map(event => event.id) });
    results.checks.push({ workflow: 'Downloaded a synthetic WAV, played it in airplane mode and measured separate repeat-one sessions',
      downloadedBytes: downloaded.sizeBytes });
  } finally {
    adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable');
    adb('reverse', 'tcp:18655', 'tcp:18655');
    await offline('removeDownload', downloadOptions);
  }
} finally {
  await writeFile(join(output, 'native-music-results.json'), JSON.stringify(results, null, 2) + '\n');
  adb('reverse', '--remove', 'tcp:18655');
  adb('forward', '--remove', 'tcp:9331');
  server.closeAllConnections();
  server.close();
}
