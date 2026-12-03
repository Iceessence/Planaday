// Isolated acceptance test for a Planaday server image. Runs on a disposable Docker host (the Docker workflow).
// It starts the checked-in Dockge Compose file on fixture storage, upgrades from each previous image, rolls back, and
// restores backups. Usage: node scripts/verify-server-image.mjs <candidate> <expected-version> <previous-image...>
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [candidate, expectedVersion, ...previous] = process.argv.slice(2);
if (!candidate || !expectedVersion) throw new Error('Pass the candidate image and expected version.');
if (!process.env.CI && process.env.PLANADAY_DISPOSABLE_DOCKER !== 'yes') {
  throw new Error('This test uses the container name and port of a real stack. Run it on a disposable Docker host only.');
}

const root = path.resolve(import.meta.dirname, '..');
const compose = path.join(root, 'docs/deployment/dockge.compose.yml');
const base = 'http://127.0.0.1:3000';
const results = [];
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });
const docker = (...args) => run('docker', args);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(name, ok, detail = '') {
  results.push([name, Boolean(ok)]);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) process.exitCode = 1;
}

function createStorage(label) {
  const volume = `planaday-verify-${label}-${crypto.randomBytes(4).toString('hex')}`;
  const blobs = fs.mkdtempSync(path.join(os.tmpdir(), `planaday-verify-${label}-`));
  docker('volume', 'create', volume);
  // Same ownership the deployment guide asks for.
  docker('run', '--rm', '--user', '0:0', '--entrypoint', 'sh', '-v', `${volume}:/data`, '-v', `${blobs}:/blobs`, candidate,
    '-c', 'chown -R 3000:3000 /data /blobs');
  return { volume, blobs };
}

function up(image, storage) {
  run('docker', ['compose', '-p', 'planaday-verify', '-f', compose, 'up', '-d', '--force-recreate'], {
    env: { ...process.env, PLANADAY_IMAGE: image, PLANADAY_DB_VOLUME: storage.volume, PLANADAY_BLOBS_DIR: storage.blobs },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

function down() {
  try { run('docker', ['rm', '-f', 'dayplana'], { stdio: 'ignore' }); } catch { /* nothing running */ }
}

async function health() {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return await response.json();
    } catch { /* starting */ }
    await sleep(1000);
  }
  throw new Error('The disposable server did not become healthy. Inspect its local container logs for startup details.');
}

async function containerHealthy() {
  for (let i = 0; i < 60; i++) {
    const state = docker('inspect', 'dayplana', '--format', '{{.State.Health.Status}}').trim();
    if (state === 'healthy') return true;
    if (state === 'unhealthy') return false;
    await sleep(1500);
  }
  return false;
}

async function api(method, url, { token, body, headers = {}, raw } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(raw ? {} : body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, data: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
}

const deviceId = 'verify-device';
const record = (id, title, extra = {}) => {
  const now = new Date().toISOString();
  return { id, workspaceId: 'ws_personal', type: 'note', title, status: 'active', createdAt: now, updatedAt: now, deletedAt: null,
    tags: [], links: [], priority: 'none', rev: 1, deviceId, payload: { content: `${title} body 🌿` }, ...extra };
};
const push = (token, ...records) => api('POST', '/api/sync/push', { token, body: { deviceId, operations: records.map(item => ({
  opId: crypto.randomUUID(), recordId: item.id, operation: 'upsert', record: item, baseRev: item.rev - 1, createdAt: item.updatedAt, attempts: 0 })) } });
const pull = async token => {
  const { data } = await api('GET', '/api/sync/pull?since=0', { token });
  return new Map((data.records ?? []).map(item => [item.id, item]));
};

const blob = Buffer.from(Array.from({ length: 40_000 }, (_, i) => (i * 31) % 256));
const blobHash = crypto.createHash('sha256').update(blob).digest('hex');

// Minimal valid synthetic 1x1 PNG for Prompt 1.7 manual artwork sync & attachment ACL verification
const artworkPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const artworkHash = crypto.createHash('sha256').update(artworkPng).digest('hex');
const artworkRecordId = 'artov_verify_album_1';
const buildArtworkRecord = (rev = 1) =>
  record(artworkRecordId, 'Album Cover: Synthetic Fixture', {
    type: 'music_artwork_override',
    rev,
    payload: {
      logicalLibraryId: 'lib_verify_fixture',
      profileScope: 'default',
      targetScope: 'album',
      targetId: 'album_id:al_verify_1',
      albumId: 'al_verify_1',
      albumName: 'Synthetic Fixture Album',
      artistName: 'Fixture Artist',
      state: 'active',
      blobHash: artworkHash,
      mimeType: 'image/png',
      width: 1,
      height: 1,
      sizeBytes: artworkPng.length,
      revision: `manual:${rev}:${artworkHash.slice(0, 12)}`,
      overrideChangedAtMs: Date.now(),
    },
  });

async function seedManualArtwork(token) {
  const putRes = await api('PUT', `/api/blobs/${artworkHash}`, {
    token,
    raw: artworkPng,
    headers: { 'Content-Type': 'image/png', 'x-blob-name': 'cover.png', 'x-workspace-id': 'ws_personal' },
  });
  const pushRes = await push(token, buildArtworkRecord(1));
  return putRes.status === 200 && pushRes.status === 200;
}

async function verifyManualArtwork(label, token, unauthorizedToken = null) {
  const records = await pull(token);
  const ov = records.get(artworkRecordId);
  check(`${label}: manual artwork override synced`, ov?.type === 'music_artwork_override' && ov?.payload?.blobHash === artworkHash);
  const artGet = await api('GET', `/api/blobs/${artworkHash}`, { token });
  check(`${label}: authorized manual artwork bytes match`, artGet.status === 200 && Buffer.isBuffer(artGet.data) && crypto.createHash('sha256').update(artGet.data).digest('hex') === artworkHash);
  if (unauthorizedToken) {
    const deniedBlob = await api('GET', `/api/blobs/${artworkHash}`, { token: unauthorizedToken });
    check(`${label}: unauthorized user refused artwork blob`, deniedBlob.status === 403, `HTTP ${deniedBlob.status}`);
    const otherRecords = await pull(unauthorizedToken);
    check(`${label}: unauthorized user cannot pull manual artwork override`, !otherRecords.has(artworkRecordId));
  }
}

// Prompt 1.8 (MUSIC-SYNC-001): account music history and exact ratings on the server.
async function musicIdentity(token) {
  const info = await api('GET', '/api/music/sync/info', { token });
  const status = await api('GET', '/api/auth/status', { token });
  const userId = status.data?.principal?.userId;
  if (info.status !== 200 || !userId) return null;
  const scope = `u_${info.data.serverId}_${userId}_primary`.replace(/[^a-zA-Z0-9_-]/g, '_');
  return { userId, scope, workspaceId: info.data.privateWorkspaceId, protocol: info.data.musicSyncProtocol };
}

async function seedMusicHistory(label, token) {
  const who = await musicIdentity(token);
  check(`${label}: music sync endpoint available`, who?.protocol === 1, JSON.stringify(who?.protocol));
  if (!who) return null;
  const now = new Date().toISOString();
  const common = { workspaceId: who.workspaceId, status: 'active', createdAt: now, updatedAt: now, deletedAt: null, tags: [], links: [], rev: 1, deviceId, ownerUserId: who.userId };
  const listen = { ...common, id: `mlis_${who.userId}_verifylisten0001`, type: 'music_listen', title: 'Fixture Song', payload: {
    schema: 1, eventId: 'verify_event_1', profileScope: who.scope, logicalLibraryId: 'lib_verify_fixture', trackId: 'tr_verify_1', title: 'Fixture Song',
    artist: 'Fixture Artist', album: 'Synthetic Fixture Album', durationSec: 240, listenedSec: 200, uniqueCoveredSec: 200, uniqueCoveragePct: 83.3,
    outcome: 'completed', qualifiedPlay: true, completedPlay: true, skipped: false, earlySkip: false, lateSkip: false, isRepeat: false, offline: true,
    startedAt: now, endedAt: now, source: 'planaday_web', originDeviceId: deviceId, attribution: 'installation', originPlatform: 'web' } };
  const rating = { ...common, id: `mrat_${who.userId}_verifyrating0001`, type: 'music_rating', title: 'Fixture Song', payload: {
    schema: 1, scope: 'shared', profileScope: who.scope, logicalLibraryId: 'lib_verify_fixture', trackId: 'tr_verify_1', halfStars: 17,
    changedAtMs: Date.now(), changedByDeviceId: deviceId, history: [{ halfStars: 17, ratedAt: now, source: 'planaday', deviceId }] } };
  const res = await push(token, listen, rating);
  check(`${label}: music history and rating accepted`, res.status === 200, `HTTP ${res.status}`);
  return who;
}

async function verifyMusicHistory(label, token, unauthorizedToken = null) {
  const who = await musicIdentity(token);
  if (!who) {
    check(`${label}: music sync endpoint available`, false);
    return;
  }
  const { data } = await api('GET', '/api/music/sync/pull?since=0&limit=500', { token });
  const records = new Map((data.records ?? []).map(item => [item.id, item]));
  const listen = records.get(`mlis_${who.userId}_verifylisten0001`);
  const rating = records.get(`mrat_${who.userId}_verifyrating0001`);
  check(`${label}: music listen kept with attribution`, listen?.payload?.originDeviceId === deviceId && listen?.payload?.attribution === 'installation');
  check(`${label}: exact 8.5/10 rating kept`, rating?.payload?.halfStars === 17);
  const general = await pull(token);
  check(`${label}: planner pull excludes music history`, ![...general.values()].some(item => item.type === 'music_listen' || item.type === 'music_rating'));
  if (unauthorizedToken) {
    const other = await api('GET', '/api/music/sync/pull?since=0&limit=500', { token: unauthorizedToken });
    check(`${label}: other account receives no music history`, other.status === 200 && (other.data.records ?? []).length === 0);
  }
}

async function seed(image, storage) {
  up(image, storage);
  const state = await health();
  const auth = await api('GET', '/api/auth/status');
  let setupCode;
  if (auth.data.setupCodeRequired) {
    const logs = docker('logs', 'dayplana');
    setupCode = logs.match(/^Planaday first-owner setup code: ([A-Za-z0-9_-]+)$/m)?.[1];
    if (!setupCode) throw new Error('The disposable server did not issue an owner setup code.');
    check('new install: requires owner setup code', (await api('POST', '/api/auth/setup', {
      body: { passphrase: 'fixture-passphrase-1', deviceId },
    })).status === 403);
  }
  const setup = await api('POST', '/api/auth/setup', { body: { setupCode, ownerName: 'Fixture', passphrase: 'fixture-passphrase-1', deviceId, deviceLabel: 'Fixture' } });
  if (!setup.data.token) throw new Error(`Owner setup failed: ${JSON.stringify(setup.data)}`);
  const token = setup.data.token;
  await push(token, record('verify_note', 'Seed note'), record('verify_attachment', 'Seed attachment', { payload: { content: 'x', blobHash, attachments: [{ hash: blobHash }] } }),
    record('verify_alarm', 'Seed alarm', { type: 'alarm', payload: { time: '07:00', enabled: true, scheduleType: 'recurring', repeatDays: [1] } }));
  await api('PUT', `/api/blobs/${blobHash}`, { token, raw: blob, headers: { 'Content-Type': 'image/png', 'x-blob-name': 'fixture.png' } });
  return { token, state };
}

async function verifyData(label, token, identity) {
  const state = await health();
  check(`${label}: server identity and sync epoch`, state.serverId === identity.serverId && state.syncEpoch === identity.syncEpoch);
  check(`${label}: sync protocol`, state.syncProtocolVersion === identity.syncProtocolVersion, String(state.syncProtocolVersion));
  check(`${label}: authentication stays on`, state.authEnabled === true && state.setupRequired === false);
  check(`${label}: anonymous sync is refused`, (await api('GET', '/api/sync/pull?since=0')).status === 401);
  check(`${label}: existing session still works`, (await api('GET', '/api/auth/status', { token })).data.authenticated === true);
  const records = await pull(token);
  check(`${label}: records kept`, records.get('verify_note')?.payload?.content === 'Seed note body 🌿' && records.has('verify_alarm'), `${records.size} records`);
  const stored = await api('GET', `/api/blobs/${blobHash}`, { token });
  check(`${label}: attachment bytes match`, Buffer.isBuffer(stored.data) && crypto.createHash('sha256').update(stored.data).digest('hex') === blobHash);
  return state;
}

down();
const labels = JSON.parse(docker('image', 'inspect', candidate, '--format', '{{json .Config.Labels}}'));
const platform = docker('image', 'inspect', candidate, '--format', '{{.Os}}/{{.Architecture}}').trim();
check('image platform', platform === 'linux/amd64', platform);
check('image version label', labels['org.opencontainers.image.version'] === expectedVersion, labels['org.opencontainers.image.version']);
check('image revision label', !process.env.EXPECTED_REVISION || labels['org.opencontainers.image.revision'] === process.env.EXPECTED_REVISION, labels['org.opencontainers.image.revision']);

// A new installation.
const fresh = createStorage('fresh');
const freshSeed = await seed(candidate, fresh);
check('new install: reported version', freshSeed.state.version === expectedVersion, freshSeed.state.version);
check('new install: running revision matches image label', freshSeed.state.revision === labels['org.opencontainers.image.revision']);
check('new install: required storage ready', freshSeed.state.ready && freshSeed.state.databaseAvailable && freshSeed.state.storageAvailable);
check('new install: container health check', await containerHealthy());
check('new install: runs as the documented user', docker('exec', 'dayplana', 'id', '-u').trim() === '3000');
await verifyData('new install', freshSeed.token, freshSeed.state);
check('new install: upload manual artwork override', await seedManualArtwork(freshSeed.token));
const regOther = await api('POST', '/api/users/register', {
  token: freshSeed.token,
  body: { username: 'verifyother', displayName: 'Verify Other', passphrase: 'VerifyOtherPass99!' },
});
const signOther = await api('POST', '/api/users/signin', {
  body: { username: 'verifyother', passphrase: 'VerifyOtherPass99!', deviceId: 'verify-other-dev', deviceLabel: 'Other Device' },
});
const otherToken = regOther.status === 200 && signOther.status === 200 ? signOther.data.token : null;
check('new install: second user created for artwork ACL check', Boolean(otherToken));
await verifyManualArtwork('new install', freshSeed.token, otherToken);
await seedMusicHistory('new install', freshSeed.token);
await verifyMusicHistory('new install', freshSeed.token, otherToken);

const stream = await fetch(`${base}/api/sync/events?deviceId=fixture-observer`, {
  headers: { Authorization: `Bearer ${freshSeed.token}`, Origin: 'http://127.0.0.1:41932' },
  signal: AbortSignal.timeout(15_000),
});
const reader = stream.body?.getReader();
const firstChunk = await reader?.read();
check('new install: authenticated SSE opens with Windows origin', stream.headers.get('access-control-allow-origin') === 'http://127.0.0.1:41932' &&
  Buffer.from(firstChunk?.value ?? []).toString().includes('event: connected'));
docker('stop', '--time', '10', 'dayplana');
check('SIGTERM drains SSE and exits cleanly', (await reader?.read())?.done === true &&
  docker('inspect', 'dayplana', '--format', '{{.State.ExitCode}}').trim() === '0');
docker('start', 'dayplana');
await verifyData('restart after graceful shutdown', freshSeed.token, freshSeed.state);
await verifyManualArtwork('restart after graceful shutdown', freshSeed.token, otherToken);
docker('update', '--restart=no', 'dayplana');
docker('kill', '--signal', 'KILL', 'dayplana');
check('simulated process failure exits with SIGKILL', docker('inspect', 'dayplana', '--format', '{{.State.ExitCode}}').trim() === '137');
docker('start', 'dayplana');
await verifyData('restart after process failure', freshSeed.token, freshSeed.state);
await verifyManualArtwork('restart after process failure', freshSeed.token, otherToken);

async function rotationStep(step, token, rotationId) {
  const script = `
    import { readFileSync } from 'node:fs';
    const { token, rotationId, step } = JSON.parse(readFileSync(0, 'utf8'));
    const response = await fetch('http://127.0.0.1:3000/api/auth/rotation/' + step, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotationId }), signal: AbortSignal.timeout(4000),
    });
    process.stdout.write(JSON.stringify({ status: response.status, data: await response.json() }));
  `;
  return JSON.parse(run('docker', ['exec', '-i', 'dayplana', 'node', '--input-type=module', '-e', script], {
    input: JSON.stringify({ token, rotationId, step }), stdio: ['pipe', 'pipe', 'inherit'],
  }));
}

const firstRotationId = crypto.randomBytes(24).toString('hex');
const pending = await rotationStep('start', freshSeed.token, firstRotationId);
check('rotation: start returns a replacement', pending.status === 200 && typeof pending.data.token === 'string');
if (!pending.data.token) throw new Error('Rotation could not proceed.');
check('rotation: pending credential has no data access', (await api('GET', '/api/sync/pull', { token: pending.data.token })).status === 401);
check('rotation: previous credential stays active until confirmation', (await api('GET', '/api/sync/pull', { token: freshSeed.token })).status === 200);
docker('restart', 'dayplana');
await health();
const resumed = await rotationStep('start', freshSeed.token, firstRotationId);
check('rotation: interrupted issuance resumes after restart', resumed.status === 200 && resumed.data.token === pending.data.token);
const confirmed = await rotationStep('confirm', pending.data.token, firstRotationId);
check('rotation: confirms the stored replacement', confirmed.status === 200);
const repeated = await rotationStep('confirm', pending.data.token, firstRotationId);
check('rotation: a lost confirmation can be retried', repeated.status === 200);
check('rotation: previous credential refused at once', (await api('GET', '/api/sync/pull', { token: freshSeed.token })).status === 401);
await verifyData('rotation: new credential', pending.data.token, freshSeed.state);
docker('restart', 'dayplana');
await health();
check('rotation: previous credential still refused after restart', (await api('GET', '/api/sync/pull', { token: freshSeed.token })).status === 401);
await verifyData('rotation: new credential after restart', pending.data.token, freshSeed.state);
if (previous.length) {
  up(previous.at(-1), fresh);
  await health();
  check('rotation: rollback with current data does not resurrect the previous credential',
    (await api('GET', '/api/sync/pull', { token: freshSeed.token })).status === 401);
  await verifyData('rotation: rollback retains replacement', pending.data.token, freshSeed.state);
  up(candidate, fresh);
  await verifyData('rotation: re-upgrade keeps the same authorization', pending.data.token, freshSeed.state);
}
down();

for (const image of previous) {
  const storage = createStorage('upgrade');
  const { token, state } = await seed(image, storage);
  const from = state.version;
  console.log(`--- ${from} to ${expectedVersion}`);
  await verifyData(`${from} before`, token, state);

  up(candidate, storage);
  const upgraded = await verifyData(`${from} upgraded`, token, state);
  check(`${from} upgraded: version`, upgraded.version === expectedVersion, upgraded.version);
  check(`${from} upgraded: container health check`, await containerHealthy());
  const devices = await api('GET', '/api/auth/devices', { token });
  check(`${from} upgraded: authorized devices kept`, Array.isArray(devices.data.devices) && devices.data.devices.length === 1);
  check(`${from} upgraded: passphrase sign-in`, Boolean((await api('POST', '/api/auth/signin', { body: { passphrase: 'fixture-passphrase-1', deviceId: 'second', deviceLabel: 'Second' } })).data.token));
  await push(token, record('verify_after', 'Written after upgrade'));
  check(`${from} upgraded: new write`, (await pull(token)).has('verify_after'));
  check(`${from} upgraded: manual artwork override write`, await seedManualArtwork(token));
  await verifyManualArtwork(`${from} upgraded`, token);
  await seedMusicHistory(`${from} upgraded`, token);
  await verifyMusicHistory(`${from} upgraded`, token);
  const made = await api('POST', '/api/storage/backup', { token });
  check(`${from} upgraded: built-in backup`, made.status === 200 && made.data.ok === true);
  const snapshot = docker('exec', 'dayplana', 'sh', '-c', 'ls -1t /data/blobs/db-backups/*.sqlite | head -1').trim();
  const manifest = JSON.parse(docker('exec', 'dayplana', 'cat', `${snapshot}.manifest.json`));
  const digest = docker('exec', 'dayplana', 'sha256sum', snapshot).split(' ')[0];
  check(`${from} upgraded: backup matches its manifest`, JSON.stringify(manifest).includes(digest));

  up(image, storage);
  const rolled = await verifyData(`rollback to ${from}`, token, state);
  check(`rollback to ${from}: version`, rolled.version === from, rolled.version);
  check(`rollback to ${from}: later write kept`, (await pull(token)).has('verify_after'));
  await verifyManualArtwork(`rollback to ${from}`, token);
  up(candidate, storage);
  await verifyData(`${from} upgraded again`, token, state);
  await verifyManualArtwork(`${from} upgraded again`, token);
  await verifyMusicHistory(`${from} upgraded again (music history survives a rollback)`, token);

  // Cold backup and restore from the deployment guide, into separate storage.
  docker('stop', 'dayplana');
  const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-verify-archive-'));
  for (const [name, mount] of [['database', `type=volume,source=${storage.volume},target=/source,readonly`], ['blobs', `type=bind,source=${storage.blobs},target=/source,readonly`]]) {
    run('sh', ['-c', `docker run --rm --user 0:0 --entrypoint sh --mount '${mount}' '${candidate}' -c 'tar -C /source -czf - .' > '${archive}/${name}.tgz'`]);
  }
  down();
  const restored = createStorage('restore');
  for (const [name, mount] of [['database', `type=volume,source=${restored.volume},target=/restore`], ['blobs', `type=bind,source=${restored.blobs},target=/restore`]]) {
    run('sh', ['-c', `docker run --rm -i --user 0:0 --entrypoint sh --mount '${mount}' '${candidate}' -c 'tar -xzpf - -C /restore' < '${archive}/${name}.tgz'`]);
  }
  up(candidate, restored);
  await verifyData(`${from} cold restore`, token, state);
  check(`${from} cold restore: later write kept`, (await pull(token)).has('verify_after'));
  await verifyManualArtwork(`${from} cold restore`, token);
  await verifyMusicHistory(`${from} cold restore`, token);
  down();

  // The built-in snapshot alone, with the attachments, also opens as a server database.
  const fromSnapshot = createStorage('snapshot');
  run('sh', ['-c', `docker run --rm --user 0:0 --entrypoint sh -v '${storage.blobs}:/from:ro' -v '${fromSnapshot.volume}:/data' -v '${fromSnapshot.blobs}:/blobs' '${candidate}' -c 'cp "/from/db-backups/${path.posix.basename(snapshot)}" /data/dayplana.sqlite && cp -a /from/. /blobs/ && chown -R 3000:3000 /data /blobs'`]);
  up(candidate, fromSnapshot);
  await verifyData(`${from} snapshot restore`, token, state);
  await verifyManualArtwork(`${from} snapshot restore`, token);
  await verifyMusicHistory(`${from} snapshot restore`, token);
  down();
}

const failed = results.filter(item => !item[1]);
console.log(`RESULT ${results.length - failed.length}/${results.length}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Isolated image test\n\n${results.length - failed.length} of ${results.length} checks passed. Upgraded from ${previous.length} previous image(s), rolled back and restored.\n${failed.map(item => `\n- FAILED ${item[0]}`).join('')}\n`);
}
