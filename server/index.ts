import fs from 'node:fs';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { SyncDatabase, validateIncomingSyncPayload, type IncomingOp, type ServerLifeRecord } from './db.js';
import { BlobStorageError, ServerBlobStore } from './blobs.js';
import { createSqliteBackup, listSqliteBackups } from './sqliteBackup.js';
import { auditServerStorage, COMBINED_DIRECTORY, createCombinedServerBackup, listCombinedBackups, verifyCombinedServerBackup } from './disasterRecovery.js';
import { fetchAndParseRecipeUrl } from './recipeProxy.js';
import { fetchRemoteIcs, lookupBarcodeOpenFoodFacts } from './icsProxy.js';
import { ServerAlarmScheduler } from './alarmScheduler.js';
import {
  OWNER_USER_ID,
  OwnerSetupError,
  ServerAuthStore,
  extractBlobHashes,
  type AuthenticatedPrincipal,
  type InvitationGrantSpec,
  type SharePermission,
  type ShareResourceType,
} from './auth.js';
import { GpuServiceBridge } from './gpuBridge.js';
import { MUSIC_ACCOUNT_RECORD_TYPES, MUSIC_PULL_MAX_LIMIT, MUSIC_PULL_RECORD_TYPES, MUSIC_SYNC_PROTOCOL, decideMusicOperation } from './musicSync.js';
import { prepareServerStorage, startupFailureMessage, StartupConfigurationError, watchStoragePath } from './runtimeStorage.js';
import { haProxyRequest } from './homeAssistantProxy.js';
import { openIntegrationResponse, requireIntegrationOrigin } from './localIntegrationHttp.js';
import {
  buildSubsonicRestUrl,
  issueNavidromeMediaTicket,
  navidromeRestRequest,
  resolveNavidromeMediaTicket,
} from './navidromeProxy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const packageManifest = createRequire(import.meta.url)('../package.json') as { version: string };
export const PLANADAY_SERVER_VERSION = packageManifest.version;
export const PLANADAY_SYNC_PROTOCOL_VERSION = 2;
const buildRevision = /^[0-9a-f]{7,64}$/.test(process.env.PLANADAY_BUILD_REVISION ?? '')
  ? process.env.PLANADAY_BUILD_REVISION : undefined;
const nativeOrigins = ['http://localhost', 'https://localhost', 'http://127.0.0.1:41932'];

function configuredBoolean(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  if (value !== 'true' && value !== 'false') throw new Error(`${name} must be true or false.`);
  return value === 'true';
}

function parseOrigin(value: string): string | undefined {
  if (!/^https?:\/\/[^/?#\\@\s]+\/?$/i.test(value)) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

function logServerEvent(event: string, details: Record<string, unknown> = {}): void {
  console.warn(JSON.stringify({ service: 'planaday', event, ...details }));
}

function allowCredentialRotationTransport(req: FastifyRequest, trustedProxyIp: string): boolean {
  if (req.protocol === 'https') return true;
  const peer = req.raw.socket.remoteAddress?.replace(/^::ffff:/, '');
  if (trustedProxyIp && peer === trustedProxyIp && req.headers['x-forwarded-proto'] === 'https') return true;
  const host = parseOrigin('http://' + (req.headers.host ?? ''));
  return Boolean(host && (peer === '127.0.0.1' || peer === '::1') &&
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(host).hostname));
}

const ALLOWED_BLOB_MIME_RE =
  /^(application\/(octet-stream|pdf|json|zip)|image\/(png|jpeg|jpg|webp|gif|avif|svg\+xml)|audio\/(wav|x-wav|wave|webm|mpeg|mp3|ogg|mp4|aac|flac)|text\/(plain|csv|markdown))(\s*;.*)?$/i;

export interface BuildServerOptions {
  dataDir?: string;
  staticDir?: string;
  requireAuth?: boolean;
  gpuServiceUrl?: string;
  gpuInternalToken?: string;
  navidromeOrigins?: string;
  homeAssistantOrigins?: string;
  allowedOrigins?: string;
  requireExistingDatabase?: boolean;
  onSetupCode?: (code: string) => void;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal?: AuthenticatedPrincipal | null;
  }
}

export async function buildDayplanaServer(options: BuildServerOptions = {}) {
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), 'dayplana-data');
  const enforceAuth = options.requireAuth ?? configuredBoolean('PLANADAY_AUTH_REQUIRED', true);
  const requireExisting = options.requireExistingDatabase ?? configuredBoolean('PLANADAY_REQUIRE_EXISTING_DB', false);
  const rotationProxy = (process.env.PLANADAY_ROTATION_TLS_PROXY_IP ?? '').trim().replace(/^::ffff:/, '');
  if (rotationProxy && !isIP(rotationProxy)) throw new StartupConfigurationError('PLANADAY_ROTATION_TLS_PROXY_IP must be a proxy IP address.');
  if (!dataDir.trim()) throw new StartupConfigurationError('DATA_DIR must identify the server storage directory.');
  const allowedOrigins = new Set(nativeOrigins);
  for (const entry of (options.allowedOrigins ?? process.env.PLANADAY_ALLOWED_ORIGINS ?? '').split(',')) {
    if (!entry.trim()) continue;
    const origin = parseOrigin(entry.trim());
    if (!origin) throw new StartupConfigurationError('PLANADAY_ALLOWED_ORIGINS must contain exact HTTP or HTTPS origins.');
    allowedOrigins.add(origin);
  }

  const storage = prepareServerStorage(dataDir, requireExisting);
  const syncDb = new SyncDatabase(dataDir, requireExisting);
  const app = Fastify({
    logger: false,
    forceCloseConnections: 'idle',
    bodyLimit: 64 * 1024 * 1024,
  });
  try {
    return await configureServer(app, syncDb, storage, allowedOrigins, enforceAuth, options, rotationProxy);
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function configureServer(app: FastifyInstance, syncDb: SyncDatabase, storage: ReturnType<typeof prepareServerStorage>,
  allowedOrigins: Set<string>, enforceAuth: boolean, options: BuildServerOptions, rotationProxy: string) {
  const dataDir = syncDb.dataDir;
  const staticDir = options.staticDir ?? path.resolve(__dirname, '../dist');
  const navidromeOrigins = options.navidromeOrigins ?? process.env.PLANADAY_NAVIDROME_ORIGINS ?? '';
  const homeAssistantOrigins = options.homeAssistantOrigins ?? process.env.PLANADAY_HOME_ASSISTANT_ORIGINS ?? '';
  let activeBackup: ReturnType<typeof createSqliteBackup> | undefined;
  app.addHook('onClose', async () => {
    await activeBackup?.catch(() => undefined);
    syncDb.close();
  });
  const databasePresent = watchStoragePath(storage.databasePath);
  const blobsPresent = watchStoragePath(storage.blobDir);
  const blobStore = new ServerBlobStore(dataDir);
  const authStore = new ServerAuthStore(syncDb.getRawDb(), enforceAuth);
  const gpuBridge = new GpuServiceBridge({
    gpuUrl: options.gpuServiceUrl,
    internalToken: options.gpuInternalToken,
  });
  const alarmScheduler = new ServerAlarmScheduler(syncDb, logServerEvent);
  const releaseIdentity = { version: PLANADAY_SERVER_VERSION, revision: buildRevision, syncProtocolVersion: PLANADAY_SYNC_PROTOCOL_VERSION };
  let initialized = false;
  let closing = false;

  app.addHook('onSend', async (_request, reply) => {
    if (closing) reply.header('Connection', 'close');
  });
  app.addHook('onResponse', async request => {
    // A connection that was busy at server.close() can become idle only after this response.
    if (closing) request.raw.socket.end();
  });
  app.addHook('onRequest', async (_request, reply) => { reply.header('Vary', 'Origin'); });
  await app.register(cors, {
    delegator: (request, done) => {
      const origin = request.headers.origin;
      const sameOrigin = parseOrigin(`${request.protocol}://${request.headers.host ?? ''}`);
      const approved = typeof origin === 'string' && (allowedOrigins.has(origin) || origin === sameOrigin);
      done(null, { origin: approved ? origin : false, methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS'] });
    },
  });
  app.addHook('onRequest', async (request, reply) => {
    const url = request.url.split('?', 1)[0];
    if (url.startsWith('/api/') && url !== '/api/health' && (!databasePresent() || !blobsPresent())) {
      return reply.code(503).send({ ok: false, code: 'STORAGE_UNAVAILABLE', error: 'Required server storage is unavailable. Try again after it is restored.' });
    }
  });
  app.setErrorHandler((error, request, reply) => {
    const { statusCode: status = 500, code = 'UNEXPECTED' } = (error ?? {}) as { statusCode?: number; code?: string };
    if (status >= 500) {
      logServerEvent('request_failed', { route: request.routeOptions.url, status, code });
      return reply.code(status).send({ ok: false, error: 'Planaday could not complete this request.' });
    }
    return reply.send(error);
  });

  // CONT-003: Fastify v5 requires RegExp for wildcard MIME types (strings like 'image/*' do NOT match image/png!)
  app.addContentTypeParser(
    ALLOWED_BLOB_MIME_RE,
    { parseAs: 'buffer' },
    (_req, body, done) => {
      done(null, body);
    }
  );

  // Extract & verify Bearer token on protected routes (PD-004).
  // Query-string ?token= is accepted ONLY on SSE /api/sync/events where EventSource cannot send custom headers.
  function extractToken(req: FastifyRequest, allowQueryToken = false): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.slice(7).trim();
    }
    if (allowQueryToken) {
      const q = req.query as Record<string, unknown> | undefined;
      if (q && typeof q.token === 'string' && q.token.trim()) {
        return q.token.trim();
      }
    }
    return null;
  }

  // Sliding-window brute-force guard for unauthenticated auth endpoints (signin / pair / setup)
  const authRateHits = new Map<string, number[]>();
  function checkAuthRateLimit(req: FastifyRequest, reply: FastifyReply, bucket: string, maxAttempts = 20, windowMs = 60_000): boolean {
    const key = `${bucket}:${req.ip || 'local'}`;
    const now = Date.now();
    const recent = (authRateHits.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxAttempts) {
      authRateHits.set(key, recent);
      reply.code(429).send({
        ok: false,
        error: 'Too many authentication attempts. Please wait a minute and try again.',
        code: 'RATE_LIMITED',
      });
      return false;
    }
    recent.push(now);
    authRateHits.set(key, recent);
    if (authRateHits.size > 500) {
      const oldest = authRateHits.keys().next().value;
      if (oldest) authRateHits.delete(oldest);
    }
    return true;
  }

  async function requireAuthGuard(
    req: FastifyRequest,
    reply: FastifyReply,
    ownerOnly = false,
    allowQueryToken = false
  ): Promise<boolean> {
    if (!authStore.isAuthEnforced()) {
      req.principal = null;
      return true;
    }
    const token = extractToken(req, allowQueryToken);
    const principal = authStore.verifyBearerToken(token);
    if (!principal) {
      reply.code(401).send({
        ok: false,
        error: 'Authentication required. Sign in or pair this device with your Planaday server.',
        code: 'AUTH_REQUIRED',
      });
      return false;
    }
    if (ownerOnly && principal.role !== 'owner') {
      reply.code(403).send({
        ok: false,
        error: 'Owner role is required for this administrative operation.',
        code: 'FORBIDDEN_OWNER_ONLY',
      });
      return false;
    }
    req.principal = principal;
    return true;
  }

  // Connected SSE clients for live LAN/Tailscale sync push (with token/user tracking for instant revocation disconnect)
  const sseClients = new Set<{
    deviceId: string;
    tokenId: string | null;
    userId: string | null;
    write: (msg: string) => void;
    close: () => void;
  }>();

  function disconnectSseForToken(tokenId: string) {
    for (const client of Array.from(sseClients)) {
      if (client.tokenId === tokenId) client.close();
    }
  }

  function disconnectSseForUser(userId: string) {
    for (const client of Array.from(sseClients)) {
      if (client.userId === userId) client.close();
    }
  }

  function broadcastSyncUpdate(sourceDeviceId: string, seq: number, targetUserIds?: Set<string> | null) {
    const payload = `event: sync-update\ndata: ${JSON.stringify({ sourceDeviceId, seq })}\n\n`;
    for (const client of sseClients) {
      if (client.deviceId === sourceDeviceId) continue;
      if (targetUserIds && client.userId && !targetUserIds.has(client.userId)) continue;
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  const startedAtMs = Date.now();
  const backupsDir = path.join(dataDir, 'blobs', 'db-backups');

  const combinedBackupsDir = path.join(backupsDir, COMBINED_DIRECTORY);
  let activeCombinedBackup: ReturnType<typeof createCombinedServerBackup> | undefined;
  function runCombinedBackup() {
    activeCombinedBackup ??= createCombinedServerBackup({ dataDir, directory: combinedBackupsDir, version: PLANADAY_SERVER_VERSION })
      .finally(() => { activeCombinedBackup = undefined; });
    return activeCombinedBackup;
  }

  function runSqliteBackup() {
    activeBackup ??= createSqliteBackup({
      databasePath: syncDb.dbPath, directory: backupsDir, version: PLANADAY_SERVER_VERSION, blobStore,
    }).finally(() => { activeBackup = undefined; });
    return activeBackup;
  }

  let dailyBackupTimer: NodeJS.Timeout | undefined;
  app.addHook('onReady', async () => {
    const code = authStore.issueInitialSetupCode();
    if (code) options.onSetupCode?.(code);
    initialized = true;
  });
  app.addHook('onListen', async () => {
    alarmScheduler.start();
    dailyBackupTimer = setInterval(() => {
      void runSqliteBackup().catch(() => logServerEvent('scheduled_backup_failed'));
    }, 24 * 60 * 60 * 1000);
  });

  // Public non-sensitive health endpoint (exposes release & server identity, never secrets or records)
  app.get('/api/health', async (_req, reply) => {
    let databaseAvailable = databasePresent();
    const storageAvailable = blobsPresent();
    let identity: ReturnType<typeof syncDb.getServerIdentity> | undefined;
    let authEnabled: boolean | undefined;
    let setupRequired: boolean | undefined;
    let stats: ReturnType<typeof syncDb.getStats> | undefined;
    if (databaseAvailable) {
      try {
        identity = syncDb.getServerIdentity();
        authEnabled = authStore.isAuthEnforced();
        setupRequired = !authStore.isOwnerInitialized();
        if (!authEnabled) stats = syncDb.getStats(); // Compatibility for explicitly open servers.
      } catch {
        databaseAvailable = false;
      }
    }
    const ready = initialized && !closing && databaseAvailable && storageAvailable;
    reply.header('Cache-Control', 'no-store');
    return reply.code(ready ? 200 : 503).send({
      ok: ready,
      ready,
      initialized,
      databaseAvailable,
      storageAvailable,
      app: 'planaday',
      legacyApp: 'dayplana',
      ...releaseIdentity,
      ...identity,
      authEnabled,
      setupRequired,
      // Independent Prompt 1.10 review: this server answers POST /api/auth/endpoint-proof.
      endpointProof: 1,
      recordCount: stats?.recordCount,
      seq: stats?.seq,
      timestamp: new Date().toISOString(),
    });
  });

  // Independent Prompt 1.10 review: lets a signed-in device confirm that a saved address is this server before it
  // sends its token there. The request carries no credential, only a one-way lookup value and a nonce.
  app.post('/api/auth/endpoint-proof', async (req, reply) => {
    if (!checkAuthRateLimit(req, reply, 'endpoint_proof', 120, 60_000)) return;
    reply.header('Cache-Control', 'no-store');
    const body = (req.body ?? {}) as { lookup?: unknown; nonce?: unknown };
    const lookup = typeof body.lookup === 'string' ? body.lookup.toLowerCase() : '';
    const nonce = typeof body.nonce === 'string' ? body.nonce : '';
    if (!/^[0-9a-f]{64}$/.test(lookup) || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) {
      return reply.code(400).send({ ok: false, code: 'INVALID_PROOF_REQUEST', error: 'Invalid identity proof request.' });
    }
    const { serverId } = syncDb.getServerIdentity();
    const proof = authStore.endpointProof(lookup, nonce, serverId);
    if (!proof) {
      return reply.code(401).send({ ok: false, code: 'PROOF_UNAVAILABLE', error: 'This device is not signed in to this server.' });
    }
    return reply.send({ ok: true, serverId, proof });
  });

  // --- Authentication & Device Pairing Routes (PD-004 / PF-04) ---
  app.get('/api/auth/status', async (req) => {
    const identity = syncDb.getServerIdentity();
    const token = extractToken(req);
    const principal = authStore.verifyBearerToken(token);
    return {
      ok: true,
      ...releaseIdentity,
      authEnabled: authStore.isAuthEnforced(),
      ownerInitialized: authStore.isOwnerInitialized(),
      setupCodeRequired: !authStore.isOwnerInitialized(),
      serverId: identity.serverId,
      authenticated: Boolean(principal),
      ownerEntitlement: Boolean(principal && principal.role === 'owner'),
      principal: principal
        ? {
            tokenId: principal.tokenId,
            userId: principal.userId,
            username: principal.username,
            displayName: principal.displayName,
            privateWorkspaceId: principal.privateWorkspaceId,
            deviceId: principal.deviceId,
            label: principal.label,
            role: principal.role,
            allowedWorkspaces: principal.allowedWorkspaces,
          }
        : null,
    };
  });

  app.post<{ Body: { ruleId?: string; eventKey?: string; workspaceId?: string; profileId?: string | null } }>(
    '/api/automations/claim',
    async (req, reply) => {
      if (!(await requireAuthGuard(req, reply))) return;
      const { ruleId, eventKey, workspaceId, profileId } = req.body ?? {};
      if (typeof ruleId !== 'string' || ruleId.length > 180 || typeof eventKey !== 'string' ||
        !eventKey.trim() || eventKey.length > 512 || typeof workspaceId !== 'string') {
        return reply.code(400).send({ ok: false, error: 'A rule, workspace and occurrence key are required.' });
      }
      const rule = syncDb.getRecordById(ruleId);
      const owner = req.principal?.userId ?? OWNER_USER_ID;
      if (!rule || rule.deletedAt || rule.status !== 'active' || rule.type !== 'automation_rule' ||
        !(rule.payload as { enabled?: boolean })?.enabled || rule.workspaceId !== workspaceId ||
        (rule.ownerUserId ?? OWNER_USER_ID) !== owner ||
        (rule.ownerProfileId && rule.ownerProfileId !== profileId) ||
        (req.principal?.allowedWorkspaces && !req.principal.allowedWorkspaces.includes(workspaceId))) {
        return reply.code(404).send({ ok: false, error: 'The running automation rule is unavailable.' });
      }
      return { ok: true, claimed: syncDb.claimAutomationRun(owner, ruleId, eventKey) };
    },
  );

  app.post<{ Body: { setupCode?: string; ownerName?: string; passphrase: string; deviceId?: string; deviceLabel?: string } }>(
    '/api/auth/setup',
    async (req, reply) => {
      if (!checkAuthRateLimit(req, reply, 'setup', 15, 60_000)) return;
      try {
        const { setupCode = '', ownerName = 'Owner', passphrase, deviceId = 'owner-device', deviceLabel = 'Primary Device' } = req.body ?? {};
        if (typeof passphrase !== 'string' || passphrase.length < 8 || passphrase.length > 1024 ||
            [ownerName, deviceId, deviceLabel].some(value => typeof value !== 'string' || value.length > 180)) {
          return reply.code(400).send({ ok: false, error: 'Enter a valid owner name, device label and passphrase of at least 8 characters.' });
        }
        const code = typeof setupCode === 'string' && setupCode.length <= 64 ? setupCode.trim() : '';
        const result = authStore.setupOwner(code, ownerName, passphrase, deviceId, deviceLabel);
        return reply.code(200).send({ ok: true, ...result });
      } catch (err) {
        if (err instanceof OwnerSetupError) {
          return reply.code(err.code === 'SETUP_COMPLETE' ? 409 : 403).send({ ok: false, code: err.code, error: err.message });
        }
        throw err;
      }
    }
  );

  app.post<{ Body: { passphrase: string; deviceId?: string; deviceLabel?: string } }>('/api/auth/signin', async (req, reply) => {
    if (!checkAuthRateLimit(req, reply, 'signin', 20, 60_000)) return;
    try {
      const { passphrase, deviceId = 'owner-device', deviceLabel = 'Signed-in Device' } = req.body ?? {};
      const result = authStore.signInOwner(passphrase, deviceId, deviceLabel);
      return reply.code(200).send({ ok: true, ...result });
    } catch (err) {
      return reply.code(401).send({ ok: false, error: err instanceof Error ? err.message : 'Sign-in failed' });
    }
  });

  app.post<{ Body: { label?: string; role?: 'owner' | 'member'; allowedWorkspaces?: string[] | null; ttlMinutes?: number } }>(
    '/api/auth/pair-code',
    async (req, reply) => {
      if (!(await requireAuthGuard(req, reply, true))) return;
      const { label = 'New Device', role = 'owner', allowedWorkspaces = null, ttlMinutes = 10 } = req.body ?? {};
      if (
        allowedWorkspaces !== null &&
        (!Array.isArray(allowedWorkspaces) || !allowedWorkspaces.every((ws) => authStore.isValidWorkspaceId(ws)))
      ) {
        return reply.code(400).send({ ok: false, error: 'allowedWorkspaces must be null or an array of valid workspace IDs.' });
      }
      const res = authStore.createPairingCode(label, role, allowedWorkspaces, ttlMinutes);
      return reply.send({ ok: true, ...res });
    }
  );

  app.post<{ Body: { code: string; deviceId: string; deviceLabel?: string } }>('/api/auth/pair', async (req, reply) => {
    if (!checkAuthRateLimit(req, reply, 'pair', 20, 60_000)) return;
    try {
      const { code, deviceId, deviceLabel } = req.body ?? {};
      if (!code || !deviceId) return reply.code(400).send({ ok: false, error: 'Missing pairing code or deviceId' });
      const res = authStore.redeemPairingCode(code, deviceId, deviceLabel);
      return reply.send({ ok: true, ...res });
    } catch (err) {
      return reply.code(401).send({ ok: false, error: err instanceof Error ? err.message : 'Pairing failed' });
    }
  });

  app.get('/api/auth/devices', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    const isOwner = req.principal?.role === 'owner';
    return reply.send({ ok: true, devices: authStore.listDevices(), canRemoveDevices: isOwner, canRenameDevices: isOwner });
  });

  app.post('/api/auth/signout', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    if (req.principal) {
      authStore.revokeToken(req.principal.tokenId, req.principal.userId);
      disconnectSseForToken(req.principal.tokenId);
    }
    return reply.send({ ok: true });
  });

  for (const step of ['start', 'confirm'] as const) {
    app.post<{ Body: { rotationId?: string } }>(`/api/auth/rotation/${step}`, async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!allowCredentialRotationTransport(req, rotationProxy)) {
        return reply.code(403).send({ ok: false, code: 'PROTECTED_TRANSPORT_REQUIRED' });
      }
      if (!checkAuthRateLimit(req, reply, `rotation-${step}`, 30)) return;
      const rotationId = req.body?.rotationId;
      const token = extractToken(req);
      if (typeof rotationId !== 'string' || !/^[a-f0-9]{48}$/.test(rotationId)) {
        return reply.code(400).send({ ok: false, code: 'INVALID_ROTATION_ID' });
      }
      if (!token || token.length < 12 || token.length > 1024) {
        return reply.code(401).send({ ok: false, code: 'AUTH_REQUIRED' });
      }
      if (step === 'start') {
        const result = authStore.startTokenRotation(token, rotationId);
        if (result === 'unauthorized') return reply.code(401).send({ ok: false, code: 'AUTH_REQUIRED' });
        if (result === 'pending') return reply.code(409).send({ ok: false, code: 'ROTATION_PENDING' });
        if (result === 'externally-managed') return reply.code(409).send({ ok: false, code: 'EXTERNAL_CREDENTIAL' });
        return reply.send({ ok: true, ...result });
      }
      const confirmed = authStore.confirmTokenRotation(token, rotationId);
      if (!confirmed) return reply.code(401).send({ ok: false, code: 'ROTATION_UNAVAILABLE' });
      if (confirmed.changed) disconnectSseForToken(confirmed.tokenId);
      return reply.send({ ok: true });
    });
  }

  app.post<{ Body: { tokenId: string } }>('/api/auth/revoke', async (req, reply) => {
    const actor = authStore.verifyBearerToken(extractToken(req));
    if (!actor) return reply.code(401).send({ ok: false, code: 'AUTH_REQUIRED' });
    if (actor.role !== 'owner') return reply.code(403).send({ ok: false, code: 'FORBIDDEN_OWNER_ONLY' });
    const tokenId = req.body?.tokenId ?? '';
    if (typeof tokenId !== 'string' || tokenId.length > 200) return reply.code(400).send({ ok: false });
    const res = authStore.revokeToken(tokenId, actor.userId);
    if (res.ok) disconnectSseForToken(tokenId);
    return reply.send({ ok: res.ok });
  });

  app.post<{ Body: { tokenId?: string } }>('/api/auth/devices/remove', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    if (!req.principal) return reply.code(401).send({ ok: false, error: 'Owner sign-in is required.' });
    const tokenId = req.body?.tokenId;
    if (typeof tokenId !== 'string' || !tokenId.trim()) {
      return reply.code(400).send({ ok: false, error: 'Select a device sign-in to remove.' });
    }
    if (tokenId === req.principal.tokenId) {
      return reply.code(409).send({ ok: false, error: 'You are using this sign-in.' });
    }
    if (!authStore.removeDeviceToken(tokenId, req.principal.tokenId)) {
      return reply.code(404).send({ ok: false, error: 'This sign-in is no longer in the list.' });
    }
    disconnectSseForToken(tokenId);
    return reply.send({ ok: true });
  });

  app.post<{ Body: { tokenId?: string; label?: string } }>('/api/auth/devices/rename', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    if (!req.principal) return reply.code(401).send({ ok: false, error: 'Owner sign-in is required.' });
    const tokenId = req.body?.tokenId;
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (typeof tokenId !== 'string' || !tokenId.trim() || !label || label.length > 80 || /[\u0000-\u001f\u007f]/.test(label)) {
      return reply.code(400).send({ ok: false, error: 'Select a device and enter a name of 1 to 80 characters.' });
    }
    if (!authStore.renameDevice(tokenId, req.principal.tokenId, label)) {
      return reply.code(404).send({ ok: false, error: 'This sign-in is no longer in the list.' });
    }
    return reply.send({ ok: true });
  });

  // --- Multi-User Family Accounts, Invitations & Server-Enforced Sharing ---
  app.get('/api/users', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    return reply.send({ ok: true, users: authStore.listUsers() });
  });

  app.post<{ Body: { username: string; displayName: string; passphrase: string; role?: 'owner' | 'member' } }>(
    '/api/users/register',
    async (req, reply) => {
      if (!(await requireAuthGuard(req, reply, true))) return;
      try {
        const { username, displayName, passphrase, role = 'member' } = req.body ?? {};
        const user = authStore.createUserAccount({
          username,
          displayName,
          passphrase,
          role,
          createdBy: req.principal?.userId ?? OWNER_USER_ID,
        });
        return reply.code(200).send({ ok: true, user });
      } catch (err) {
        return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Could not create user' });
      }
    }
  );

  app.post<{ Body: { username: string; passphrase: string; deviceId?: string; deviceLabel?: string } }>(
    '/api/users/signin',
    async (req, reply) => {
      if (!checkAuthRateLimit(req, reply, 'user_signin', 20, 60_000)) return;
      try {
        const { username, passphrase, deviceId = 'family-device', deviceLabel = 'Family Device' } = req.body ?? {};
        if (!username || !passphrase) {
          return reply.code(400).send({ ok: false, error: 'Missing username or passphrase.' });
        }
        const res = authStore.signInUser(username, passphrase, deviceId, deviceLabel);
        return reply.code(200).send({ ok: true, ...res });
      } catch (err) {
        return reply.code(401).send({ ok: false, error: err instanceof Error ? err.message : 'Sign-in failed' });
      }
    }
  );

  app.get('/api/invitations', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    return reply.send({ ok: true, invitations: authStore.listInvitations() });
  });

  app.post<{
    Body: {
      label?: string;
      targetRole?: 'owner' | 'member';
      grantedShares?: InvitationGrantSpec[];
      ttlHours?: number;
    };
  }>('/api/invitations', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    const { label = 'Family Member', targetRole = 'member', grantedShares = [], ttlHours = 48 } = req.body ?? {};
    const res = authStore.createInvitation({
      createdBy: req.principal?.userId ?? OWNER_USER_ID,
      label,
      targetRole,
      grantedShares,
      ttlHours,
    });
    return reply.send({ ok: true, ...res });
  });

  app.post<{
    Body: {
      code: string;
      username: string;
      displayName: string;
      passphrase: string;
      deviceId?: string;
      deviceLabel?: string;
    };
  }>('/api/invitations/redeem', async (req, reply) => {
    if (!checkAuthRateLimit(req, reply, 'invite_redeem', 20, 60_000)) return;
    try {
      const { code, username, displayName, passphrase, deviceId = 'family-device', deviceLabel } = req.body ?? {};
      if (!code || !username || !passphrase) {
        return reply.code(400).send({ ok: false, error: 'Missing invitation code, username, or passphrase.' });
      }
      const res = authStore.redeemInvitation({ code, username, displayName, passphrase, deviceId, deviceLabel });
      return reply.send({ ok: true, ...res });
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Invitation redemption failed' });
    }
  });

  app.post<{ Params: { id: string } }>('/api/invitations/:id/revoke', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    const ok = authStore.revokeInvitation(req.params.id, req.principal?.userId ?? OWNER_USER_ID);
    return reply.send({ ok });
  });

  app.get('/api/shares', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    const uid = req.principal?.userId ?? OWNER_USER_ID;
    return reply.send({ ok: true, shares: authStore.listSharesForUser(uid) });
  });

  app.post<{
    Body: {
      targetUserId: string;
      resourceType: ShareResourceType;
      resourceId: string;
      permission?: SharePermission;
      label?: string;
    };
  }>('/api/shares', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const actorId = req.principal?.userId ?? OWNER_USER_ID;
      const { targetUserId, resourceType, resourceId, permission = 'read', label } = req.body ?? {};
      if (!targetUserId || !resourceType || !resourceId) {
        return reply.code(400).send({ ok: false, error: 'Missing targetUserId, resourceType, or resourceId.' });
      }
      if (!['record', 'calendar', 'collection', 'workspace'].includes(resourceType)) {
        return reply.code(400).send({ ok: false, error: 'Unsupported share resourceType.' });
      }
      if (permission !== 'read' && permission !== 'edit') {
        return reply.code(400).send({ ok: false, error: 'Unsupported share permission.' });
      }
      // Verify the caller owns the resource before sharing it!
      if (resourceType === 'record') {
        const existingRec = syncDb.getRecordById(resourceId);
        if (existingRec?.type === 'music_artist_credit') return reply.code(403).send({ ok: false, error: 'Artist credits are private to the account.' });
        if (!existingRec || (existingRec.ownerUserId || OWNER_USER_ID) !== actorId) {
          return reply.code(403).send({ ok: false, error: 'Only the record owner can share this record.' });
        }
      } else if (resourceType === 'workspace') {
        const wsOwner = authStore.resolveWorkspaceOwner(resourceId);
        if (wsOwner !== actorId) {
          return reply.code(403).send({ ok: false, error: 'Only the workspace owner can share this workspace.' });
        }
      }
      const { share, seq } = syncDb.withTransaction(() => {
        const granted = authStore.grantShare({
          ownerUserId: actorId,
          targetUserId,
          resourceType,
          resourceId,
          permission,
          label,
        });
        const nextSeq = syncDb.advanceSeq();
        return { share: granted, seq: nextSeq };
      });
      broadcastSyncUpdate(req.principal?.deviceId ?? 'server', seq, new Set([actorId, targetUserId]));
      return reply.send({ ok: true, share });
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Could not grant share' });
    }
  });

  app.delete<{ Params: { id: string } }>('/api/shares/:id', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    const actorId = req.principal?.userId ?? OWNER_USER_ID;
    const actorRole = req.principal?.role ?? 'owner';
    // AUDIT-036: Authorize BEFORE querying records or advancing sync sequence, and use a uniform
    // non-disclosing 404 response for missing, already-revoked, and unauthorized share IDs.
    const candidate = authStore.getShareById(req.params.id);
    if (!authStore.canRevokeShare(candidate, actorId, actorRole)) {
      return reply.code(404).send({ ok: false, error: 'Share not found or unavailable.' });
    }
    const outcome = syncDb.withTransaction(() => {
      const activeShare = authStore.getShareById(req.params.id);
      if (!activeShare || !authStore.canRevokeShare(activeShare, actorId, actorRole)) {
        return null;
      }
      // Only records the target can no longer reach through another active share are tombstoned.
      const remaining = authStore
        .getActiveSharesTargetingUser(activeShare.targetUserId)
        .filter((s) => s.shareId !== activeShare.shareId);
      const targetUser = authStore.userLevelPrincipal(activeShare.targetUserId);
      const affectedIds = syncDb
        .getRecordsByIds(syncDb.getRecordIdsMatchingShare(activeShare, OWNER_USER_ID))
        .filter((rec) => authStore.getEffectiveRecordPermission(targetUser, rec, remaining) === null)
        .map((rec) => rec.id);
      const nextSeq = syncDb.advanceSeq();
      const res = authStore.revokeShare(req.params.id, actorId, actorRole, nextSeq, affectedIds);
      if (!res.ok) return null;
      return { targetUserId: res.targetUserId, nextSeq, revokedRecordCount: affectedIds.length };
    });
    if (!outcome) {
      return reply.code(404).send({ ok: false, error: 'Share not found or unavailable.' });
    }
    if (outcome.targetUserId) {
      // Notify revoked user before closing their live SSE stream so clients evict stale copies immediately
      broadcastSyncUpdate('server-revoke', outcome.nextSeq, new Set([outcome.targetUserId]));
      disconnectSseForUser(outcome.targetUserId);
    }
    return reply.send({ ok: true, revokedRecordCount: outcome.revokedRecordCount });
  });

  app.get<{ Querystring: { limit?: string } }>('/api/shares/activity', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    const uid = req.principal?.userId ?? OWNER_USER_ID;
    const role = req.principal?.role ?? 'owner';
    const limit = Number(req.query?.limit ?? 50);
    return reply.send({ ok: true, activity: authStore.listShareActivity(uid, role, Number.isFinite(limit) ? limit : 50) });
  });

  // --- Storage & Verified Backup Routes ---
  app.get('/api/storage/info', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    const stats = syncDb.getStats();
    const identity = syncDb.getServerIdentity();
    const blobsDir = path.join(dataDir, 'blobs');
    const blobs = blobStore.listBlobChecksums();
    const blobCount = blobs.length;
    const blobTotalBytes = blobs.reduce((acc, b) => acc + b.size, 0);

    const backups = await listSqliteBackups(backupsDir).catch(() => []);
    return reply.send({
      ok: true,
      app: 'planaday',
      ...releaseIdentity,
      serverId: identity.serverId,
      syncEpoch: identity.syncEpoch,
      authEnabled: authStore.isAuthEnforced(),
      dataDir,
      sqlitePath: syncDb.dbPath,
      sqliteSizeBytes: syncDb.getSqliteSizeBytes(),
      blobsDir,
      blobCount,
      blobTotalBytes,
      ...stats,
      sseClientCount: sseClients.size,
      uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
      backupsDir,
      backups,
    });
  });

  app.post('/api/storage/backup', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    try {
      return reply.send({ ok: true, ...await runSqliteBackup() });
    } catch (err) {
      return reply.code(500).send({ ok: false, error: err instanceof Error ? err.message : 'Backup failed' });
    }
  });

  // Prompt 1.12: combined database + attachment backups (owner only). Sets are verified before publication.
  app.get('/api/storage/backup/combined', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    return reply.send({ ok: true, backups: await listCombinedBackups(combinedBackupsDir).catch(() => []) });
  });

  app.post('/api/storage/backup/combined', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    try {
      const result = await runCombinedBackup();
      const { manifest } = result;
      return reply.send({ ok: true, name: result.name, complete: manifest.complete, createdAt: manifest.createdAt, serverId: manifest.serverId,
        syncEpoch: manifest.syncEpoch, records: manifest.stats.records, attachments: manifest.blobs.length, attachmentBytes: manifest.blobBytes,
        missingReferences: manifest.references.missing.length, damagedLeftOut: manifest.references.corruptedInSource.length, placement: manifest.blobPlacement });
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'BACKUP_FAILED';
      return reply.code(code === 'INSUFFICIENT_STORAGE' ? 507 : 500).send({ ok: false, code, error: err instanceof Error ? err.message : 'Backup failed' });
    }
  });

  app.post('/api/storage/backup/verify', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    const name = (req.body as { name?: unknown } | undefined)?.name;
    const sets = await listCombinedBackups(combinedBackupsDir).catch(() => []);
    const set = typeof name === 'string' ? sets.find(entry => entry.name === name) : sets[0];
    if (!set) return reply.code(404).send({ ok: false, error: 'No such backup.' });
    const result = await verifyCombinedServerBackup(path.join(combinedBackupsDir, set.name));
    return reply.send({ ok: result.ok, name: set.name, problems: result.problems, warnings: result.warnings, createdAt: result.manifest?.createdAt ?? null });
  });

  app.get('/api/storage/audit', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    const audit = await auditServerStorage(dataDir);
    return reply.send({ ok: audit.missing.length === 0 && audit.corrupted.length === 0, referenced: audit.referenced.length,
      present: audit.present.length, missing: audit.missing, corrupted: audit.corrupted, unreferenced: audit.unreferenced.length });
  });

  const blobRecordLookup = (hash: string) => ({
    byIds: (ids: string[]) => syncDb.getRecordsByIds(ids),
    referencing: () => syncDb.getRecordsReferencingBlob(hash),
  });

  const isDeletionEquivalentRecord = (existing: ServerLifeRecord, incoming: ServerLifeRecord): boolean => {
    if (Boolean(incoming.deletedAt) !== Boolean(existing.deletedAt)) return true;
    const raw = incoming as Record<string, unknown>;
    if (raw.deleted === true || raw.isDeleted === true || raw.tombstone === true) return true;
    const nextStatus = typeof incoming.status === 'string' ? incoming.status.trim().toLowerCase() : '';
    const prevStatus = typeof existing.status === 'string' ? existing.status.trim().toLowerCase() : '';
    if (nextStatus !== prevStatus && /^(deleted|trashed|removed|tombstone)$/.test(nextStatus)) return true;
    return false;
  };

  const stripClientSecurityFields = (record: ServerLifeRecord): ServerLifeRecord => {
    const clean = { ...record };
    delete clean.sharePermission;
    return clean;
  };

  // --- Sync Routes (Strict Server-Side Multi-User & Workspace ACLs + Server Identity) ---
  app.post<{ Body: { deviceId?: string; operations?: IncomingOp[]; recoveryServerId?: string } }>('/api/sync/push', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    const validated = validateIncomingSyncPayload(req.body);
    if (!validated.ok) {
      return reply.code(400).send({ ok: false, code: validated.code, error: validated.error });
    }
    const ops = validated.operations;
    const principal = req.principal ?? null;
    // Prompt 2.0 (KI-114-1): an approved restored alarm change names the server it was approved for. Authentication and
    // the record and workspace checks below apply to it exactly as to any other push.
    const recoveryOp = ops.find(op => op.restoreAlarm);
    if (recoveryOp && req.body.recoveryServerId !== syncDb.getServerIdentity().serverId) {
      return reply.code(409).send({ ok: false, code: 'RECOVERY_DESTINATION_CHANGED', error: 'Review the approved destination before recovering this alarm.' });
    }
    // AUDIT-014 (prereq): Derive authoritative deviceId from authenticated principal instead of client body.
    const effectiveDeviceId = principal
      ? principal.deviceId
      : typeof req.body?.deviceId === 'string' && req.body.deviceId.trim()
        ? req.body.deviceId.trim()
        : 'unknown';
    const cachedShares = principal ? authStore.getActiveSharesTargetingUser(principal.userId) : [];

    const sanitizedOps: IncomingOp[] = [];
    const sharedEditLogs: Array<{ recordId: string; title: string }> = [];
    const newOwnerWorkspaces = new Set<string>();

    for (const op of ops) {
      const targetId = op.record?.id ?? op.recordId;
      const existing = targetId ? syncDb.getRecordById(targetId) : null;

      if (principal) {
        if (existing) {
          const caps = authStore.getRecordCapabilities(principal, existing, cachedShares);
          if (!caps.canRead) {
            return reply.code(403).send({
              ok: false,
              error: `Not authorized to modify record "${targetId}".`,
              code: 'RECORD_FORBIDDEN',
            });
          }
          if (!caps.canEdit) {
            return reply.code(403).send({
              ok: false,
              error: `Read-only share cannot modify record "${targetId}".`,
              code: 'SHARE_READ_ONLY',
            });
          }
          if (!caps.isOwner) {
            // AUDIT-009: Shared editors cannot delete, soft-delete, tombstone, restore, move workspaces,
            // change record type, or mutate ownership/sharing metadata.
            if (
              op.operation === 'delete' ||
              !op.record ||
              Boolean(existing.deletedAt) ||
              (!caps.canDelete && isDeletionEquivalentRecord(existing, op.record))
            ) {
              return reply.code(403).send({
                ok: false,
                error: 'Shared edit permission does not allow deleting or restoring records.',
                code: 'DELETE_FORBIDDEN',
              });
            }
            const nextWs = op.record.workspaceId.trim();
            if (nextWs !== existing.workspaceId) {
              return reply.code(403).send({
                ok: false,
                error: 'Shared editor cannot move record to a different workspace.',
                code: 'WORKSPACE_FORBIDDEN',
              });
            }
            const existingOwner = existing.ownerUserId || OWNER_USER_ID;
            if (
              op.record.type !== existing.type ||
              (op.record.ownerUserId !== undefined && op.record.ownerUserId !== null && op.record.ownerUserId !== existingOwner) ||
              (op.record.ownerProfileId !== undefined && (op.record.ownerProfileId ?? null) !== (existing.ownerProfileId ?? null)) ||
              (op.record.sharedWithAll !== undefined && Boolean(op.record.sharedWithAll) !== Boolean(existing.sharedWithAll)) ||
              (op.record.sharedWithUserIds !== undefined &&
                JSON.stringify(op.record.sharedWithUserIds) !== JSON.stringify(existing.sharedWithUserIds ?? [])) ||
              (op.record.sharedWithProfileIds !== undefined &&
                JSON.stringify(op.record.sharedWithProfileIds) !== JSON.stringify(existing.sharedWithProfileIds ?? []))
            ) {
              return reply.code(403).send({
                ok: false,
                error: 'Shared editor cannot modify record ownership, type, or sharing settings.',
                code: 'RECORD_FORBIDDEN',
              });
            }
            const cleaned = stripClientSecurityFields(op.record);
            sanitizedOps.push({
              ...op,
              record: {
                ...cleaned,
                workspaceId: existing.workspaceId,
                ownerUserId: existingOwner,
                deletedAt: existing.deletedAt ?? null,
                ...(existing.ownerProfileId !== undefined ? { ownerProfileId: existing.ownerProfileId } : {}),
                ...(existing.sharedWithAll !== undefined ? { sharedWithAll: existing.sharedWithAll } : {}),
                ...(existing.sharedWithUserIds !== undefined ? { sharedWithUserIds: existing.sharedWithUserIds } : {}),
                ...(existing.sharedWithProfileIds !== undefined ? { sharedWithProfileIds: existing.sharedWithProfileIds } : {}),
                deviceId: effectiveDeviceId,
              },
            });
            sharedEditLogs.push({ recordId: existing.id, title: cleaned.title || existing.title });
            continue;
          }

          // Owner modifying or deleting own record
          const existingOwner = existing.ownerUserId || principal.userId;
          if (op.record) {
            const nextWs = op.record.workspaceId.trim();
            let nextOwner = existingOwner;
            if (nextWs !== existing.workspaceId) {
              const wsCheck = authStore.canWriteToWorkspace(principal, nextWs, cachedShares);
              if (!wsCheck.allowed) {
                return reply.code(403).send({
                  ok: false,
                  error: wsCheck.error || `Not authorized to move record into workspace "${nextWs}".`,
                  code: 'WORKSPACE_FORBIDDEN',
                });
              }
              if (wsCheck.autoCreateOwner) newOwnerWorkspaces.add(nextWs);
              // A record moved into a workspace belongs to that workspace's owner, exactly like one created there.
              if (wsCheck.ownerUserId) nextOwner = wsCheck.ownerUserId;
            }
            if (op.record.ownerUserId !== undefined && op.record.ownerUserId !== null && op.record.ownerUserId !== existingOwner) {
              return reply.code(403).send({
                ok: false,
                error: 'Cannot spoof or reassign record ownership via sync push.',
                code: 'RECORD_FORBIDDEN',
              });
            }
            const cleaned = stripClientSecurityFields(op.record);
            sanitizedOps.push({
              ...op,
              record: {
                ...cleaned,
                ownerUserId: nextOwner,
                deviceId: effectiveDeviceId,
              },
            });
          } else {
            sanitizedOps.push(op);
          }
          continue;
        }

        // AUDIT-010: Brand-new record creation — enforce authoritative workspace ownership & device narrowing
        if (!op.record) {
          // Delete for non-existent record: harmless no-op only if no record body
          sanitizedOps.push(op);
          continue;
        }
        const ws = op.record.workspaceId.trim();
        const wsCheck = authStore.canWriteToWorkspace(principal, ws, cachedShares);
        if (!wsCheck.allowed || !wsCheck.ownerUserId) {
          return reply.code(403).send({
            ok: false,
            error: wsCheck.error || `Not authorized to create records in workspace "${ws || '(unspecified)'}".`,
            code: 'WORKSPACE_FORBIDDEN',
          });
        }
        if (
          op.record.ownerUserId !== undefined &&
          op.record.ownerUserId !== null &&
          op.record.ownerUserId !== wsCheck.ownerUserId &&
          op.record.ownerUserId !== principal.userId
        ) {
          return reply.code(403).send({
            ok: false,
            error: 'Cannot spoof record ownerUserId on creation.',
            code: 'RECORD_FORBIDDEN',
          });
        }
        if (wsCheck.autoCreateOwner) {
          newOwnerWorkspaces.add(ws);
        }
        const cleaned = stripClientSecurityFields(op.record);
        sanitizedOps.push({
          ...op,
          record: {
            ...cleaned,
            workspaceId: ws,
            ownerUserId: wsCheck.ownerUserId,
            deviceId: effectiveDeviceId,
          },
        });
      } else {
        if (op.record && !op.record.workspaceId.trim()) {
          return reply.code(400).send({ ok: false, code: 'INVALID_RECORD', error: `Record "${op.record.id}" must have a valid workspaceId.` });
        }
        sanitizedOps.push(
          op.record
            ? { ...op, record: { ...stripClientSecurityFields(op.record), deviceId: effectiveDeviceId } }
            : op
        );
      }
    }

    // Prompt 1.8 (MUSIC-SYNC-001): account-private music records, immutable listening events and
    // server-verified installation attribution. A retried listening event is acknowledged without a write.
    const musicAcknowledgedOpIds: string[] = [];
    if (sanitizedOps.some((op) => MUSIC_ACCOUNT_RECORD_TYPES.has(op.record?.type ?? '') || MUSIC_ACCOUNT_RECORD_TYPES.has(syncDb.getRecordById(op.recordId)?.type ?? ''))) {
      const serverIdentity = syncDb.getServerIdentity();
      let installations: Set<string> | null = null;
      const accountInstallations = () => (installations ??= principal ? authStore.getInstallationIdsForUser(principal.userId) : new Set<string>());
      for (let i = 0; i < sanitizedOps.length; i++) {
        const op = sanitizedOps[i];
        const decision = decideMusicOperation({
          op,
          existing: syncDb.getRecordById(op.record?.id ?? op.recordId),
          principal: principal ? { userId: principal.userId, privateWorkspaceId: principal.privateWorkspaceId } : null,
          effectiveDeviceId,
          serverId: serverIdentity.serverId,
          accountInstallations,
        });
        if (decision.action === 'reject') {
          return reply.code(decision.status).send({ ok: false, code: decision.code, error: decision.error, recordId: op.recordId });
        }
        if (decision.action === 'acknowledge') {
          musicAcknowledgedOpIds.push(op.opId);
          sanitizedOps.splice(i, 1);
          i--;
          continue;
        }
        sanitizedOps[i] = decision.op;
      }
    }

    // Prompt 1.6 review (AUDIT-004/035): bind attachments to a record only when the person writing the
    // record can already reach those bytes. A digest typed into a record never becomes an access grant.
    const pendingBindings: Array<{ opId: string; hash: string; recordId: string }> = [];
    for (const op of sanitizedOps) {
      if (op.operation !== 'upsert' || !op.record) continue;
      for (const h of extractBlobHashes(JSON.stringify(op.record))) {
        if (!authStore.isKnownBlob(h) || authStore.isBlobBoundToRecord(h, op.record.id)) continue;
        if (authStore.canAccessBlob(principal, h, blobRecordLookup(h), cachedShares)) {
          pendingBindings.push({ opId: op.opId, hash: h, recordId: op.record.id });
        }
      }
    }

    const result = syncDb.applyOperations(effectiveDeviceId, sanitizedOps, (applied) => {
      const accepted = new Set(applied.acceptedOpIds);
      for (const b of pendingBindings) {
        if (accepted.has(b.opId)) authStore.bindBlobToRecord(b.hash, b.recordId, principal?.userId ?? OWNER_USER_ID);
      }
      if (principal) {
        for (const wsId of newOwnerWorkspaces) {
          authStore.registerWorkspace(wsId, principal.userId, 'custom');
        }
        for (const editLog of sharedEditLogs) {
          authStore.recordShareActivity(
            principal.userId,
            'shared_record_edited',
            'record',
            editLog.recordId,
            `Edited shared record "${editLog.title}"`
          );
        }
      }
    });
    const identity = syncDb.getServerIdentity();
    if (result.acceptedOpIds.length > 0) {
      broadcastSyncUpdate(effectiveDeviceId, result.seq);
    }
    return reply.send({
      ...result,
      acceptedOpIds: [...result.acceptedOpIds, ...musicAcknowledgedOpIds],
      ...(recoveryOp && result.acceptedOpIds.includes(recoveryOp.opId)
        ? { recoveredAlarm: syncDb.getRecordById(recoveryOp.recordId) }
        : {}),
      serverId: identity.serverId,
      syncEpoch: identity.syncEpoch,
    });
  });

  // Prompt 1.8 (MUSIC-SYNC-001): capability probe. A client syncs music only when the server supports it, so
  // older servers never receive music records that older clients would treat as planner records.
  app.get('/api/music/sync/info', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    reply.header('Cache-Control', 'no-store');
    const identity = syncDb.getServerIdentity();
    return reply.send({
      ok: true,
      musicSyncProtocol: MUSIC_SYNC_PROTOCOL,
      artistCreditVersion: 1,
      maxPullLimit: MUSIC_PULL_MAX_LIMIT,
      serverId: identity.serverId,
      syncEpoch: identity.syncEpoch,
      privateWorkspaceId: req.principal?.privateWorkspaceId ?? null,
      deviceId: req.principal?.deviceId ?? null,
    });
  });

  // Paged, account-private music pull (listening events and ratings). Only the caller's private workspace is read.
  app.get<{ Querystring: { since?: string; limit?: string } }>('/api/music/sync/pull', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    reply.header('Cache-Control', 'no-store');
    const since = Number(req.query?.since ?? 0);
    const sinceSafe = Number.isFinite(since) && since > 0 ? Math.floor(since) : 0;
    const limitRaw = Number(req.query?.limit ?? 500);
    const limit = Number.isFinite(limitRaw) ? Math.min(MUSIC_PULL_MAX_LIMIT, Math.max(1, Math.floor(limitRaw))) : 500;
    const principal = req.principal ?? null;
    const page = syncDb.pullMusicSince(principal ? principal.privateWorkspaceId : null, sinceSafe, limit, [...MUSIC_PULL_RECORD_TYPES]);
    const records = principal
      ? page.records.filter((r) => (r.ownerUserId || OWNER_USER_ID) === principal.userId)
      : page.records;
    const identity = syncDb.getServerIdentity();
    return reply.send({
      ok: true,
      records,
      nextSince: page.nextSince,
      hasMore: page.hasMore,
      seq: page.seq,
      serverId: identity.serverId,
      syncEpoch: identity.syncEpoch,
    });
  });

  // Installations of the signed-in account, including renamed, revoked and removed ones, for readable history.
  app.get('/api/music/devices', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    reply.header('Cache-Control', 'no-store');
    const principal = req.principal ?? null;
    const devices = principal
      ? authStore.listInstallationsForUser(principal.userId)
      : authStore.listInstallationsForUser(OWNER_USER_ID);
    return reply.send({ ok: true, currentDeviceId: principal?.deviceId ?? null, devices });
  });

  app.get<{ Querystring: { since?: string } }>('/api/sync/pull', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    const since = Number(req.query?.since ?? 0);
    const sinceSafe = Number.isFinite(since) ? since : 0;
    // Bulk music history is served by the paged music pull, so older clients never store it as planner records.
    const pulled = syncDb.pullSince(sinceSafe, [...MUSIC_PULL_RECORD_TYPES]);
    const principal = req.principal ?? null;

    let records = pulled.records.filter((r) => r.type !== 'music_artist_credit');
    let revokedRecordIds: string[] = [];

    if (principal) {
      const cachedShares = authStore.getActiveSharesTargetingUser(principal.userId);
      // Do NOT trust client-supplied x-planaday-profile-id header for security!
      // Filter strictly using authoritative server-verified principal & active shares.
      records = [];
      for (const r of pulled.records) {
        const perm = authStore.getEffectiveRecordPermission(principal, r, cachedShares);
        if (!perm) continue;
        records.push({
          ...r,
          ownerUserId: r.ownerUserId || OWNER_USER_ID,
          sharePermission: perm,
        });
      }
      // A revocation tombstone is not sent for a record the user can still read (overlapping or re-granted share).
      const stillReadable = new Set(records.map((r) => r.id));
      revokedRecordIds = authStore.getRevokedRecordIdsSince(principal.userId, sinceSafe).filter((id) => {
        if (stillReadable.has(id)) return false;
        const rec = syncDb.getRecordById(id);
        return !rec || authStore.getEffectiveRecordPermission(principal, rec, cachedShares) === null;
      });
    }

    const identity = syncDb.getServerIdentity();
    return reply.send({
      seq: pulled.seq,
      artistCreditVersion: 1,
      records,
      revokedRecordIds,
      alarmRecoveryVersion: 1,
      recordCount: principal ? records.length : syncDb.getStats().recordCount,
      serverId: identity.serverId,
      syncEpoch: identity.syncEpoch,
    });
  });

  app.get<{ Querystring: { deviceId?: string; token?: string } }>('/api/sync/events', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false, true))) return;
    // AUDIT-014 (prereq): Derive authoritative deviceId from authenticated principal.
    const deviceId = req.principal?.deviceId ?? (req.query?.deviceId ?? 'unknown');
    const identity = syncDb.getServerIdentity();
    const seq = syncDb.getCurrentSeq();
    reply.hijack();
    for (const [key, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(key, value);
    }
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    reply.raw.write(
      `event: connected\ndata: ${JSON.stringify({ seq, serverId: identity.serverId, syncEpoch: identity.syncEpoch })}\n\n`
    );

    const ping = setInterval(() => {
      try {
        reply.raw.write(': keepalive\n\n');
      } catch {
        clearInterval(ping);
        sseClients.delete(client);
      }
    }, 25000);

    const client = {
      deviceId,
      tokenId: req.principal?.tokenId ?? null,
      userId: req.principal?.userId ?? null,
      write: (msg: string) => reply.raw.write(msg),
      close: () => {
        clearInterval(ping);
        sseClients.delete(client);
        try { reply.raw.end(); } catch { /* ignore */ }
      },
    };
    sseClients.add(client);

    reply.raw.once('close', () => {
      clearInterval(ping);
      sseClients.delete(client);
    });
  });

  // --- Verified Immutable Binary Blob Routes (AUDIT-004 + AUDIT-035 prereq + CONT-003 + PD-015) ---
  app.put<{ Params: { hash: string } }>('/api/blobs/:hash', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    const { hash } = req.params;
    const mimeType = String(req.headers['content-type'] || 'application/octet-stream');
    if (!ALLOWED_BLOB_MIME_RE.test(mimeType)) {
      return reply.code(415).send({ ok: false, error: `Unsupported media type "${mimeType}".` });
    }

    // AUDIT-035 (prereq): Validate x-workspace-id & derive authoritative ownership BEFORE writing bytes to disk.
    let targetWorkspaceId: string | null = null;
    let shouldRegisterCustomWs = false;
    if (req.principal) {
      const rawWsHeader = req.headers['x-workspace-id'];
      if (Array.isArray(rawWsHeader)) {
        return reply.code(400).send({ ok: false, code: 'INVALID_WORKSPACE', error: 'Multiple x-workspace-id headers are not allowed.' });
      }
      const explicitWs = typeof rawWsHeader === 'string' ? rawWsHeader.trim() : '';
      if (explicitWs && !authStore.isValidWorkspaceId(explicitWs)) {
        return reply.code(400).send({ ok: false, code: 'INVALID_WORKSPACE', error: 'Invalid x-workspace-id header.' });
      }
      const resolvedWs = explicitWs || req.principal.privateWorkspaceId;
      const wsCheck = authStore.canWriteToWorkspace(req.principal, resolvedWs);
      if (!wsCheck.allowed) {
        return reply.code(403).send({
          ok: false,
          code: 'WORKSPACE_FORBIDDEN',
          error: wsCheck.error || `Not authorized to upload attachments into workspace "${resolvedWs}".`,
        });
      }
      targetWorkspaceId = resolvedWs;
      shouldRegisterCustomWs = Boolean(wsCheck.autoCreateOwner);
    }

    const rawBody = req.body;
    const buf = Buffer.isBuffer(rawBody)
      ? rawBody
      : typeof rawBody === 'string'
        ? Buffer.from(rawBody)
        : Buffer.from(JSON.stringify(rawBody ?? ''));
    const rawNameHeader = String(req.headers['x-blob-name'] || 'attachment');
    let name = rawNameHeader;
    try {
      name = decodeURIComponent(rawNameHeader);
    } catch {
      name = rawNameHeader.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120) || 'attachment';
    }
    try {
      const meta = blobStore.putBlob(hash, buf, mimeType, name);
      if (req.principal && targetWorkspaceId) {
        const uploader = req.principal;
        const shares = authStore.getActiveSharesTargetingUser(uploader.userId);
        syncDb.withTransaction(() => {
          if (shouldRegisterCustomWs) {
            authStore.registerWorkspace(targetWorkspaceId!, uploader.userId, 'custom');
          }
          authStore.recordBlobOwner(meta.hash, uploader.userId, targetWorkspaceId);
          // Records pushed before their attachment finished uploading are bound now, but only records the
          // uploader (who has just proven possession of the bytes) owns or may edit.
          if (meta.hash.length === 64) {
            for (const rec of syncDb.getRecordsReferencingBlob(meta.hash)) {
              const perm = authStore.getEffectiveRecordPermission(uploader, rec, shares);
              if (perm === 'owner' || perm === 'edit') authStore.bindBlobToRecord(meta.hash, rec.id, uploader.userId);
            }
          }
        });
      }
      return reply.code(200).send({ ok: true, meta });
    } catch (err) {
      if (err instanceof BlobStorageError) {
        return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message });
      }
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Invalid blob' });
    }
  });

  app.get<{ Params: { hash: string } }>('/api/blobs/:hash', async (req, reply) => {
    // Prompt 1.7 review: denials and misses must never be stored by a browser or proxy cache, and the
    // cache key always includes both the caller's credential and the requesting origin.
    reply.header('Cache-Control', 'no-store');
    reply.header('Vary', 'Origin, Authorization');
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const found = blobStore.getBlob(req.params.hash);
      if (!found) return reply.code(404).send({ ok: false, error: 'Blob not found' });

      // Enforce multi-user & workspace-scoped blob ACLs independently of hash knowledge.
      if (req.principal) {
        const cachedShares = authStore.getActiveSharesTargetingUser(req.principal.userId);
        const permitted = authStore.canAccessBlob(req.principal, found.meta.hash, blobRecordLookup(found.meta.hash), cachedShares);
        if (!permitted) {
          return reply.code(403).send({
            ok: false,
            error: 'Not authorized to download this private attachment.',
            code: 'BLOB_FORBIDDEN',
          });
        }
      }

      reply.header('Content-Type', found.meta.mimeType);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cache-Control', 'private, max-age=31536000, immutable');
      if (found.meta.mimeType.includes('svg')) {
        reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
      }
      return reply.send(found.data);
    } catch (err) {
      if (err instanceof BlobStorageError) {
        return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message });
      }
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Invalid blob hash' });
    }
  });

  // --- Outbound Proxy Routes (Protected by Auth + Centralized SSRF Policy PD-014) ---
  app.post<{ Body: { url: string } }>('/api/proxy/recipe', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const url = req.body?.url;
      if (!url) return reply.code(400).send({ error: 'Missing url' });
      const draft = await fetchAndParseRecipeUrl(url);
      return reply.send({ ok: true, draft });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Recipe import failed';
      const status = /blocked|prohibited|private|protocol/i.test(msg) ? 403 : 502;
      return reply.code(status).send({ ok: false, error: msg });
    }
  });

  app.post<{ Body: { url: string } }>('/api/proxy/ics', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const url = req.body?.url;
      if (!url) return reply.code(400).send({ error: 'Missing url' });
      const icsText = await fetchRemoteIcs(url);
      return reply.send({ ok: true, icsText });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ICS fetch failed';
      const status = /blocked|prohibited|private|protocol/i.test(msg) ? 403 : 502;
      return reply.code(status).send({ ok: false, error: msg });
    }
  });

  app.get<{ Params: { code: string } }>('/api/proxy/barcode/:code', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    return reply.send(await lookupBarcodeOpenFoodFacts(req.params.code));
  });

  // --- Authenticated Home Assistant Official API Proxy (avoids browser CORS; always uses user's HA token) ---
  type HaReadBody = { baseUrl: string; token: string; includeIdentity?: boolean };
  const haProxyIdentity = async ({ baseUrl, token, includeIdentity }: HaReadBody) => {
    if (includeIdentity !== true) return {};
    const config = await haProxyRequest<{ location_name?: string; version?: string }>(
      { baseUrl, token }, '/api/config', { allowedOrigins: homeAssistantOrigins },
    );
    return config.ok ? { locationName: config.data?.location_name, version: config.data?.version } : {};
  };
  app.post<{ Body: HaReadBody }>('/api/ha/test', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const { baseUrl, token } = req.body ?? {};
      const res = await haProxyRequest<{ message?: string }>({ baseUrl, token }, '/api/', { allowedOrigins: homeAssistantOrigins });
      if (!res.ok) return reply.code(res.status >= 400 ? res.status : 502).send({ ok: false, error: res.error });
      return reply.send({ ok: true, message: res.data?.message || 'Home Assistant API online', ...await haProxyIdentity(req.body) });
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Invalid HA request' });
    }
  });

  app.post<{ Body: HaReadBody }>('/api/ha/states', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const { baseUrl, token } = req.body ?? {};
      const res = await haProxyRequest<unknown[]>({ baseUrl, token }, '/api/states', { allowedOrigins: homeAssistantOrigins });
      if (!res.ok) return reply.code(res.status >= 400 ? res.status : 502).send({ ok: false, error: res.error });
      if (!Array.isArray(res.data)) return reply.code(502).send({ ok: false, error: 'Home Assistant returned an invalid states response.' });
      return reply.send({ ok: true, states: res.data, ...await haProxyIdentity(req.body) });
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Invalid HA request' });
    }
  });

  app.post<{ Body: { baseUrl: string; token: string; domain: string; service: string; serviceData?: Record<string, unknown> } }>(
    '/api/ha/call-service',
    async (req, reply) => {
      if (!(await requireAuthGuard(req, reply, false))) return;
      try {
        const { baseUrl, token, domain, service, serviceData = {} } = req.body ?? {};
        if (!domain || !service || !/^[a-z0-9_]+$/i.test(domain) || !/^[a-z0-9_]+$/i.test(service)) {
          return reply.code(400).send({ ok: false, error: 'Invalid Home Assistant domain or service name.' });
        }
        const res = await haProxyRequest({ baseUrl, token }, `/api/services/${domain}/${service}`, {
          method: 'POST',
          body: serviceData,
          allowedOrigins: homeAssistantOrigins,
        });
        if (!res.ok) return reply.code(res.status >= 400 ? res.status : 502).send({ ok: false, error: res.error });
        return reply.send({ ok: true, result: res.data });
      } catch (err) {
        return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Invalid HA service call' });
      }
    }
  );

  // --- Authenticated Navidrome (Subsonic / OpenSubsonic) Proxy Routes ---
  // Keeps Navidrome credentials out of browser URLs/logs and passes HTTP Range headers for seeking.
  app.post<{
    Body: {
      baseUrl: string;
      username: string;
      password: string;
      authMode?: 'token' | 'legacy';
      endpoint: string;
      params?: Record<string, string | number | boolean | Array<string | number> | undefined>;
      timeoutMs?: number;
    };
  }>('/api/navidrome/rest', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const { baseUrl, username, password, authMode, endpoint, params = {}, timeoutMs } = req.body ?? {};
      if (!baseUrl || !username || !password || !endpoint) {
        return reply.code(400).send({ ok: false, error: 'Missing Navidrome target or endpoint.' });
      }
      const res = await navidromeRestRequest({ baseUrl, username, password, authMode }, endpoint, params, timeoutMs, navidromeOrigins);
      if (!res.ok) return reply.code(res.status >= 400 ? res.status : 502).send({ ok: false, error: res.error });
      return reply.send({ ok: true, data: res.data });
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Navidrome proxy error' });
    }
  });

  app.post<{
    Body: {
      baseUrl: string;
      username: string;
      password: string;
      authMode?: 'token' | 'legacy';
      endpoint: 'stream' | 'download' | 'getCoverArt';
      params?: Record<string, string | number | boolean | undefined>;
    };
  }>('/api/navidrome/ticket', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    try {
      const { baseUrl, username, password, authMode, endpoint, params = {} } = req.body ?? {};
      if (!baseUrl || !username || !password || !['stream', 'download', 'getCoverArt'].includes(endpoint)) {
        return reply.code(400).send({ ok: false, error: 'Invalid Navidrome media ticket request.' });
      }
      const ownerId = req.principal?.userId ?? OWNER_USER_ID;
      const ticket = issueNavidromeMediaTicket(ownerId, { baseUrl, username, password, authMode }, endpoint,
        params, req.principal?.tokenId ?? null, navidromeOrigins);
      return reply.send({ ok: true, ticket, urlPath: `/api/navidrome/media/${ticket}` });
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : 'Ticket error' });
    }
  });

  app.get<{ Params: { ticket: string } }>('/api/navidrome/media/:ticket', async (req, reply) => {
    const entry = resolveNavidromeMediaTicket(req.params.ticket);
    if (!entry || (entry.tokenId
      ? !authStore.isDeviceTokenActive(entry.tokenId, entry.ownerUserId)
      : authStore.isAuthEnforced())) {
      return reply.code(404).send({ ok: false, error: 'Media stream ticket expired or invalid.' });
    }
    const controller = new AbortController();
    reply.raw.once('close', () => controller.abort());
    try {
      const upstreamUrl = new URL(buildSubsonicRestUrl(entry.target, entry.endpoint, entry.params));
      requireIntegrationOrigin(upstreamUrl, navidromeOrigins);
      const reqHeaders: Record<string, string> = {};
      if (typeof req.headers.range === 'string') reqHeaders.Range = req.headers.range;
      if (typeof req.headers['if-range'] === 'string') reqHeaders['If-Range'] = req.headers['if-range'];
      const upstream = await openIntegrationResponse(upstreamUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers: reqHeaders, signal: controller.signal, timeoutMs: 30_000,
      });
      const status = upstream.statusCode ?? 502;
      if (status !== 200 && status !== 206) {
        if (status === 416 && upstream.headers['content-range']) reply.header('Content-Range', upstream.headers['content-range']);
        upstream.destroy();
        return reply.code(status >= 400 ? status : 502).send({ ok: false, error: `Upstream Navidrome HTTP ${status}` });
      }
      const ct = upstream.headers['content-type'];
      const accepted = entry.endpoint === 'getCoverArt' ? /^image\/(?:jpeg|png|webp|gif|avif)(?:;|$)/i
        : /^(?:audio\/[a-z0-9.+-]+|video\/mp4|application\/(?:ogg|octet-stream))(?:;|$)/i;
      if (!ct || !accepted.test(ct) || (upstream.headers['content-encoding'] && upstream.headers['content-encoding'] !== 'identity')) {
        upstream.destroy();
        return reply.code(502).send({ ok: false, error: 'Navidrome returned an unexpected media representation.' });
      }
      reply.code(status);
      reply.header('Content-Type', ct);
      reply.header('X-Content-Type-Options', 'nosniff');
      for (const name of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
        if (upstream.headers[name]) reply.header(name, upstream.headers[name]);
      }
      reply.header('Cache-Control', 'private, no-store');
      return reply.send(upstream);
    } catch (err) {
      if (!reply.raw.destroyed) return reply.code(502).send({ ok: false, error: 'Navidrome media fetch failed.' });
    }
  });

  app.get('/api/push-config', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    return reply.header('Cache-Control', 'no-store').send(alarmScheduler.publicConfig());
  });
  app.get('/api/push-config/diagnostics', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    if (!req.principal) return reply.code(401).send({ ok: false, error: 'Sign in as the server owner.' });
    reply.header('Cache-Control', 'no-store');
    return { ok: true, ...alarmScheduler.diagnostics() };
  });

  app.post<{
    Body: {
      ntfyPushUrl?: string;
      timeZone?: string;
      notifyTimers?: boolean;
      notifyAlarms?: boolean;
      notifyEvents?: boolean;
      eventLeadMinutes?: number;
      notifyChores?: boolean;
      choreReminderTime?: string;
    };
  }>('/api/push-config', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    reply.header('Cache-Control', 'no-store');
    try {
      alarmScheduler.setConfig(req.body ?? {});
      return { ok: true, config: alarmScheduler.publicConfig() };
    } catch {
      return reply.code(409).send({ ok: false, error: 'Configure the server relay key or update the destination on the Docker host first.' });
    }
  });

  app.post('/api/push-config/test', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, true))) return;
    return reply.send(await alarmScheduler.testDelivery());
  });

  // --- Optional Self-Hosted NVIDIA GPU Acceleration Bridge Routes (v4.2.0 §6, Protected by Auth) ---
  app.get('/api/gpu/status', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    return reply.send(await gpuBridge.getStatus());
  });

  app.get('/api/gpu/jobs', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    return reply.send(await gpuBridge.listJobs());
  });

  app.post<{ Params: { id: string } }>('/api/gpu/jobs/:id/cancel', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    return reply.send(await gpuBridge.cancelJob(req.params.id));
  });

  app.post<{
    Body: { imageBase64: string; mimeType?: string; language?: string; model?: string; priority?: string };
  }>('/api/gpu/ocr', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    if (!req.body?.imageBase64) return reply.code(400).send({ ok: false, error: 'Missing imageBase64 payload' });
    return reply.send(await gpuBridge.runOcr(req.body));
  });

  app.post<{
    Body: {
      imageBase64: string;
      mimeType?: string;
      shadowReduction?: boolean;
      noiseReduction?: boolean;
      bwMode?: boolean;
      contrastBoost?: number;
      priority?: string;
    };
  }>('/api/gpu/enhance', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    if (!req.body?.imageBase64) return reply.code(400).send({ ok: false, error: 'Missing imageBase64 payload' });
    return reply.send(await gpuBridge.runEnhance(req.body));
  });

  app.post<{ Body: { texts: string[]; priority?: string } }>('/api/gpu/embed', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    if (!Array.isArray(req.body?.texts)) return reply.code(400).send({ ok: false, error: 'Missing texts array' });
    return reply.send(await gpuBridge.runEmbed(req.body));
  });

  app.post('/api/gpu/benchmark', async (req, reply) => {
    if (!(await requireAuthGuard(req, reply, false))) return;
    return reply.send(await gpuBridge.runBenchmark());
  });

  // Serve built Vite PWA statically when dist/ exists
  if (fs.existsSync(staticDir)) {
    await app.register(fastifyStatic, {
      root: staticDir,
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('preClose', async () => {
    closing = true;
    clearInterval(dailyBackupTimer);
    for (const client of Array.from(sseClients)) {
      client.close();
    }
    await alarmScheduler.stop();
  });

  return { app, syncDb, blobStore, authStore };
}

// Direct CLI boot
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  async function run() {
    const port = Number(process.env.PORT ?? 3000);
    const host = process.env.HOST ?? '0.0.0.0';
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !host.trim()) throw new Error('Set a valid HOST and PORT.');
    let setupCode: string | undefined;
    const { app } = await buildDayplanaServer({ onSetupCode: code => { setupCode = code; } });
    let shutdown: Promise<void> | undefined;
    const stop = () => {
      shutdown ??= (async () => {
        const deadline = setTimeout(() => {
          logServerEvent('shutdown_deadline');
          process.exit(1);
        }, 8000).unref();
        try {
          await app.close();
        } catch {
          logServerEvent('shutdown_failed');
          process.exitCode = 1;
        } finally {
          clearTimeout(deadline);
        }
      })();
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    try {
      const address = await app.listen({ port, host });
      if (!shutdown) {
        console.log(`Planaday Sync Server v${PLANADAY_SERVER_VERSION} running at ${address}`);
        if (setupCode) console.log(`Planaday first-owner setup code: ${setupCode}`);
      }
    } catch (error) {
      await app.close();
      throw error;
    }
  }
  run().catch(error => {
    console.error('Failed to start Planaday server:', startupFailureMessage(error));
    process.exitCode = 1;
  });
}
