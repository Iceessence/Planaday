// Isolated Dockge acceptance test for the moving verified image tag (Prompt 1.10C, Part 10).
//
// Runs on a disposable Docker host only (the "Verify Dockge Update" workflow). It:
//   1. serves a local registry whose `iceessence/planaday:verified` tag stands in for ghcr.io/iceessence/planaday:verified,
//   2. creates a Dockge stack from the documented compose file plus two locally built "GPU" services,
//   3. starts the stack, sets up a Planaday owner and stores a record and an attachment,
//   4. advances `:verified` to a newer real Planaday image, opens the real Dockge web UI in headless Chrome and clicks
//      the stack's Update button,
//   5. checks that only Planaday was recreated on the new image, that its data, identity, settings and port survived,
//      and that the locally built services were neither pulled, rebuilt nor recreated,
//   6. runs Dockge's own update commands inside the Dockge container for each Compose pull policy, and records which
//      ones update on Update and which ones also update unexpectedly on a plain start.
// Usage: node scripts/verify-dockge-update.mjs <older-planaday-image> <newer-planaday-image> <results.json>
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [oldImage, newImage, resultsFile = 'dockge-results.json'] = process.argv.slice(2);
if (!oldImage || !newImage) throw new Error('Usage: verify-dockge-update.mjs <older image> <newer image> [results.json]');
if (!process.env.CI && process.env.PLANADAY_DISPOSABLE_DOCKER !== 'yes') {
  throw new Error('This test starts Dockge with the Docker socket and uses ports 3000, 5000 and 5001. Run it on a disposable Docker host only.');
}

const root = path.resolve(import.meta.dirname, '..');
const STACKS = '/opt/stacks';
const STACK = 'planaday';
const STACK_DIR = path.join(STACKS, STACK);
const BLOBS = '/opt/planaday-dockge-test/blobs';
const VOLUME = 'planaday_dockge_test_db';
const REGISTRY_IMAGE = 'localhost:5000/iceessence/planaday:verified';
const DOCKGE_IMAGE = process.env.DOCKGE_IMAGE || 'louislam/dockge:1';
const base = 'http://127.0.0.1:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { dockge: {}, ui: [], matrix: [] };
let failed = false;

const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
const docker = (...args) => run('docker', args);
const tryDocker = (...args) => { try { return docker(...args); } catch { return ''; } };
const sudo = (...args) => run('sudo', args);
function check(name, ok, detail = '') {
  results.ui.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failed = true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Stack files

function composeFile(pullPolicy, gpuPullPolicy = 'never') {
  let text = fs.readFileSync(path.join(root, 'docs/deployment/dockge.compose.yml'), 'utf8').replace(/\r\n/g, '\n');
  // The documented file is the recommended configuration. Scenarios replace only the Planaday pull policy line.
  text = text.replace(/^    pull_policy: .*\n/m, '');
  if (pullPolicy) text = text.replace(/^(    image: "\$\{PLANADAY_IMAGE[^\n]*\n)/m, `$1    pull_policy: ${pullPolicy}\n`);
  const gpu = [
    '  # Stand-ins for the owner\'s locally built GPU services: one built from this stack, one built elsewhere.',
    '  gpu-ocr:',
    '    build: ./gpu-ocr',
    '    image: planaday-gpu-ocr:local',
    ...(gpuPullPolicy ? [`    pull_policy: ${gpuPullPolicy}`] : []),
    '    container_name: planaday-gpu-ocr',
    '    restart: unless-stopped',
    '  gpu-images:',
    '    image: planaday-gpu-images:local',
    ...(gpuPullPolicy ? [`    pull_policy: ${gpuPullPolicy}`] : []),
    '    container_name: planaday-gpu-images',
    '    restart: unless-stopped',
  ].join('\n');
  return text.replace(/^services:\n/m, `services:\n${gpu}\n`);
}

function writeStack(pullPolicy, gpuPullPolicy) {
  fs.writeFileSync(path.join(STACK_DIR, 'compose.yaml'), composeFile(pullPolicy, gpuPullPolicy));
  fs.writeFileSync(path.join(STACK_DIR, '.env'), [
    `PLANADAY_IMAGE=${REGISTRY_IMAGE}`,
    `PLANADAY_DB_VOLUME=${VOLUME}`,
    `PLANADAY_BLOBS_DIR=${BLOBS}`,
    'PLANADAY_ALLOWED_ORIGINS=https://planaday.test',
    '',
  ].join('\n'));
}

const compose = (...args) => docker('exec', '-w', STACK_DIR, 'dockge', 'docker', 'compose', ...args);
const container = (name) => {
  const out = tryDocker('inspect', name, '--format', '{{.Id}} {{.Image}}');
  const [id, image] = out.split(' ');
  return { id: id || null, image: image || null };
};
const imageId = (ref) => tryDocker('image', 'inspect', ref, '--format', '{{.Id}}') || null;

const OLD = 'planaday-dockge-old:local';
const NEW = 'planaday-dockge-new:local';

/**
 * Move the registry's :verified tag to `image`. Pushing needs a local tag of that name, so afterwards the local tag is
 * put back on what the server last pulled (`serverHas`): a real server keeps its old image until Update pulls.
 */
function publishVerified(image, serverHas = image) {
  docker('tag', image, REGISTRY_IMAGE);
  docker('push', '--quiet', REGISTRY_IMAGE);
  docker('tag', serverHas, REGISTRY_IMAGE);
}

// ---------------------------------------------------------------------------------------------------------------------
// Planaday API

async function api(method, url, { token, body } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined,
  });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, data: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
}

async function health() {
  for (let i = 0; i < 90; i += 1) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return await r.json();
    } catch { /* starting */ }
    await sleep(1000);
  }
  throw new Error('Planaday did not become healthy.');
}

const deviceId = 'dockge-device';
const blob = crypto.randomBytes(2048);
const blobHash = crypto.createHash('sha256').update(blob).digest('hex');
function note() {
  const now = new Date().toISOString();
  return { id: 'dockge_note', workspaceId: 'ws_personal', type: 'note', title: 'Dockge note', status: 'active', createdAt: now, updatedAt: now,
    deletedAt: null, tags: [], links: [], priority: 'none', rev: 1, deviceId, payload: { content: 'kept across Dockge Update' } };
}

async function seed() {
  const state = await health();
  let setupCode;
  if ((await api('GET', '/api/auth/status')).data.setupCodeRequired) {
    setupCode = docker('logs', 'dayplana').match(/^Planaday first-owner setup code: ([A-Za-z0-9_-]+)$/m)?.[1];
  }
  const setup = await api('POST', '/api/auth/setup', { body: { setupCode, ownerName: 'Dockge', passphrase: 'dockge-passphrase-1', deviceId, deviceLabel: 'Dockge' } });
  const token = setup.data.token;
  if (!token) throw new Error('Owner setup failed.');
  const record = note();
  const pushed = await api('POST', '/api/sync/push', { token, body: { deviceId, operations: [{ opId: crypto.randomUUID(), recordId: record.id, operation: 'upsert', record, baseRev: 0, createdAt: record.updatedAt, attempts: 0 }] } });
  if (pushed.status !== 200) throw new Error(`Seeding failed (${pushed.status}).`);
  const stored = await fetch(`${base}/api/blobs/${blobHash}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'x-blob-name': 'dockge.bin' }, body: blob });
  if (!stored.ok) throw new Error(`Attachment upload failed (${stored.status}).`);
  return { token, state };
}

// ---------------------------------------------------------------------------------------------------------------------
// Headless Chrome over the DevTools protocol (Node's built-in WebSocket)

class Cdp {
  constructor(url) { this.url = url; this.id = 1; this.pending = new Map(); }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => { this.ws.addEventListener('open', resolve, { once: true }); this.ws.addEventListener('error', reject, { once: true }); });
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data));
      const p = msg.id && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
}

async function openBrowser() {
  const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', process.env.CHROME_PATH].find((p) => p && fs.existsSync(p));
  if (!chrome) throw new Error('Chrome is required for the Dockge UI test.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dockge-ui-'));
  const proc = spawn(chrome, ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1400,1000', 'about:blank'], { stdio: 'ignore' });
  for (let i = 0; i < 120; i += 1) {
    const port = Number((fs.existsSync(path.join(profile, 'DevToolsActivePort')) ? fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8') : '').split('\n')[0]);
    if (port) {
      const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
      const cdp = new Cdp(target.webSocketDebuggerUrl);
      await cdp.connect();
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      return { cdp, close: () => proc.kill() };
    }
    await sleep(250);
  }
  throw new Error('Chrome did not start.');
}

async function waitFor(cdp, expression, what, seconds = 60) {
  for (let i = 0; i < seconds * 2; i += 1) {
    if (await cdp.eval(expression).catch(() => false)) return;
    await sleep(500);
  }
  const text = await cdp.eval('document.body ? document.body.innerText.slice(0, 1500) : ""').catch(() => '');
  throw new Error(`Timed out waiting for ${what}. Page text: ${text}`);
}

const setInputs = `(() => {
  const inputs = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null);
  const text = inputs.filter((i) => i.type === 'text');
  const secret = inputs.filter((i) => i.type === 'password');
  const fill = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  fill(text[0], 'owner');
  for (const el of secret) fill(el, 'dockge-test-password-1');
  const button = [...document.querySelectorAll('button[type=submit], form button')].find((b) => b.offsetParent !== null);
  button.click();
  return secret.length;
})()`;
const clickButton = (label) => `(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent !== null && x.innerText.trim() === ${JSON.stringify(label)});
  if (!b || b.disabled) return false;
  b.click();
  return true;
})()`;

async function clickDockgeUpdate() {
  const { cdp, close } = await openBrowser();
  try {
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5001/' });
    await waitFor(cdp, `document.querySelectorAll('input[type=password]').length > 0`, 'the Dockge setup or login form');
    const secrets = await cdp.eval(setInputs);
    results.dockge.firstRun = secrets >= 2;
    await waitFor(cdp, `!location.pathname.startsWith('/setup') && document.querySelectorAll('input[type=password]').length === 0`, 'Dockge to sign in');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:5001/compose/${STACK}` });
    await waitFor(cdp, `[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Update' && !b.disabled)`, 'the stack page with its Update button');
    results.dockge.stackPageText = (await cdp.eval('document.body.innerText')).slice(0, 600);
    if (!(await cdp.eval(clickButton('Update')))) throw new Error('The Update button could not be clicked.');
    console.log('Clicked Dockge Update.');
    // Dockge disables its buttons while it works and re-enables them when the update finishes.
    await sleep(2000);
    await waitFor(cdp, `[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Update' && !b.disabled)`, 'Dockge to finish the update', 600);
    results.dockge.afterUpdateText = (await cdp.eval('document.body.innerText')).slice(0, 1200);
  } finally {
    close();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Pull-policy matrix, using Dockge's own commands (`compose pull`, then `compose up -d --remove-orphans`)

async function scenario(name, pullPolicy, gpuPullPolicy = 'never') {
  tryDocker('exec', '-w', STACK_DIR, 'dockge', 'docker', 'compose', 'down');
  publishVerified(OLD);
  writeStack(pullPolicy, gpuPullPolicy);
  compose('up', '-d');
  const before = container('dayplana');
  publishVerified(NEW, OLD);
  // An ordinary start (Dockge "Start", or a restart of the whole stack) must not update by surprise.
  compose('up', '-d');
  const afterStart = container('dayplana');
  let pullOk = true;
  let pullOutput = '';
  try {
    pullOutput = run('docker', ['exec', '-w', STACK_DIR, 'dockge', 'docker', 'compose', 'pull'], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    pullOk = false;
    pullOutput = String(error.stderr || error.message).slice(0, 400);
  }
  if (pullOk) compose('up', '-d', '--remove-orphans');
  const afterUpdate = container('dayplana');
  const newId = imageId(NEW);
  const row = {
    scenario: name,
    planadayPullPolicy: pullPolicy || '(not set)',
    gpuPullPolicy: gpuPullPolicy || '(not set)',
    startUpdatedImage: afterStart.image === newId && before.image !== newId,
    updatePullSucceeded: pullOk,
    updateUpdatedImage: afterUpdate.image === newId,
    note: pullOk ? '' : pullOutput,
  };
  results.matrix.push(row);
  console.log(`MATRIX ${JSON.stringify(row)}`);
}

// ---------------------------------------------------------------------------------------------------------------------

async function main() {
  docker('run', '-d', '--name', 'planaday-dockge-registry', '-p', '127.0.0.1:5000:5000', 'registry:2');
  for (const image of [oldImage, newImage]) docker('pull', '--quiet', image);
  docker('tag', oldImage, OLD);
  docker('tag', newImage, NEW);
  if (imageId(OLD) === imageId(NEW)) throw new Error('The two images must differ.');
  const oldVersion = docker('image', 'inspect', oldImage, '--format', '{{index .Config.Labels "org.opencontainers.image.version"}}');
  const newVersion = docker('image', 'inspect', newImage, '--format', '{{index .Config.Labels "org.opencontainers.image.version"}}');
  results.images = { old: { ref: oldImage, version: oldVersion, id: imageId(OLD) }, new: { ref: newImage, version: newVersion, id: imageId(NEW) } };

  sudo('mkdir', '-p', path.join(STACK_DIR, 'gpu-ocr'), BLOBS);
  sudo('chown', '-R', `${process.getuid()}:${process.getgid()}`, STACKS);
  sudo('chown', '-R', '3000:3000', BLOBS);
  fs.writeFileSync(path.join(STACK_DIR, 'gpu-ocr', 'Dockerfile'), 'FROM busybox:1.36\nCMD ["sh", "-c", "echo gpu stand-in; sleep 100000"]\n');
  docker('build', '--quiet', '-t', 'planaday-gpu-ocr:local', path.join(STACK_DIR, 'gpu-ocr'));
  fs.mkdirSync(path.join(os.tmpdir(), 'gpu-images'), { recursive: true });
  fs.writeFileSync(path.join(os.tmpdir(), 'gpu-images', 'Dockerfile'), 'FROM busybox:1.36\nCMD ["sh", "-c", "echo images stand-in; sleep 100000"]\n');
  docker('build', '--quiet', '-t', 'planaday-gpu-images:local', path.join(os.tmpdir(), 'gpu-images'));
  docker('volume', 'create', VOLUME);
  docker('run', '--rm', '--user', '0:0', '--entrypoint', 'sh', '-v', `${VOLUME}:/data`, oldImage, '-c', 'chown -R 3000:3000 /data');

  docker('run', '-d', '--name', 'dockge', '--restart', 'unless-stopped', '-p', '127.0.0.1:5001:5001',
    '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', 'planaday-dockge-data:/app/data', '-v', `${STACKS}:${STACKS}`,
    '-e', `DOCKGE_STACKS_DIR=${STACKS}`, DOCKGE_IMAGE);
  results.dockge.image = DOCKGE_IMAGE;
  results.dockge.imageId = imageId(DOCKGE_IMAGE);
  results.dockge.version = tryDocker('exec', 'dockge', 'node', '-p', "require('/app/package.json').version");
  results.dockge.compose = tryDocker('exec', 'dockge', 'docker', 'compose', 'version', '--short');
  for (let i = 0; i < 60 && !(await fetch('http://127.0.0.1:5001/').then((r) => r.ok).catch(() => false)); i += 1) await sleep(1000);

  // --- The recommended, documented configuration, updated through the Dockge UI. ---
  publishVerified(OLD);
  writeStack(null, 'never');
  compose('up', '-d');
  const before = await seed();
  const plan = { dayplana: container('dayplana'), ocr: container('planaday-gpu-ocr'), images: container('planaday-gpu-images') };
  const ocrImage = imageId('planaday-gpu-ocr:local');
  check('stack starts on the older image', plan.dayplana.image === imageId(OLD), oldVersion);

  publishVerified(NEW, OLD);
  await clickDockgeUpdate();
  for (let i = 0; i < 60 && container('dayplana').image !== imageId(NEW); i += 1) await sleep(1000);
  const after = { dayplana: container('dayplana'), ocr: container('planaday-gpu-ocr'), images: container('planaday-gpu-images') };
  const state = await health();
  check('Dockge Update pulled the advanced :verified tag and recreated Planaday', after.dayplana.image === imageId(NEW) && after.dayplana.id !== plan.dayplana.id, `${oldVersion} -> ${state.version}`);
  check('Planaday reports the newer version', state.version === newVersion, state.version);
  check('server identity and sync epoch kept', state.serverId === before.state.serverId && state.syncEpoch === before.state.syncEpoch);
  check('existing session still works', (await api('GET', '/api/auth/status', { token: before.token })).data.authenticated === true);
  const pulled = await api('GET', '/api/sync/pull?since=0', { token: before.token });
  check('records kept', (pulled.data.records ?? []).some((r) => r.id === 'dockge_note' && r.payload?.content === 'kept across Dockge Update'));
  const stored = await api('GET', `/api/blobs/${blobHash}`, { token: before.token });
  check('attachment bytes kept (blob bind mount)', Buffer.isBuffer(stored.data) && crypto.createHash('sha256').update(stored.data).digest('hex') === blobHash);
  const inspect = JSON.parse(docker('inspect', 'dayplana'))[0];
  const env = new Set(inspect.Config.Env);
  check('environment kept', env.has('PLANADAY_AUTH_REQUIRED=true') && env.has('PLANADAY_ALLOWED_ORIGINS=https://planaday.test') && env.has('DATA_DIR=/data'));
  check('published port kept', inspect.HostConfig.PortBindings?.['3000/tcp']?.[0]?.HostPort === '3000');
  check('database volume and blob mount kept', inspect.Mounts.some((m) => m.Name === VOLUME && m.Destination === '/data') && inspect.Mounts.some((m) => m.Source === BLOBS && m.Destination === '/data/blobs'));
  check('runs as the unprivileged user', inspect.Config.User === '3000:3000');
  check('no Docker socket inside Planaday', !inspect.Mounts.some((m) => /docker\.sock/.test(m.Source || '')));
  check('locally built GPU service neither rebuilt nor recreated', after.ocr.id === plan.ocr.id && imageId('planaday-gpu-ocr:local') === ocrImage);
  check('second local GPU service not recreated', after.images.id === plan.images.id);

  // --- Pull-policy matrix with Dockge's own commands. ---
  await scenario('recommended: Planaday without pull_policy, local services never', null, 'never');
  await scenario('pull_policy: always', 'always', 'never');
  await scenario('pull_policy: missing', 'missing', 'never');
  await scenario('pull_policy: never (5.0.x stack)', 'never', 'never');
  await scenario('local GPU services without pull_policy', null, null);
  const recommended = results.matrix[0];
  check('matrix: recommended configuration updates on Update only', recommended.updateUpdatedImage && !recommended.startUpdatedImage && recommended.updatePullSucceeded);
}

try {
  await main();
} catch (error) {
  failed = true;
  results.error = error instanceof Error ? error.message : String(error);
  console.error(results.error);
} finally {
  results.ok = !failed;
  fs.writeFileSync(resultsFile, `${JSON.stringify(results, null, 2)}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [
      '### Dockge Update acceptance (isolated)', '',
      `- Dockge: \`${results.dockge.image}\` version \`${results.dockge.version || '?'}\`, Compose \`${results.dockge.compose || '?'}\``,
      `- Images: \`${results.images?.old?.version}\` → \`${results.images?.new?.version}\` through a local \`:verified\` tag`, '',
      '| UI check | Result |', '| --- | --- |',
      ...results.ui.map((c) => `| ${c.name} | ${c.ok ? 'pass' : 'FAIL'}${c.detail ? ` (${c.detail})` : ''} |`), '',
      '| Scenario | Planaday policy | Local services policy | Plain start updated | Update pull ok | Update updated |', '| --- | --- | --- | --- | --- | --- |',
      ...results.matrix.map((m) => `| ${m.scenario} | ${m.planadayPullPolicy} | ${m.gpuPullPolicy} | ${m.startUpdatedImage} | ${m.updatePullSucceeded} | ${m.updateUpdatedImage} |`),
      ...(results.error ? ['', `**Error:** ${results.error}`] : []),
    ];
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  }
  process.exitCode = failed ? 1 : 0;
}
