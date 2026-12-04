// Isolated acceptance test for a Planaday server image. Runs on a disposable Docker host (the Docker workflow).
// It starts the checked-in Dockge Compose file on fixture storage, upgrades from each previous image, rolls back, and
// restores backups.
//
// Usage: node scripts/verify-server-image.mjs <candidate> <expected-version> [previous-image...] [options]
//   With no options it runs everything in one process, in the original order (the sequential recovery route).
//   --no-runtime                Skip the new-install, lifecycle and credential-rotation scenario (an upgrade-only shard).
//   --rollback-baseline <image> Image for the rotation rollback. Default: the last previous image. The Docker
//                               workflow always passes the newest required baseline, so sharding never changes it.
//   --results <file>            Write structured results (every assertion with its scenario and baseline).
//   --shard <id>                Shard name recorded in the results.
//   --lock-probe                Only try to take the host lock and report; used by the isolation self-test.
// One verifier runs per Docker host: it takes an exclusive lock (a container named planaday-verify-lock) because the
// Compose file fixes the container name and port. The workflow gives each shard its own hosted runner.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const option = name => {
  const at = args.indexOf(name);
  if (at === -1) return undefined;
  const value = args[at + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value.`);
  args.splice(at, 2);
  return value;
};
const flag = name => {
  const at = args.indexOf(name);
  if (at === -1) return false;
  args.splice(at, 1);
  return true;
};
const resultsFile = option('--results');
const shard = option('--shard') ?? 'all';
const rollbackOption = option('--rollback-baseline');
const runRuntime = !flag('--no-runtime');
const lockProbe = flag('--lock-probe');
const unknown = args.find(item => item.startsWith('--'));
if (unknown) throw new Error(`Unknown option ${unknown}.`);
const [candidate, expectedVersion, ...previous] = args;
if (!candidate || (!expectedVersion && !lockProbe)) throw new Error('Pass the candidate image and expected version.');
if (!process.env.CI && process.env.PLANADAY_DISPOSABLE_DOCKER !== 'yes') {
  throw new Error('This test uses the container name and port of a real stack. Run it on a disposable Docker host only.');
}

const root = path.resolve(import.meta.dirname, '..');
const compose = path.join(root, 'docs/deployment/dockge.compose.yml');
// The service user of the published stack. Disposable storage is owned by it, and every command that touches that
// storage (the server and the recovery tool alike) runs as it, exactly as on the owner's server.
const SERVICE_USER = /^\s*user:\s*"?(\d+:\d+)"?\s*$/m.exec(fs.readFileSync(compose, 'utf8'))?.[1];
if (!SERVICE_USER) throw new Error('The Dockge compose file names no service user.');
const base = 'http://127.0.0.1:3000';
const LOCK = 'planaday-verify-lock';
const results = [];
const context = { scenario: 'candidate-identity', baseline: null };
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });
const docker = (...args) => run('docker', args);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(name, ok, detail = '') {
  results.push({ scenario: context.scenario, baseline: context.baseline, name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) process.exitCode = 1;
}

// Exclusive per-host lock: `docker create --name` fails when the name exists, so two verifiers cannot share a daemon.
function takeLock() {
  const made = spawnSync('docker', ['create', '--name', LOCK, '--label', 'planaday.verify.lock=1', '--entrypoint', 'true', candidate],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return made.status === 0;
}
if (lockProbe) {
  if (takeLock()) {
    spawnSync('docker', ['rm', '-f', LOCK], { stdio: 'ignore' });
    console.log('LOCK acquired');
    process.exit(0);
  }
  console.log('LOCK refused');
  process.exit(3);
}

const created = { volumes: [], dirs: [] };
function createStorage(label) {
  const volume = `planaday-verify-${label}-${crypto.randomBytes(4).toString('hex')}`;
  const blobs = fs.mkdtempSync(path.join(os.tmpdir(), `planaday-verify-${label}-`));
  created.volumes.push(volume);
  created.dirs.push(blobs);
  docker('volume', 'create', volume);
  // Same ownership the deployment guide asks for.
  docker('run', '--rm', '--user', '0:0', '--entrypoint', 'sh', '-v', `${volume}:/data`, '-v', `${blobs}:/blobs`, candidate,
    '-c', `chown -R ${SERVICE_USER} /data /blobs`);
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

// The server (uid 3000) owns what it wrote into a blob directory, and /tmp is sticky, so this user cannot delete it
// directly. Hand the tree back with the same image (as createStorage chowned it), then delete it. Cleanup is best
// effort: a leftover temporary directory must never replace the verification result or stop the results file.
function removeDirectory(dir) {
  if (typeof process.getuid === 'function') {
    spawnSync('docker', ['run', '--rm', '--user', '0:0', '--entrypoint', 'sh', '-v', `${dir}:/blobs`, candidate,
      '-c', `chown -R ${process.getuid()}:${process.getgid()} /blobs`], { stdio: 'ignore' });
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (error) { console.warn(`CLEANUP left ${dir} (${error?.code ?? error})`); }
}

// Readiness conditions, not fixed waits: the same overall limits as before (60 s and 90 s), polled more often.
async function health() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5_000) });
      if (response.ok) return await response.json();
    } catch { /* starting */ }
    await sleep(200);
  }
  throw new Error('The disposable server did not become healthy. Inspect its local container logs for startup details.');
}

// The image's own Docker HEALTHCHECK decides; this only reads its state.
async function containerHealthy() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const state = docker('inspect', 'dayplana', '--format', '{{.State.Health.Status}}').trim();
    if (state === 'healthy') return true;
    if (state === 'unhealthy') return false;
    await sleep(250);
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
const pushOps = (token, ops) => api('POST', '/api/sync/push', { token, body: { deviceId, operations: ops.map(([opId, item]) => ({
  opId, recordId: item.id, operation: 'upsert', record: item, baseRev: item.rev - 1, createdAt: item.updatedAt, attempts: 0 })) } });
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

// New installation, lifecycle and credential rotation. The rotation rollback uses `rollbackBaseline`: by default the
// last previous image, and in the Docker workflow always the newest required baseline from release/docker-baselines.json.
async function runtimeScenario(labels, rollbackBaseline) {
  context.scenario = 'new-install';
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

  context.scenario = 'lifecycle';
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

  // Isolation self-test: a second verifier on this Docker host must be refused without touching the running stack.
  context.scenario = 'isolation';
  const startedAt = docker('inspect', 'dayplana', '--format', '{{.State.StartedAt}}').trim();
  const probe = spawnSync(process.execPath, [import.meta.filename, candidate, '--lock-probe'], { encoding: 'utf8', env: process.env });
  check('isolation: a second verifier on the same Docker host is refused', probe.status === 3 &&
    docker('inspect', 'dayplana', '--format', '{{.State.Running}} {{.State.StartedAt}}').trim() === `true ${startedAt}`, `exit ${probe.status}`);

  context.scenario = 'credential-rotation';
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
  if (rollbackBaseline) {
    context.scenario = 'rotation-rollback';
    context.baseline = rollbackBaseline;
    up(rollbackBaseline, fresh);
    await health();
    check('rotation: rollback with current data does not resurrect the previous credential',
      (await api('GET', '/api/sync/pull', { token: freshSeed.token })).status === 401);
    await verifyData('rotation: rollback retains replacement', pending.data.token, freshSeed.state);
    up(candidate, fresh);
    await verifyData('rotation: re-upgrade keeps the same authorization', pending.data.token, freshSeed.state);
    context.baseline = null;
  }
  down();
  await disasterRecoveryScenario(rollbackBaseline);
}

// Prompt 1.12: combined disaster recovery with the image's own tools. Backup on a live server, loss of the database
// volume and the attachment storage, staged restore into new disposable storage, the same server identity and sign-in,
// pending-change replay without duplicates, rollback to the previous release on the restored data, a test copy with its
// own identity, and refusal to start after an unfinished restore. Every volume and directory here is disposable.
const DR = 'disaster recovery';
// The recovery tool prints one JSON document on stdout, also when it fails. Keep it, the exit status and stderr, so a
// failure names its cause instead of only the command line (the Prompt 1.12 CI failure hid a permission refusal).
function drCliRaw(mounts, args, { user = SERVICE_USER } = {}) {
  const result = spawnSync('docker', ['run', '--rm', ...(user ? ['--user', user] : []), ...mounts.flatMap(m => ['-v', m]), candidate,
    'node', 'dist-server/disasterRecoveryCli.js', ...args], { encoding: 'utf8', timeout: 120_000 });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch { /* reported below */ }
  return { status: result.status, json, stdout: String(result.stdout ?? '').slice(-600), stderr: String(result.stderr ?? '').slice(-600) };
}
function drCli(mounts, ...args) {
  const result = drCliRaw(mounts, args);
  if (result.status !== 0 || !result.json) {
    throw new Error(`Recovery tool ${args[0]} exited ${result.status}: ${result.stdout.trim() || '(no output)'}${result.stderr.trim() ? ` | stderr: ${result.stderr.trim()}` : ''}`);
  }
  return result.json;
}
// What a data volume holds, read as root so the answer never depends on the permissions under test.
const volumeEntries = volume => docker('run', '--rm', '--user', '0:0', '--entrypoint', 'sh', '-v', `${volume}:/data`, candidate,
  '-c', 'ls -A /data').split(/\s+/).filter(Boolean);
async function disasterRecoveryScenario(rollbackBaseline) {
  context.scenario = 'disaster-recovery';
  context.baseline = null;
  const source = createStorage('dr');
  const { token, state } = await seed(candidate, source);
  const before = record('dr_before', 'Written before the backup');
  await pushOps(token, [['dr-op-before', before]]);
  check(`${DR}: manual artwork override write`, await seedManualArtwork(token));
  await seedMusicHistory(DR, token);
  check(`${DR}: anonymous backup request refused`, (await api('POST', '/api/storage/backup/combined')).status === 401);
  const made = await api('POST', '/api/storage/backup/combined', { token });
  check(`${DR}: combined backup created on the live server`, made.status === 200 && made.data.ok === true, `HTTP ${made.status}`);
  check(`${DR}: backup holds the database and every referenced attachment`,
    made.data.complete === true && made.data.attachments >= 2 && made.data.missingReferences === 0 && made.data.serverId === state.serverId, JSON.stringify(made.data).slice(0, 300));
  const setName = made.data.name;
  const verified = JSON.parse(docker('exec', 'dayplana', 'node', 'dist-server/disasterRecoveryCli.js', 'verify', `/data/blobs/db-backups/combined/${setName}`));
  check(`${DR}: backup verifies with the image's recovery tool`, verified.ok === true && verified.serverId === state.serverId, JSON.stringify(verified.problems ?? []));
  const manifestText = docker('exec', 'dayplana', 'cat', `/data/blobs/db-backups/combined/${setName}/manifest.json`);
  check(`${DR}: manifest holds no passphrase or credential`, !manifestText.includes('fixture-passphrase-1') && JSON.parse(manifestText).secrets?.included === false);
  // Written after the backup: lost with the volume, recovered only by the client replaying it.
  const after = record('dr_after', 'Written after the backup');
  await pushOps(token, [['dr-op-after', after]]);
  down();

  // An off-host copy of the set, as the owner would keep it. Then the database volume and attachments are both gone.
  const offsite = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-verify-offsite-'));
  created.dirs.push(offsite);
  docker('run', '--rm', '--user', '0:0', '--entrypoint', 'sh', '-v', `${source.blobs}:/from:ro`, '-v', `${offsite}:/to`, candidate,
    '-c', `cp -a "/from/db-backups/combined/${setName}" /to/ && chown -R ${SERVICE_USER} /to`);
  const replacement = createStorage('dr-replacement');
  const replacementMounts = [`${replacement.volume}:/data`, `${replacement.blobs}:/data/blobs`, `${offsite}:/backup:ro`];
  // Regression for the Prompt 1.12 CI failure: run as the image's default user, which owns none of this storage, the
  // tool must say so plainly and write nothing (no database, no journal), so a rerun as the right user starts clean.
  const wrongUser = drCliRaw(replacementMounts, ['restore', `/backup/${setName}`, '--target', '/data'], { user: null });
  check(`${DR}: restore as a user without access fails closed`, wrongUser.status !== 0 && wrongUser.json?.ok === false && wrongUser.json?.code === 'PERMISSION_DENIED',
    `exit ${wrongUser.status} ${wrongUser.stdout.trim().slice(0, 240)}`);
  check(`${DR}: refused restore wrote nothing`, !volumeEntries(replacement.volume).some(name => /dayplana\.sqlite|planaday-restore/.test(name)),
    volumeEntries(replacement.volume).join(' '));
  const restored = drCli([`${replacement.volume}:/data`, `${replacement.blobs}:/data/blobs`, `${offsite}:/backup:ro`], 'restore', `/backup/${setName}`, '--target', '/data');
  check(`${DR}: staged restore into new storage`, restored.ok === true && restored.serverId === state.serverId && restored.identityChanged === false && restored.attachments?.restored >= 2,
    JSON.stringify(restored).slice(0, 300));
  const refused = drCliRaw(replacementMounts, ['restore', `/backup/${setName}`, '--target', '/data']);
  check(`${DR}: restore refuses to overwrite an existing database`, refused.status !== 0 && refused.json?.code === 'TARGET_NOT_EMPTY',
    `exit ${refused.status} ${refused.json?.code ?? refused.stdout.trim().slice(0, 120)}`);

  up(candidate, replacement);
  await verifyData(`${DR}: replacement server`, token, state);
  check(`${DR}: replacement server container health check`, await containerHealthy());
  await verifyManualArtwork(`${DR}: replacement server`, token);
  await verifyMusicHistory(`${DR}: replacement server`, token);
  check(`${DR}: change made after the backup is not invented`, !(await pull(token)).has('dr_after'));
  const replay = await pushOps(token, [['dr-op-before', { ...before, title: 'Replayed twice' }], ['dr-op-after', after]]);
  check(`${DR}: pending changes replay once`, replay.status === 200 && replay.data.conflicts?.length === 0 &&
    JSON.stringify([...(replay.data.acceptedOpIds ?? [])].sort()) === JSON.stringify(['dr-op-after', 'dr-op-before']));
  const replayed = await pull(token);
  check(`${DR}: no duplicate or overwritten records after replay`, replayed.get('dr_before')?.title === 'Written before the backup' && replayed.has('dr_after') &&
    [...replayed.keys()].filter(id => id === 'dr_before').length === 1);

  if (rollbackBaseline) {
    context.scenario = 'disaster-recovery-rollback';
    context.baseline = rollbackBaseline;
    up(rollbackBaseline, replacement);
    await verifyData(`${DR}: previous release on restored data`, token, state);
    check(`${DR}: previous release keeps the replayed change`, (await pull(token)).has('dr_after'));
    up(candidate, replacement);
    await verifyData(`${DR}: upgraded again after rollback`, token, state);
    context.scenario = 'disaster-recovery';
    context.baseline = null;
  }
  down();

  // A test copy gets its own identity, so clients bound to the real server never treat it as theirs.
  const testCopy = createStorage('dr-test-copy');
  const copy = drCli([`${testCopy.volume}:/data`, `${testCopy.blobs}:/data/blobs`, `${offsite}:/backup:ro`], 'restore', `/backup/${setName}`, '--target', '/data', '--new-identity');
  up(candidate, testCopy);
  const copyState = await health();
  check(`${DR}: test copy has its own server identity`, copy.identityChanged === true && copyState.serverId === copy.serverId && copyState.serverId !== state.serverId &&
    copyState.syncEpoch === state.syncEpoch + 1);
  down();

  // An interrupted restore leaves its journal: the server must refuse to start as a new, empty server, and running the
  // same restore again must finish it with the original identity.
  const unfinished = createStorage('dr-unfinished');
  const manifest = JSON.parse(manifestText);
  const journal = JSON.stringify({ setName, serverId: manifest.serverId, sqliteSha256: manifest.sqlite.sha256, startedAt: new Date().toISOString(), phase: 'attachments' });
  docker('run', '--rm', '--user', '0:0', '--entrypoint', 'sh', '-e', `JOURNAL=${journal}`, '-v', `${unfinished.volume}:/data`, candidate,
    '-c', `printf '%s' "$JOURNAL" > /data/.planaday-restore.json && chown ${SERVICE_USER} /data/.planaday-restore.json`);
  const start = spawnSync('docker', ['run', '--rm', '--user', SERVICE_USER, '-v', `${unfinished.volume}:/data`, '-v', `${unfinished.blobs}:/data/blobs`,
    '-e', 'PLANADAY_AUTH_REQUIRED=true', candidate], { encoding: 'utf8', timeout: 60_000 });
  check(`${DR}: server refuses to start after an unfinished restore`, start.status !== 0 && /did not finish/.test(`${start.stdout}${start.stderr}`), `exit ${start.status}`);
  const resumed = drCli([`${unfinished.volume}:/data`, `${unfinished.blobs}:/data/blobs`, `${offsite}:/backup:ro`], 'restore', `/backup/${setName}`, '--target', '/data');
  check(`${DR}: rerunning the interrupted restore finishes it`, resumed.ok === true && resumed.resumed === true && resumed.serverId === state.serverId,
    JSON.stringify(resumed).slice(0, 200));
  up(candidate, unfinished);
  await verifyData(`${DR}: resumed restore`, token, state);
  down();
}

// One previous image: upgrade, rollback, re-upgrade, cold backup and restore, snapshot restore, on its own storage.
async function upgradeScenario(image, entry) {
  context.baseline = image;
  context.scenario = 'upgrade';
  const storage = createStorage('upgrade');
  const { token, state } = await seed(image, storage);
  const from = state.version;
  entry.reportedVersion = from;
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

  context.scenario = 'rollback';
  up(image, storage);
  const rolled = await verifyData(`rollback to ${from}`, token, state);
  check(`rollback to ${from}: version`, rolled.version === from, rolled.version);
  check(`rollback to ${from}: later write kept`, (await pull(token)).has('verify_after'));
  await verifyManualArtwork(`rollback to ${from}`, token);
  context.scenario = 're-upgrade';
  up(candidate, storage);
  await verifyData(`${from} upgraded again`, token, state);
  await verifyManualArtwork(`${from} upgraded again`, token);
  await verifyMusicHistory(`${from} upgraded again (music history survives a rollback)`, token);

  // Cold backup and restore from the deployment guide, into separate storage.
  context.scenario = 'cold-restore';
  docker('stop', 'dayplana');
  const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-verify-archive-'));
  created.dirs.push(archive);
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
  context.scenario = 'snapshot-restore';
  const fromSnapshot = createStorage('snapshot');
  run('sh', ['-c', `docker run --rm --user 0:0 --entrypoint sh -v '${storage.blobs}:/from:ro' -v '${fromSnapshot.volume}:/data' -v '${fromSnapshot.blobs}:/blobs' '${candidate}' -c 'cp "/from/db-backups/${path.posix.basename(snapshot)}" /data/dayplana.sqlite && cp -a /from/. /blobs/ && chown -R ${SERVICE_USER} /data /blobs'`]);
  up(candidate, fromSnapshot);
  await verifyData(`${from} snapshot restore`, token, state);
  await verifyManualArtwork(`${from} snapshot restore`, token);
  await verifyMusicHistory(`${from} snapshot restore`, token);
  down();
  context.baseline = null;
}

const started = Date.now();
const report = {
  schema: 1, tool: 'scripts/verify-server-image.mjs',
  verifierSha256: crypto.createHash('sha256').update(fs.readFileSync(import.meta.filename)).digest('hex'),
  shard, runtime: runRuntime, rollbackBaseline: null, expectedVersion,
  candidate: { ref: candidate, imageId: null, version: null, revision: null, platform: null },
  run: { sourceCommit: process.env.EXPECTED_REVISION ?? null, workflowCommit: process.env.GITHUB_SHA ?? null,
    runId: process.env.GITHUB_RUN_ID ?? null, runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null },
  baselines: previous.map(ref => ({ ref, reportedVersion: null, seconds: null })),
  checks: results, completed: false, error: null, startedAt: new Date(started).toISOString(), finishedAt: null, seconds: null,
};
let locked = false;
try {
  if (!takeLock()) throw new Error(`Another verifier holds ${LOCK} on this Docker host. Run shards on separate hosts; remove a stale lock only after confirming nothing is running.`);
  locked = true;
  down();
  const labels = JSON.parse(docker('image', 'inspect', candidate, '--format', '{{json .Config.Labels}}'));
  const platform = docker('image', 'inspect', candidate, '--format', '{{.Os}}/{{.Architecture}}').trim();
  report.candidate = { ref: candidate, imageId: docker('image', 'inspect', candidate, '--format', '{{.Id}}').trim(),
    version: labels['org.opencontainers.image.version'] ?? null, revision: labels['org.opencontainers.image.revision'] ?? null, platform };
  check('image platform', platform === 'linux/amd64', platform);
  check('image version label', labels['org.opencontainers.image.version'] === expectedVersion, labels['org.opencontainers.image.version']);
  check('image revision label', !process.env.EXPECTED_REVISION || labels['org.opencontainers.image.revision'] === process.env.EXPECTED_REVISION, labels['org.opencontainers.image.revision']);

  if (runRuntime) {
    report.rollbackBaseline = rollbackOption ?? previous.at(-1) ?? null;
    await runtimeScenario(labels, report.rollbackBaseline);
  }
  for (const entry of report.baselines) {
    const t0 = Date.now();
    await upgradeScenario(entry.ref, entry);
    entry.seconds = (Date.now() - t0) / 1000;
  }
  report.completed = true;
} catch (error) {
  report.error = String(error?.message ?? error).slice(0, 500);
  console.error(`INCOMPLETE ${report.error}`);
  process.exitCode = 1;
} finally {
  down();
  for (const volume of created.volumes) spawnSync('docker', ['volume', 'rm', '-f', volume], { stdio: 'ignore' });
  for (const dir of created.dirs) removeDirectory(dir);
  if (locked) spawnSync('docker', ['rm', '-f', LOCK], { stdio: 'ignore' });
  report.finishedAt = new Date().toISOString();
  report.seconds = (Date.now() - started) / 1000;
  if (resultsFile) fs.writeFileSync(resultsFile, `${JSON.stringify(report, null, 1)}\n`);
}

const failed = results.filter(item => !item.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length}${report.completed ? '' : ' (incomplete)'}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Isolated image test (${shard})\n\n${results.length - failed.length} of ${results.length} checks passed${report.completed ? '' : ', INCOMPLETE'}. ${runRuntime ? 'New install, lifecycle and rotation; ' : ''}upgraded from ${previous.length} previous image(s), rolled back and restored.\n${failed.map(item => `\n- FAILED ${item.name}`).join('')}\n`);
}
