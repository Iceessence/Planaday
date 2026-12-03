// Planaday Application-Layer Multi-User Authentication, Family Sharing & Authorization
// Uses Node built-in crypto (scryptSync + SHA-256 token hashing + timingSafeEqual) with SQLite persistence.

import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerLifeRecord } from './db.js';

export type AuthRole = 'owner' | 'member';
export type SharePermission = 'read' | 'edit';
export type ShareResourceType = 'record' | 'calendar' | 'collection' | 'workspace';

export class OwnerSetupError extends Error {
  constructor(public readonly code: 'SETUP_COMPLETE' | 'SETUP_CODE_REQUIRED', message: string) {
    super(message);
  }
}

export interface AuthenticatedPrincipal {
  tokenId: string;
  userId: string;
  username: string;
  displayName: string;
  deviceId: string;
  label: string;
  role: AuthRole;
  privateWorkspaceId: string;
  allowedWorkspaces: string[] | null; // null = owner unscoped (still enforces other users' private records!)
}

export interface DeviceTokenSummary {
  tokenId: string;
  userId: string;
  deviceId: string;
  label: string;
  role: AuthRole;
  allowedWorkspaces: string[] | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface UserAccountSummary {
  userId: string;
  username: string;
  displayName: string;
  role: AuthRole;
  privateWorkspaceId: string;
  createdAt: string;
  disabledAt: string | null;
}

export interface ResourceShareRecord {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerUserId: string;
  targetUserId: string;
  permission: SharePermission;
  label?: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface InvitationGrantSpec {
  resourceType: ShareResourceType;
  resourceId: string;
  permission: SharePermission;
  label?: string;
}

export interface FamilyInvitationSummary {
  inviteId: string;
  createdBy: string;
  label: string;
  targetRole: AuthRole;
  grantedShares: InvitationGrantSpec[];
  createdAt: string;
  expiresAt: string;
  redeemedBy: string | null;
  redeemedAt: string | null;
  revokedAt: string | null;
}

export interface ShareActivityEntry {
  id: number;
  at: string;
  actorUserId: string;
  actorName: string;
  action: string;
  resourceType: string;
  resourceId: string;
  detail: string;
}

export const OWNER_USER_ID = 'usr_owner';
/** Domain separators for the endpoint identity proof. The client in src/core/syncEndpointProof.ts uses the same values. */
export const ENDPOINT_PROOF_LOOKUP_PREFIX = 'planaday-endpoint-proof-lookup-v1:';
export const ENDPOINT_PROOF_CONTEXT = 'planaday-endpoint-proof-v1';
const DEFAULT_OWNER_WORKSPACES = ['ws_personal', 'ws_work', 'ws_lab', 'ws_family', 'ws_home'] as const;
const VALID_WORKSPACE_ID_RE = /^[a-zA-Z0-9._:-]{1,120}$/;

export interface WorkspaceWriteDecision {
  allowed: boolean;
  ownerUserId: string | null;
  autoCreateOwner?: boolean;
  error?: string;
}

/** Record access used by blob authorization: bound records by id, and legacy digest references. */
export interface BlobRecordLookup {
  byIds: (ids: string[]) => ServerLifeRecord[];
  referencing: () => ServerLifeRecord[];
}

/** Distinct 64-character SHA-256 digests mentioned anywhere in a record's JSON (lower case, capped). */
export function extractBlobHashes(json: string, limit = 200): string[] {
  const out = new Set<string>();
  for (const m of json.matchAll(/(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])/gi)) {
    out.add(m[0].toLowerCase());
    if (out.size >= limit) break;
  }
  return [...out];
}

export interface RecordCapabilities {
  perm: 'owner' | 'edit' | 'read' | null;
  canRead: boolean;
  canEdit: boolean;
  canDelete: boolean;
  isOwner: boolean;
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function hashPassphrase(passphrase: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passphrase, salt, 64).toString('hex');
  return { hash: derived, salt };
}

function verifyPassphrase(passphrase: string, salt: string, expectedHex: string): boolean {
  const actual = crypto.scryptSync(passphrase, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

export class ServerAuthStore {
  private readonly requireAuthByConfig: boolean;

  constructor(private readonly db: DatabaseSync, requireAuth = true) {
    this.requireAuthByConfig = requireAuth || process.env.PLANADAY_AUTH_REQUIRED === 'true';
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS auth_owner (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        owner_name TEXT NOT NULL,
        pass_salt TEXT NOT NULL,
        pass_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS auth_users (
        user_id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL,
        pass_salt TEXT NOT NULL,
        pass_hash TEXT NOT NULL,
        private_workspace_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        disabled_at TEXT
      );
      CREATE TABLE IF NOT EXISTS auth_device_tokens (
        token_id TEXT PRIMARY KEY,
        token_hash TEXT UNIQUE NOT NULL,
        user_id TEXT,
        device_id TEXT NOT NULL,
        label TEXT NOT NULL,
        role TEXT NOT NULL,
        allowed_workspaces TEXT,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT,
        removed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS auth_device_names (
        user_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        label TEXT NOT NULL,
        PRIMARY KEY (user_id, device_id)
      );
      CREATE TABLE IF NOT EXISTS auth_token_rotations (
        token_id TEXT PRIMARY KEY,
        rotation_id TEXT UNIQUE NOT NULL,
        challenge TEXT,
        replacement_hash TEXT UNIQUE NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS auth_pairing_codes (
        code_hash TEXT PRIMARY KEY,
        user_id TEXT,
        role TEXT NOT NULL,
        allowed_workspaces TEXT,
        label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT
      );
      CREATE TABLE IF NOT EXISTS auth_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        event TEXT NOT NULL,
        actor TEXT NOT NULL,
        detail TEXT
      );
      CREATE TABLE IF NOT EXISTS resource_shares (
        share_id TEXT PRIMARY KEY,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        owner_user_id TEXT NOT NULL,
        target_user_id TEXT NOT NULL,
        permission TEXT NOT NULL,
        label TEXT,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_shares_target ON resource_shares(target_user_id, revoked_at);
      CREATE INDEX IF NOT EXISTS idx_shares_owner ON resource_shares(owner_user_id, revoked_at);
      CREATE TABLE IF NOT EXISTS family_invitations (
        invite_id TEXT PRIMARY KEY,
        code_hash TEXT UNIQUE NOT NULL,
        created_by TEXT NOT NULL,
        label TEXT NOT NULL,
        target_role TEXT NOT NULL,
        granted_shares_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        redeemed_by TEXT,
        redeemed_at TEXT,
        revoked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS share_activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        actor_user_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        detail TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS revocation_tombstones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seq INTEGER NOT NULL,
        target_user_id TEXT NOT NULL,
        record_id TEXT NOT NULL,
        revoked_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tombstones_user_seq ON revocation_tombstones(target_user_id, seq);
      CREATE TABLE IF NOT EXISTS blob_owners (
        hash TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        workspace_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        workspace_id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workspaces_owner ON workspaces(owner_user_id);
      CREATE TABLE IF NOT EXISTS blob_access (
        hash TEXT NOT NULL,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (hash, user_id, workspace_id)
      );
      CREATE INDEX IF NOT EXISTS idx_blob_access_user ON blob_access(user_id, hash);
      CREATE TABLE IF NOT EXISTS blob_record_refs (
        hash TEXT NOT NULL,
        record_id TEXT NOT NULL,
        bound_by_user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (hash, record_id)
      );
      CREATE INDEX IF NOT EXISTS idx_blob_record_refs_record ON blob_record_refs(record_id);
      CREATE TABLE IF NOT EXISTS server_migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL,
        detail TEXT
      );
    `);

    // Safe additive column migrations for existing databases
    const tokCols = new Set((this.db.prepare('PRAGMA table_info(auth_device_tokens)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!tokCols.has('user_id')) {
      this.db.exec('ALTER TABLE auth_device_tokens ADD COLUMN user_id TEXT');
    }
    if (!tokCols.has('removed_at')) {
      this.db.exec('ALTER TABLE auth_device_tokens ADD COLUMN removed_at TEXT');
    }
    const pairCols = new Set((this.db.prepare('PRAGMA table_info(auth_pairing_codes)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!pairCols.has('user_id')) {
      this.db.exec('ALTER TABLE auth_pairing_codes ADD COLUMN user_id TEXT');
    }

    // Auto-sync existing auth_owner row into auth_users as usr_owner
    this.syncOwnerRowToUsers();
    // Deterministically populate authoritative workspace ownership & multi-owner blob access
    this.migrateWorkspaceOwnershipAndBlobAccess();
    // Prompt 1.6 review: bind existing records to the attachments their authors could already reach.
    this.migrateBlobRecordBindings();
    this.db.prepare('DELETE FROM auth_token_rotations WHERE expires_at <= ?').run(Date.now());

    // Optional deterministic bootstrap via env var PLANADAY_OWNER_TOKEN for headless Docker deployments
    const envToken = process.env.PLANADAY_OWNER_TOKEN?.trim();
    if (envToken && envToken.length >= 16) {
      const th = hashToken(envToken);
      const exists = this.db.prepare('SELECT 1 FROM auth_device_tokens WHERE token_hash = ?').get(th);
      if (!exists) {
        const now = new Date().toISOString();
        this.db
          .prepare('INSERT OR IGNORE INTO auth_owner (id, owner_name, pass_salt, pass_hash, created_at) VALUES (1, ?, ?, ?, ?)')
          .run('Owner', 'env-bootstrap', hashToken(`env:${envToken}`), now);
        this.syncOwnerRowToUsers();
        this.db
          .prepare(
            'INSERT INTO auth_device_tokens (token_id, token_hash, user_id, device_id, label, role, allowed_workspaces, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .run(`tok_env_${th.slice(0, 8)}`, th, OWNER_USER_ID, 'env-owner', 'Docker Env Owner Token', 'owner', null, now);
      }
    }
  }

  private syncOwnerRowToUsers(): void {
    const owner = this.db
      .prepare('SELECT owner_name, pass_salt, pass_hash, created_at FROM auth_owner WHERE id = 1')
      .get() as { owner_name: string; pass_salt: string; pass_hash: string; created_at: string } | undefined;
    if (!owner) return;
    const exists = this.db.prepare('SELECT 1 FROM auth_users WHERE user_id = ?').get(OWNER_USER_ID);
    if (!exists) {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO auth_users (user_id, username, display_name, role, pass_salt, pass_hash, private_workspace_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(OWNER_USER_ID, 'owner', owner.owner_name || 'Owner', 'owner', owner.pass_salt, owner.pass_hash, 'ws_personal', owner.created_at);
    }
  }

  /**
   * AUDIT-010 + AUDIT-004: Deterministic, idempotent additive migration populating authoritative
   * workspace ownership and multi-user blob_access grants from existing tables without modifying
   * or deleting legacy records, and without assigning ambiguous legacy workspaces to members.
   */
  private migrateWorkspaceOwnershipAndBlobAccess(): void {
    const now = new Date().toISOString();
    const insertWs = this.db.prepare(
      'INSERT OR IGNORE INTO workspaces (workspace_id, owner_user_id, kind, created_at) VALUES (?, ?, ?, ?)'
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const wsId of DEFAULT_OWNER_WORKSPACES) {
        insertWs.run(wsId, OWNER_USER_ID, 'owner_default', now);
      }

      const users = this.db
        .prepare('SELECT user_id, private_workspace_id, created_at FROM auth_users')
        .all() as Array<{ user_id: string; private_workspace_id: string; created_at: string }>;
      const privateWsToUser = new Map<string, string>();
      for (const u of users) {
        if (u.private_workspace_id) {
          privateWsToUser.set(u.private_workspace_id, u.user_id);
          insertWs.run(u.private_workspace_id, u.user_id, 'private', u.created_at || now);
        }
      }

      // Safely derive workspace ownership for any pre-existing legacy records lacking explicit workspace registration
      const hasRecordsTable = Boolean(
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'records'").get()
      );
      if (hasRecordsTable) {
        const recordCols = new Set(
          (this.db.prepare('PRAGMA table_info(records)').all() as Array<{ name: string }>).map((c) => c.name)
        );
        const rows = recordCols.has('owner_user_id')
          ? (this.db
              .prepare(
                "SELECT workspace_id, COALESCE(NULLIF(owner_user_id, ''), ?) AS resolved_owner FROM records WHERE workspace_id IS NOT NULL AND workspace_id != '' GROUP BY workspace_id, resolved_owner"
              )
              .all(OWNER_USER_ID) as Array<{ workspace_id: string; resolved_owner: string }>)
          : (this.db
              .prepare(
                "SELECT DISTINCT workspace_id, ? AS resolved_owner FROM records WHERE workspace_id IS NOT NULL AND workspace_id != ''"
              )
              .all(OWNER_USER_ID) as Array<{ workspace_id: string; resolved_owner: string }>);

        const ownersByWorkspace = new Map<string, Set<string>>();
        for (const r of rows) {
          const wsId = r.workspace_id.trim();
          if (!wsId || !VALID_WORKSPACE_ID_RE.test(wsId)) continue;
          let set = ownersByWorkspace.get(wsId);
          if (!set) {
            set = new Set<string>();
            ownersByWorkspace.set(wsId, set);
          }
          set.add(r.resolved_owner);
        }

        for (const [wsId, ownerSet] of ownersByWorkspace) {
          const explicitPrivateOwner = privateWsToUser.get(wsId);
          if (explicitPrivateOwner) {
            insertWs.run(wsId, explicitPrivateOwner, 'private', now);
            continue;
          }
          // Never assign foreign ws_user_* prefixes to another user
          if (wsId.startsWith('ws_user_')) continue;
          if (ownerSet.size === 1) {
            const [singleOwner] = [...ownerSet];
            insertWs.run(wsId, singleOwner, 'legacy_migrated', now);
          } else if (ownerSet.has(OWNER_USER_ID)) {
            // Ambiguous legacy workspace containing owner records defaults safely to OWNER_USER_ID, never to a member
            insertWs.run(wsId, OWNER_USER_ID, 'legacy_migrated', now);
          }
        }
      }

      // Backfill blob_access from legacy blob_owners idempotently
      this.db
        .prepare(
          "INSERT OR IGNORE INTO blob_access (hash, user_id, workspace_id, created_at) SELECT hash, owner_user_id, COALESCE(NULLIF(workspace_id, ''), 'ws_personal'), created_at FROM blob_owners"
        )
        .run();

      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  /** Lists applied one-time server migrations for diagnostics (names and dates only). */
  public listServerMigrations(): Array<{ name: string; appliedAt: string; detail: string | null }> {
    return (this.db.prepare('SELECT name, applied_at, detail FROM server_migrations ORDER BY applied_at').all() as Array<{
      name: string;
      applied_at: string;
      detail: string | null;
    }>).map((r) => ({ name: r.name, appliedAt: r.applied_at, detail: r.detail }));
  }

  /** User-level principal (no device narrowing), for evaluating stored relationships such as share overlaps. */
  public userLevelPrincipal(userId: string): AuthenticatedPrincipal {
    return this.userPrincipal(userId);
  }

  private userPrincipal(userId: string): AuthenticatedPrincipal {
    return {
      tokenId: 'migration',
      userId,
      deviceId: 'migration',
      label: 'migration',
      role: userId === OWNER_USER_ID ? 'owner' : 'member',
      allowedWorkspaces: null,
      privateWorkspaceId: '',
    } as unknown as AuthenticatedPrincipal;
  }

  /**
   * Prompt 1.6 review of AUDIT-004/035: one-time, additive backfill of blob_record_refs. A 64-character
   * attachment is bound to an existing record when a user who uploaded those bytes owns that record, uploaded
   * them into the record's workspace, or can edit the record. A record that only mentions a digest is not bound.
   * Nothing is deleted. Recorded in server_migrations so it runs once.
   */
  private migrateBlobRecordBindings(): void {
    const name = 'p16_blob_record_refs_v1';
    if (this.db.prepare('SELECT 1 FROM server_migrations WHERE name = ?').get(name)) return;
    const hasRecords = Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'records'").get());
    const grants = this.db.prepare('SELECT hash, user_id, workspace_id FROM blob_access').all() as Array<{
      hash: string;
      user_id: string;
      workspace_id: string;
    }>;
    const byHash = new Map<string, Array<{ userId: string; workspaceId: string }>>();
    for (const g of grants) {
      if (g.hash.length !== 64) continue;
      const list = byHash.get(g.hash) ?? [];
      list.push({ userId: g.user_id, workspaceId: g.workspace_id });
      byHash.set(g.hash, list);
    }
    let bound = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (hasRecords && byHash.size > 0) {
        const insert = this.db.prepare(
          'INSERT OR IGNORE INTO blob_record_refs (hash, record_id, bound_by_user_id, created_at) VALUES (?, ?, ?, ?)'
        );
        const now = new Date().toISOString();
        const shareCache = new Map<string, ResourceShareRecord[]>();
        const rows = this.db.prepare('SELECT json_data FROM records').iterate() as Iterable<{ json_data: string }>;
        for (const row of rows) {
          const hashes = extractBlobHashes(row.json_data).filter((h) => byHash.has(h));
          if (hashes.length === 0) continue;
          let rec: ServerLifeRecord;
          try {
            rec = JSON.parse(row.json_data) as ServerLifeRecord;
          } catch {
            continue;
          }
          const recordOwner = rec.ownerUserId || OWNER_USER_ID;
          for (const h of hashes) {
            const holder = byHash.get(h)!.find((g) => {
              if (g.userId === recordOwner || g.workspaceId === rec.workspaceId) return true;
              if (!shareCache.has(g.userId)) shareCache.set(g.userId, this.getActiveSharesTargetingUser(g.userId));
              const perm = this.getEffectiveRecordPermission(this.userPrincipal(g.userId), rec, shareCache.get(g.userId));
              return perm === 'owner' || perm === 'edit';
            });
            if (holder) {
              insert.run(h, rec.id, holder.userId, now);
              bound++;
            }
          }
        }
      }
      this.db
        .prepare('INSERT INTO server_migrations (name, applied_at, detail) VALUES (?, ?, ?)')
        .run(name, new Date().toISOString(), `bound=${bound}`);
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  public isBlobBoundToRecord(hash: string, recordId: string): boolean {
    return Boolean(
      this.db.prepare('SELECT 1 FROM blob_record_refs WHERE hash = ? AND record_id = ?').get(hash.toLowerCase(), recordId)
    );
  }

  public getBoundRecordIds(hash: string): string[] {
    return (this.db.prepare('SELECT record_id FROM blob_record_refs WHERE hash = ?').all(hash.toLowerCase()) as Array<{
      record_id: string;
    }>).map((r) => r.record_id);
  }

  public bindBlobToRecord(hash: string, recordId: string, userId: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO blob_record_refs (hash, record_id, bound_by_user_id, created_at) VALUES (?, ?, ?, ?)')
      .run(hash.toLowerCase(), recordId, userId, new Date().toISOString());
  }

  /** True when attachment bytes have been recorded for this hash (any uploader). */
  public isKnownBlob(hash: string): boolean {
    const clean = hash.toLowerCase();
    return Boolean(
      this.db.prepare('SELECT 1 FROM blob_access WHERE hash = ? LIMIT 1').get(clean) ||
        this.db.prepare('SELECT 1 FROM blob_owners WHERE hash = ? LIMIT 1').get(clean)
    );
  }

  public isOwnerInitialized(): boolean {
    const row = this.db.prepare('SELECT 1 FROM auth_owner WHERE id = 1').get();
    return Boolean(row);
  }

  /** Rotate only while uninitialized. The plaintext is returned once to the process operator. */
  public issueInitialSetupCode(): string | null {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('CREATE TABLE IF NOT EXISTS auth_initial_setup (id INTEGER PRIMARY KEY CHECK (id = 1), code_hash TEXT NOT NULL)');
      if (this.isOwnerInitialized()) {
        this.db.prepare('DELETE FROM auth_initial_setup WHERE id = 1').run();
        this.db.exec('COMMIT');
        return null;
      }
      const code = crypto.randomBytes(24).toString('base64url');
      this.db.prepare(`INSERT INTO auth_initial_setup (id, code_hash) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash`).run(hashToken(code));
      this.db.exec('COMMIT');
      return code;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public isAuthEnforced(): boolean {
    return this.requireAuthByConfig || this.isOwnerInitialized();
  }

  public logAudit(event: string, actor: string, detail = ''): void {
    this.db
      .prepare('INSERT INTO auth_audit_log (at, event, actor, detail) VALUES (?, ?, ?, ?)')
      .run(new Date().toISOString(), event, actor, detail.slice(0, 300));
  }

  public setupOwner(
    setupCode: string,
    ownerName: string,
    passphrase: string,
    deviceId: string,
    deviceLabel = 'Primary Owner Device'
  ): { token: string; tokenId: string; ownerName: string; userId: string } {
    if (!passphrase || passphrase.length < 8) {
      throw new Error('Owner passphrase must be at least 8 characters.');
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.isOwnerInitialized()) throw new OwnerSetupError('SETUP_COMPLETE', 'Owner setup is complete. Sign in or pair this device.');
      const row = this.db.prepare('SELECT code_hash FROM auth_initial_setup WHERE id = 1').get() as { code_hash: string } | undefined;
      if (!row || !/^[a-f0-9]{64}$/.test(row.code_hash) ||
          !crypto.timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(hashToken(setupCode), 'hex'))) {
        throw new OwnerSetupError('SETUP_CODE_REQUIRED', 'Enter the current setup code from the server console.');
      }
      const cleanName = ownerName.trim() || 'Owner';
      const { hash, salt } = hashPassphrase(passphrase);
      this.db.prepare('INSERT INTO auth_owner (id, owner_name, pass_salt, pass_hash, created_at) VALUES (1, ?, ?, ?, ?)')
        .run(cleanName, salt, hash, new Date().toISOString());
      this.syncOwnerRowToUsers();
      const issued = this.issueDeviceToken(deviceId || 'owner-primary', deviceLabel, 'owner', null, OWNER_USER_ID);
      this.logAudit('owner_setup', issued.tokenId, 'Initialized first owner');
      this.db.prepare('DELETE FROM auth_initial_setup WHERE id = 1').run();
      this.db.exec('COMMIT');
      return { token: issued.token, tokenId: issued.tokenId, ownerName: cleanName, userId: OWNER_USER_ID };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public signInOwner(
    passphrase: string,
    deviceId: string,
    deviceLabel = 'Paired Owner Device'
  ): { token: string; tokenId: string; userId: string } {
    const row = this.db.prepare('SELECT pass_salt, pass_hash FROM auth_owner WHERE id = 1').get() as
      | { pass_salt: string; pass_hash: string }
      | undefined;
    if (!row || row.pass_salt === 'env-bootstrap') {
      throw new Error('Owner passphrase sign-in is not configured.');
    }
    if (!verifyPassphrase(passphrase, row.pass_salt, row.pass_hash)) {
      this.logAudit('signin_failed', deviceId || 'unknown', 'Invalid passphrase');
      throw new Error('Invalid owner passphrase.');
    }
    this.syncOwnerRowToUsers();
    const issued = this.issueDeviceToken(deviceId || `dev_${Date.now().toString(36)}`, deviceLabel, 'owner', null, OWNER_USER_ID);
    this.logAudit('signin_ok', issued.tokenId, deviceLabel);
    return { ...issued, userId: OWNER_USER_ID };
  }

  public createUserAccount(opts: {
    username: string;
    displayName: string;
    passphrase: string;
    role?: AuthRole;
    createdBy?: string;
  }): UserAccountSummary {
    const username = normalizeUsername(opts.username);
    if (!username || username.length < 2) {
      throw new Error('Username must be at least 2 alphanumeric characters.');
    }
    if (!opts.passphrase || opts.passphrase.length < 8) {
      throw new Error('Passphrase must be at least 8 characters.');
    }
    const existing = this.db.prepare('SELECT 1 FROM auth_users WHERE username = ?').get(username);
    if (existing) {
      throw new Error(`Username "${username}" is already registered.`);
    }
    const userId = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const privateWorkspaceId = `ws_user_${userId.slice(4)}`;
    const displayName = opts.displayName.trim() || username;
    const role: AuthRole = opts.role === 'owner' ? 'owner' : 'member';
    const { hash, salt } = hashPassphrase(opts.passphrase);
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO auth_users (user_id, username, display_name, role, pass_salt, pass_hash, private_workspace_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(userId, username, displayName, role, salt, hash, privateWorkspaceId, now);
    this.db
      .prepare('INSERT OR IGNORE INTO workspaces (workspace_id, owner_user_id, kind, created_at) VALUES (?, ?, ?, ?)')
      .run(privateWorkspaceId, userId, 'private', now);
    this.logAudit('user_created', opts.createdBy || OWNER_USER_ID, `user=${username} (${userId})`);
    return { userId, username, displayName, role, privateWorkspaceId, createdAt: now, disabledAt: null };
  }

  public signInUser(
    usernameRaw: string,
    passphrase: string,
    deviceId: string,
    deviceLabel = 'Family Device'
  ): { token: string; tokenId: string; user: UserAccountSummary } {
    const username = normalizeUsername(usernameRaw);
    const row = this.db
      .prepare(
        'SELECT user_id, username, display_name, role, pass_salt, pass_hash, private_workspace_id, created_at, disabled_at FROM auth_users WHERE username = ?'
      )
      .get(username) as
      | {
          user_id: string;
          username: string;
          display_name: string;
          role: AuthRole;
          pass_salt: string;
          pass_hash: string;
          private_workspace_id: string;
          created_at: string;
          disabled_at: string | null;
        }
      | undefined;
    if (!row || row.disabled_at || row.pass_salt === 'env-bootstrap') {
      throw new Error('Invalid username or passphrase.');
    }
    if (!verifyPassphrase(passphrase, row.pass_salt, row.pass_hash)) {
      this.logAudit('user_signin_failed', username, deviceId || 'unknown');
      throw new Error('Invalid username or passphrase.');
    }
    // User-level workspace ownership & active shares strictly govern access; null means no extra device-level narrowing.
    const issued = this.issueDeviceToken(deviceId || `dev_${Date.now().toString(36)}`, deviceLabel, row.role, null, row.user_id);
    this.logAudit('user_signin_ok', row.user_id, `${username} on ${deviceLabel}`);
    return {
      ...issued,
      user: {
        userId: row.user_id,
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        privateWorkspaceId: row.private_workspace_id,
        createdAt: row.created_at,
        disabledAt: row.disabled_at,
      },
    };
  }

  public getUserById(userId: string): UserAccountSummary | null {
    const row = this.db
      .prepare('SELECT user_id, username, display_name, role, private_workspace_id, created_at, disabled_at FROM auth_users WHERE user_id = ?')
      .get(userId) as
      | {
          user_id: string;
          username: string;
          display_name: string;
          role: AuthRole;
          private_workspace_id: string;
          created_at: string;
          disabled_at: string | null;
        }
      | undefined;
    if (!row) return null;
    return {
      userId: row.user_id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      privateWorkspaceId: row.private_workspace_id,
      createdAt: row.created_at,
      disabledAt: row.disabled_at,
    };
  }

  public listUsers(): UserAccountSummary[] {
    const rows = this.db
      .prepare('SELECT user_id, username, display_name, role, private_workspace_id, created_at, disabled_at FROM auth_users ORDER BY created_at ASC')
      .all() as Array<{
      user_id: string;
      username: string;
      display_name: string;
      role: AuthRole;
      private_workspace_id: string;
      created_at: string;
      disabled_at: string | null;
    }>;
    return rows.map((r) => ({
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name,
      role: r.role,
      privateWorkspaceId: r.private_workspace_id,
      createdAt: r.created_at,
      disabledAt: r.disabled_at,
    }));
  }

  public issueDeviceToken(
    deviceId: string,
    label: string,
    role: AuthRole,
    allowedWorkspaces: string[] | null,
    userId: string = OWNER_USER_ID
  ): { token: string; tokenId: string } {
    const rawToken = `pld_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenId = `tok_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO auth_device_tokens (token_id, token_hash, user_id, device_id, label, role, allowed_workspaces, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        tokenId,
        hashToken(rawToken),
        userId || OWNER_USER_ID,
        deviceId || tokenId,
        label.trim() || 'Device',
        role,
        Array.isArray(allowedWorkspaces) ? JSON.stringify(allowedWorkspaces) : null,
        now
      );
    return { token: rawToken, tokenId };
  }

  public createPairingCode(
    label: string,
    role: AuthRole = 'owner',
    allowedWorkspaces: string[] | null = null,
    ttlMinutes = 10,
    userId: string = OWNER_USER_ID
  ): { code: string; expiresAt: string } {
    const code = crypto.randomBytes(4).toString('hex').toUpperCase();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.max(1, Math.min(60, ttlMinutes)) * 60_000).toISOString();
    this.db
      .prepare(
        'INSERT INTO auth_pairing_codes (code_hash, user_id, role, allowed_workspaces, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        hashToken(code),
        userId || OWNER_USER_ID,
        role,
        Array.isArray(allowedWorkspaces) ? JSON.stringify(allowedWorkspaces) : null,
        label.trim() || 'Paired Device',
        now.toISOString(),
        expiresAt
      );
    this.logAudit('pair_code_created', userId || OWNER_USER_ID, `role=${role}, label=${label}`);
    return { code, expiresAt };
  }

  public redeemPairingCode(code: string, deviceId: string, deviceLabel?: string): { token: string; tokenId: string; role: AuthRole; userId: string } {
    const clean = code.trim().toUpperCase();
    const ch = hashToken(clean);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT user_id, role, allowed_workspaces, label, expires_at, used_at FROM auth_pairing_codes WHERE code_hash = ?')
        .get(ch) as
        | { user_id: string | null; role: AuthRole; allowed_workspaces: string | null; label: string; expires_at: string; used_at: string | null }
        | undefined;

      if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) {
        throw new Error('Pairing code is invalid, already used, or expired.');
      }
      const upd = this.db
        .prepare('UPDATE auth_pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL')
        .run(new Date().toISOString(), ch);
      if (upd.changes !== 1) {
        throw new Error('Pairing code was already redeemed.');
      }
      const workspaces = row.allowed_workspaces !== null ? (JSON.parse(row.allowed_workspaces) as string[]) : null;
      const uid = row.user_id || OWNER_USER_ID;
      const issued = this.issueDeviceToken(deviceId, deviceLabel || row.label, row.role, workspaces, uid);
      this.logAudit('device_paired', issued.tokenId, `device=${deviceId}, role=${row.role}, user=${uid}`);
      this.db.exec('COMMIT');
      return { ...issued, role: row.role, userId: uid };
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  public verifyBearerToken(rawToken: string | null | undefined): AuthenticatedPrincipal | null {
    if (!rawToken || rawToken.length < 12) return null;
    const th = hashToken(rawToken.trim());
    const row = this.db
      .prepare(
        `SELECT t.token_id, t.user_id, t.device_id, COALESCE(n.label, t.label) AS label,
                t.role, t.allowed_workspaces, t.revoked_at
         FROM auth_device_tokens t LEFT JOIN auth_device_names n
           ON n.user_id = COALESCE(NULLIF(t.user_id, ''), ?) AND n.device_id = t.device_id
         WHERE t.token_hash = ?`
      )
      .get(OWNER_USER_ID, th) as
      | {
          token_id: string;
          user_id: string | null;
          device_id: string;
          label: string;
          role: AuthRole;
          allowed_workspaces: string | null;
          revoked_at: string | null;
        }
      | undefined;
    if (!row || row.revoked_at) return null;

    const userId = row.user_id || OWNER_USER_ID;
    const userRow = this.getUserById(userId);
    if (userRow?.disabledAt) return null;

    this.db.prepare('UPDATE auth_device_tokens SET last_used_at = ? WHERE token_id = ?').run(new Date().toISOString(), row.token_id);
    return {
      tokenId: row.token_id,
      userId,
      username: userRow?.username || (userId === OWNER_USER_ID ? 'owner' : userId),
      displayName: userRow?.displayName || (userId === OWNER_USER_ID ? 'Owner' : row.label),
      deviceId: row.device_id,
      label: row.label,
      role: row.role,
      privateWorkspaceId: userRow?.privateWorkspaceId || 'ws_personal',
      allowedWorkspaces: row.allowed_workspaces !== null ? (JSON.parse(row.allowed_workspaces) as string[]) : null,
    };
  }

  /**
   * Independent Prompt 1.10 review: lets a device check that an address is its own server before it sends its token.
   * The device sends only `lookup = sha256(LOOKUP_PREFIX + sha256(token))` and a nonce. The proof is an HMAC keyed
   * by the stored token hash, which only this server and the token holder know. Returns null for unknown, revoked or
   * disabled tokens. Never updates last-used state, so a proof is not a sign-in.
   */
  public endpointProof(lookupHex: string, nonce: string, serverId: string): string | null {
    if (!/^[0-9a-f]{64}$/.test(lookupHex)) return null;
    const wanted = Buffer.from(lookupHex, 'hex');
    const rows = this.db
      .prepare('SELECT token_hash, user_id FROM auth_device_tokens WHERE revoked_at IS NULL')
      .all() as Array<{ token_hash: string; user_id: string | null }>;
    for (const row of rows) {
      const candidate = crypto.createHash('sha256').update(`${ENDPOINT_PROOF_LOOKUP_PREFIX}${row.token_hash}`).digest();
      if (!crypto.timingSafeEqual(candidate, wanted)) continue;
      if (this.getUserById(row.user_id || OWNER_USER_ID)?.disabledAt) return null;
      return crypto
        .createHmac('sha256', row.token_hash)
        .update(`${ENDPOINT_PROOF_CONTEXT}\n${serverId}\n${nonce}`)
        .digest('hex');
    }
    return null;
  }

  public startTokenRotation(token: string, rotationId: string, now = Date.now()):
    { token: string; expiresAt: number } | 'unauthorized' | 'pending' | 'externally-managed' {
    return this.withTokenRotationTransaction(() => {
      const principal = this.verifyBearerToken(token);
      if (!principal) return 'unauthorized';
      if (principal.tokenId.startsWith('tok_env_')) return 'externally-managed';
      this.db.prepare('DELETE FROM auth_token_rotations WHERE expires_at <= ?').run(now);
      const pending = this.db.prepare(`
        SELECT rotation_id, challenge, expires_at FROM auth_token_rotations WHERE token_id = ?
      `).get(principal.tokenId) as { rotation_id: string; challenge: string | null; expires_at: number } | undefined;
      // A completed receipt only authorizes confirmation with the replacement, never issuance again.
      if (pending?.rotation_id === rotationId && !pending.challenge) return 'pending';
      if (pending?.challenge && pending.rotation_id !== rotationId) return 'pending';
      const challenge = pending?.challenge ?? crypto.randomBytes(32).toString('base64url');
      // Derive the same replacement on a retry without keeping a recoverable bearer in SQLite.
      const replacement = 'pld_' + crypto.createHmac('sha256', token.trim())
        .update('planaday-device-rotation-v1:').update(challenge).update(':').update(rotationId).digest('base64url');
      const expiresAt = pending?.challenge ? pending.expires_at : now + 10 * 60_000;
      if (!pending?.challenge) {
        if (this.db.prepare('SELECT 1 FROM auth_token_rotations WHERE rotation_id = ?').get(rotationId)) return 'pending';
        this.db.prepare(`
          INSERT INTO auth_token_rotations (token_id, rotation_id, challenge, replacement_hash, expires_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(token_id) DO UPDATE SET rotation_id = excluded.rotation_id, challenge = excluded.challenge,
            replacement_hash = excluded.replacement_hash, expires_at = excluded.expires_at
        `).run(principal.tokenId, rotationId, challenge, hashToken(replacement), expiresAt);
      }
      return { token: replacement, expiresAt };
    });
  }

  public confirmTokenRotation(replacement: string, rotationId: string, now = Date.now()):
    { tokenId: string; changed: boolean } | null {
    return this.withTokenRotationTransaction(() => {
      const hash = hashToken(replacement.trim());
      const pending = this.db.prepare(`
        SELECT token_id, challenge FROM auth_token_rotations
        WHERE rotation_id = ? AND replacement_hash = ? AND expires_at > ?
      `).get(rotationId, hash, now) as { token_id: string; challenge: string | null } | undefined;
      if (!pending) return null;
      const device = this.db.prepare(`
        SELECT user_id, token_hash FROM auth_device_tokens WHERE token_id = ? AND revoked_at IS NULL
      `).get(pending.token_id) as { user_id: string | null; token_hash: string } | undefined;
      if (!device || this.getUserById(device.user_id || OWNER_USER_ID)?.disabledAt) return null;
      if (!pending.challenge) return device.token_hash === hash ? { tokenId: pending.token_id, changed: false } : null;
      this.db.prepare('UPDATE auth_device_tokens SET token_hash = ? WHERE token_id = ?').run(hash, pending.token_id);
      this.db.prepare('UPDATE auth_token_rotations SET challenge = NULL, expires_at = ? WHERE token_id = ?')
        .run(now + 24 * 60 * 60_000, pending.token_id);
      this.logAudit('device_token_rotated', device.user_id || OWNER_USER_ID, pending.token_id);
      return { tokenId: pending.token_id, changed: true };
    });
  }

  private withTokenRotationTransaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public revokeToken(tokenId: string, actorUserId = OWNER_USER_ID): { ok: boolean; userId: string | null } {
    const existing = this.db.prepare('SELECT user_id FROM auth_device_tokens WHERE token_id = ?').get(tokenId) as
      | { user_id: string | null }
      | undefined;
    const res = this.db
      .prepare('UPDATE auth_device_tokens SET revoked_at = ? WHERE token_id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), tokenId);
    if (res.changes > 0) {
      this.logAudit('device_revoked', actorUserId, tokenId);
      return { ok: true, userId: existing?.user_id || OWNER_USER_ID };
    }
    return { ok: false, userId: null };
  }

  public isDeviceTokenActive(tokenId: string, userId: string): boolean {
    const active = this.db.prepare(`
      SELECT 1 FROM auth_device_tokens WHERE token_id = ? AND COALESCE(user_id, ?) = ? AND revoked_at IS NULL
    `).get(tokenId, OWNER_USER_ID, userId);
    return Boolean(active) && !this.getUserById(userId)?.disabledAt;
  }

  /**
   * Prompt 1.8 (MUSIC-SYNC-001): every installation that has ever signed in to this account, including
   * revoked and removed ones, so historical music attribution stays readable after a rename or revocation.
   * Grouped by stable installation ID, never by token or label.
   */
  public listInstallationsForUser(userId: string): Array<{
    deviceId: string;
    label: string;
    createdAt: string;
    lastUsedAt: string | null;
    revoked: boolean;
    removed: boolean;
  }> {
    const rows = this.db
      .prepare(
        `SELECT t.device_id, COALESCE(n.label, t.label) AS label, t.created_at, t.last_used_at, t.revoked_at, t.removed_at
         FROM auth_device_tokens t LEFT JOIN auth_device_names n
           ON n.user_id = COALESCE(NULLIF(t.user_id, ''), ?) AND n.device_id = t.device_id
         WHERE COALESCE(NULLIF(t.user_id, ''), ?) = ? ORDER BY t.created_at ASC`
      )
      .all(OWNER_USER_ID, OWNER_USER_ID, userId) as Array<{
      device_id: string;
      label: string;
      created_at: string;
      last_used_at: string | null;
      revoked_at: string | null;
      removed_at: string | null;
    }>;
    const byDevice = new Map<string, { deviceId: string; label: string; createdAt: string; lastUsedAt: string | null; revoked: boolean; removed: boolean }>();
    for (const r of rows) {
      const prev = byDevice.get(r.device_id);
      if (!prev) {
        byDevice.set(r.device_id, {
          deviceId: r.device_id,
          label: r.label,
          createdAt: r.created_at,
          lastUsedAt: r.last_used_at,
          revoked: Boolean(r.revoked_at),
          removed: Boolean(r.removed_at),
        });
        continue;
      }
      // Later tokens carry the most recent label; any live token means the installation is still authorized.
      prev.label = r.label || prev.label;
      if (r.last_used_at && (!prev.lastUsedAt || r.last_used_at > prev.lastUsedAt)) prev.lastUsedAt = r.last_used_at;
      prev.revoked = prev.revoked && Boolean(r.revoked_at);
      prev.removed = prev.removed && Boolean(r.removed_at);
    }
    return [...byDevice.values()];
  }

  /** Stable installation IDs that belong to this account (current, revoked and removed). */
  public getInstallationIdsForUser(userId: string): Set<string> {
    return new Set(this.listInstallationsForUser(userId).map((d) => d.deviceId));
  }

  public removeDeviceToken(tokenId: string, actorTokenId: string): boolean {
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db.prepare(`
        UPDATE auth_device_tokens
        SET revoked_at = COALESCE(revoked_at, ?), removed_at = ?
        WHERE token_id = ? AND token_id <> ? AND removed_at IS NULL
      `).run(now, now, tokenId, actorTokenId);
      if (result.changes > 0) this.logAudit('device_removed', actorTokenId, tokenId);
      this.db.exec('COMMIT');
      return result.changes > 0;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public listDevices(): DeviceTokenSummary[] {
    const rows = this.db
      .prepare(
        `SELECT t.token_id, t.user_id, t.device_id, COALESCE(n.label, t.label) AS label,
                t.role, t.allowed_workspaces, t.created_at, t.last_used_at, t.revoked_at
         FROM auth_device_tokens t LEFT JOIN auth_device_names n
           ON n.user_id = COALESCE(NULLIF(t.user_id, ''), ?) AND n.device_id = t.device_id
         WHERE t.removed_at IS NULL ORDER BY t.created_at DESC`
      )
      .all(OWNER_USER_ID) as Array<{
      token_id: string;
      user_id: string | null;
      device_id: string;
      label: string;
      role: AuthRole;
      allowed_workspaces: string | null;
      created_at: string;
      last_used_at: string | null;
      revoked_at: string | null;
    }>;
    return rows.map((r) => ({
      tokenId: r.token_id,
      userId: r.user_id || OWNER_USER_ID,
      deviceId: r.device_id,
      label: r.label,
      role: r.role,
      allowedWorkspaces: r.allowed_workspaces !== null ? (JSON.parse(r.allowed_workspaces) as string[]) : null,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      revokedAt: r.revoked_at,
    }));
  }

  public renameDevice(tokenId: string, actorTokenId: string, label: string): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db.prepare(`
        INSERT INTO auth_device_names (user_id, device_id, label)
        SELECT COALESCE(NULLIF(user_id, ''), ?), device_id, ? FROM auth_device_tokens
        WHERE token_id = ? AND removed_at IS NULL
        ON CONFLICT (user_id, device_id) DO UPDATE SET label = excluded.label
      `).run(OWNER_USER_ID, label, tokenId);
      if (result.changes > 0) this.logAudit('device_renamed', actorTokenId, tokenId);
      this.db.exec('COMMIT');
      return result.changes > 0;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // --- Family Invitations & Selective Resource Sharing ---

  public createInvitation(opts: {
    createdBy: string;
    label: string;
    targetRole?: AuthRole;
    grantedShares?: InvitationGrantSpec[];
    ttlHours?: number;
  }): { inviteId: string; code: string; expiresAt: string } {
    const inviteId = `inv_${crypto.randomBytes(6).toString('hex')}`;
    const code = `FAM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = new Date();
    const ttlMs = Math.max(1, Math.min(168, opts.ttlHours ?? 48)) * 3_600_000;
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    const shares = Array.isArray(opts.grantedShares) ? opts.grantedShares : [];
    this.db
      .prepare(
        'INSERT INTO family_invitations (invite_id, code_hash, created_by, label, target_role, granted_shares_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        inviteId,
        hashToken(code),
        opts.createdBy,
        opts.label.trim() || 'Family Member',
        opts.targetRole === 'owner' ? 'owner' : 'member',
        JSON.stringify(shares),
        now.toISOString(),
        expiresAt
      );
    this.recordShareActivity(opts.createdBy, 'invitation_created', 'invitation', inviteId, `Created invitation "${opts.label}" (${shares.length} initial share(s))`);
    return { inviteId, code, expiresAt };
  }

  public redeemInvitation(opts: {
    code: string;
    username: string;
    displayName: string;
    passphrase: string;
    deviceId: string;
    deviceLabel?: string;
  }): { token: string; tokenId: string; user: UserAccountSummary; grantedShares: ResourceShareRecord[] } {
    const clean = opts.code.trim().toUpperCase();
    const ch = hashToken(clean);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const inv = this.db
        .prepare('SELECT invite_id, created_by, label, target_role, granted_shares_json, expires_at, redeemed_at, revoked_at FROM family_invitations WHERE code_hash = ?')
        .get(ch) as
        | {
            invite_id: string;
            created_by: string;
            label: string;
            target_role: AuthRole;
            granted_shares_json: string;
            expires_at: string;
            redeemed_at: string | null;
            revoked_at: string | null;
          }
        | undefined;

      if (!inv || inv.revoked_at || inv.redeemed_at || new Date(inv.expires_at).getTime() < Date.now()) {
        throw new Error('Family invitation code is invalid, revoked, already used, or expired.');
      }

      const user = this.createUserAccount({
        username: opts.username,
        displayName: opts.displayName || inv.label,
        passphrase: opts.passphrase,
        role: inv.target_role,
        createdBy: inv.created_by,
      });

      const now = new Date().toISOString();
      const upd = this.db
        .prepare('UPDATE family_invitations SET redeemed_by = ?, redeemed_at = ? WHERE invite_id = ? AND redeemed_at IS NULL AND revoked_at IS NULL')
        .run(user.userId, now, inv.invite_id);
      if (upd.changes !== 1) {
        throw new Error('Family invitation code was already redeemed.');
      }

      const specs = JSON.parse(inv.granted_shares_json || '[]') as InvitationGrantSpec[];
      const grantedShares: ResourceShareRecord[] = [];
      for (const spec of specs) {
        grantedShares.push(
          this.grantShare({
            ownerUserId: inv.created_by,
            targetUserId: user.userId,
            resourceType: spec.resourceType,
            resourceId: spec.resourceId,
            permission: spec.permission,
            label: spec.label,
          })
        );
      }

      // User-level workspace ownership & active shares strictly govern access; null means no extra device-level narrowing.
      const issued = this.issueDeviceToken(
        opts.deviceId || `dev_${Date.now().toString(36)}`,
        opts.deviceLabel || `${user.displayName}'s Device`,
        user.role,
        null,
        user.userId
      );
      this.recordShareActivity(user.userId, 'invitation_redeemed', 'invitation', inv.invite_id, `${user.displayName} joined with private workspace ${user.privateWorkspaceId}`);
      this.db.exec('COMMIT');
      return { token: issued.token, tokenId: issued.tokenId, user, grantedShares };
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  public revokeInvitation(inviteId: string, actorUserId: string): boolean {
    const res = this.db
      .prepare('UPDATE family_invitations SET revoked_at = ? WHERE invite_id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), inviteId);
    if (res.changes > 0) {
      this.recordShareActivity(actorUserId, 'invitation_revoked', 'invitation', inviteId, 'Revoked pending invitation');
      return true;
    }
    return false;
  }

  public listInvitations(): FamilyInvitationSummary[] {
    const rows = this.db
      .prepare(
        'SELECT invite_id, created_by, label, target_role, granted_shares_json, created_at, expires_at, redeemed_by, redeemed_at, revoked_at FROM family_invitations ORDER BY created_at DESC LIMIT 50'
      )
      .all() as Array<{
      invite_id: string;
      created_by: string;
      label: string;
      target_role: AuthRole;
      granted_shares_json: string;
      created_at: string;
      expires_at: string;
      redeemed_by: string | null;
      redeemed_at: string | null;
      revoked_at: string | null;
    }>;
    return rows.map((r) => ({
      inviteId: r.invite_id,
      createdBy: r.created_by,
      label: r.label,
      targetRole: r.target_role,
      grantedShares: JSON.parse(r.granted_shares_json || '[]') as InvitationGrantSpec[],
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      redeemedBy: r.redeemed_by,
      redeemedAt: r.redeemed_at,
      revokedAt: r.revoked_at,
    }));
  }

  public grantShare(opts: {
    ownerUserId: string;
    targetUserId: string;
    resourceType: ShareResourceType;
    resourceId: string;
    permission: SharePermission;
    label?: string;
  }): ResourceShareRecord {
    if (opts.ownerUserId === opts.targetUserId) {
      throw new Error('Cannot share a resource with yourself.');
    }
    const targetUser = this.getUserById(opts.targetUserId);
    if (!targetUser) {
      throw new Error('Target family user account not found.');
    }
    const existing = this.db
      .prepare(
        'SELECT share_id FROM resource_shares WHERE owner_user_id = ? AND target_user_id = ? AND resource_type = ? AND resource_id = ? AND revoked_at IS NULL'
      )
      .get(opts.ownerUserId, opts.targetUserId, opts.resourceType, opts.resourceId) as { share_id: string } | undefined;

    const now = new Date().toISOString();
    const perm: SharePermission = opts.permission === 'edit' ? 'edit' : 'read';
    if (existing) {
      this.db
        .prepare('UPDATE resource_shares SET permission = ?, label = COALESCE(?, label) WHERE share_id = ?')
        .run(perm, opts.label ?? null, existing.share_id);
      this.recordShareActivity(
        opts.ownerUserId,
        'share_updated',
        opts.resourceType,
        opts.resourceId,
        `Updated share with ${targetUser.displayName} to ${perm}`
      );
      return {
        shareId: existing.share_id,
        resourceType: opts.resourceType,
        resourceId: opts.resourceId,
        ownerUserId: opts.ownerUserId,
        targetUserId: opts.targetUserId,
        permission: perm,
        label: opts.label,
        createdAt: now,
        revokedAt: null,
      };
    }

    const shareId = `shr_${crypto.randomBytes(6).toString('hex')}`;
    this.db
      .prepare(
        'INSERT INTO resource_shares (share_id, resource_type, resource_id, owner_user_id, target_user_id, permission, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(shareId, opts.resourceType, opts.resourceId, opts.ownerUserId, opts.targetUserId, perm, opts.label ?? null, now);

    this.recordShareActivity(
      opts.ownerUserId,
      'share_granted',
      opts.resourceType,
      opts.resourceId,
      `Shared ${opts.resourceType} "${opts.label || opts.resourceId}" with ${targetUser.displayName} (${perm})`
    );
    return {
      shareId,
      resourceType: opts.resourceType,
      resourceId: opts.resourceId,
      ownerUserId: opts.ownerUserId,
      targetUserId: opts.targetUserId,
      permission: perm,
      label: opts.label,
      createdAt: now,
      revokedAt: null,
    };
  }

  public getShareById(shareId: string): ResourceShareRecord | null {
    const r = this.db
      .prepare('SELECT share_id, resource_type, resource_id, owner_user_id, target_user_id, permission, label, created_at, revoked_at FROM resource_shares WHERE share_id = ?')
      .get(shareId) as
      | {
          share_id: string;
          resource_type: ShareResourceType;
          resource_id: string;
          owner_user_id: string;
          target_user_id: string;
          permission: SharePermission;
          label: string | null;
          created_at: string;
          revoked_at: string | null;
        }
      | undefined;
    if (!r) return null;
    return {
      shareId: r.share_id,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      ownerUserId: r.owner_user_id,
      targetUserId: r.target_user_id,
      permission: r.permission,
      label: r.label ?? undefined,
      createdAt: r.created_at,
      revokedAt: r.revoked_at,
    };
  }

  public canRevokeShare(share: ResourceShareRecord | null, actorUserId: string, actorRole: AuthRole): boolean {
    if (!share || share.revokedAt) return false;
    return share.ownerUserId === actorUserId || share.targetUserId === actorUserId || actorRole === 'owner';
  }

  public revokeShare(
    shareId: string,
    actorUserId: string,
    actorRole: AuthRole,
    tombstoneSeq: number,
    affectedRecordIds: string[]
  ): { ok: boolean; targetUserId?: string } {
    const share = this.getShareById(shareId);
    if (!share || share.revokedAt) return { ok: false };
    if (!this.canRevokeShare(share, actorUserId, actorRole)) {
      throw new Error('Only the owner of this share can revoke access.');
    }
    const now = new Date().toISOString();
    const upd = this.db
      .prepare('UPDATE resource_shares SET revoked_at = ? WHERE share_id = ? AND revoked_at IS NULL')
      .run(now, shareId);
    if (upd.changes !== 1) return { ok: false };
    const insTomb = this.db.prepare(
      'INSERT INTO revocation_tombstones (seq, target_user_id, record_id, revoked_at) VALUES (?, ?, ?, ?)'
    );
    for (const rid of affectedRecordIds) {
      insTomb.run(tombstoneSeq, share.targetUserId, rid, now);
    }
    this.recordShareActivity(
      actorUserId,
      'share_revoked',
      share.resourceType,
      share.resourceId,
      `Revoked ${share.resourceType} access (${affectedRecordIds.length} record tombstone(s) emitted)`
    );
    return { ok: true, targetUserId: share.targetUserId };
  }

  public getRevokedRecordIdsSince(targetUserId: string, sinceSeq: number): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT record_id FROM revocation_tombstones WHERE target_user_id = ? AND seq > ?')
      .all(targetUserId, sinceSeq) as Array<{ record_id: string }>;
    return rows.map((r) => r.record_id);
  }

  public listSharesForUser(userId: string): ResourceShareRecord[] {
    const rows = this.db
      .prepare(
        'SELECT share_id, resource_type, resource_id, owner_user_id, target_user_id, permission, label, created_at, revoked_at FROM resource_shares WHERE (owner_user_id = ? OR target_user_id = ?) AND revoked_at IS NULL ORDER BY created_at DESC'
      )
      .all(userId, userId) as Array<{
      share_id: string;
      resource_type: ShareResourceType;
      resource_id: string;
      owner_user_id: string;
      target_user_id: string;
      permission: SharePermission;
      label: string | null;
      created_at: string;
      revoked_at: string | null;
    }>;
    return rows.map((r) => ({
      shareId: r.share_id,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      ownerUserId: r.owner_user_id,
      targetUserId: r.target_user_id,
      permission: r.permission,
      label: r.label ?? undefined,
      createdAt: r.created_at,
      revokedAt: r.revoked_at,
    }));
  }

  public getActiveSharesTargetingUser(targetUserId: string): ResourceShareRecord[] {
    const rows = this.db
      .prepare(
        'SELECT share_id, resource_type, resource_id, owner_user_id, target_user_id, permission, label, created_at, revoked_at FROM resource_shares WHERE target_user_id = ? AND revoked_at IS NULL'
      )
      .all(targetUserId) as Array<{
      share_id: string;
      resource_type: ShareResourceType;
      resource_id: string;
      owner_user_id: string;
      target_user_id: string;
      permission: SharePermission;
      label: string | null;
      created_at: string;
      revoked_at: string | null;
    }>;
    return rows.map((r) => ({
      shareId: r.share_id,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      ownerUserId: r.owner_user_id,
      targetUserId: r.target_user_id,
      permission: r.permission,
      label: r.label ?? undefined,
      createdAt: r.created_at,
      revokedAt: r.revoked_at,
    }));
  }

  public doesShareMatchRecord(share: ResourceShareRecord, record: ServerLifeRecord): boolean {
    const recordOwner = record.ownerUserId || OWNER_USER_ID;
    if (share.resourceType === 'record') {
      return share.resourceId === record.id && share.ownerUserId === recordOwner;
    }
    if (share.resourceType === 'workspace') {
      return share.resourceId === record.workspaceId && share.ownerUserId === recordOwner;
    }
    if (share.resourceType === 'calendar') {
      if (share.ownerUserId !== recordOwner) return false;
      if (record.type !== 'event' && record.type !== 'timeblock') return false;
      const payload = (record.payload ?? {}) as Record<string, unknown>;
      const calId = typeof payload.calendarId === 'string' ? payload.calendarId : '';
      if (calId && calId === share.resourceId) return true;
      // Support family calendar convenience share when event is marked sharedWithAll
      if (share.resourceId === 'cal_family' && Boolean((record as { sharedWithAll?: boolean }).sharedWithAll)) {
        return true;
      }
      return false;
    }
    if (share.resourceType === 'collection') {
      if (share.ownerUserId !== recordOwner) return false;
      const target = share.resourceId.toLowerCase();
      if (target === record.type) return true;
      if (target === 'shopping' && (record.type === 'grocery_item' || record.type === 'shopping_session')) return true;
      if (target === 'groceries' && record.type === 'grocery_item') return true;
      if (target === 'calendar' && (record.type === 'event' || record.type === 'timeblock')) return true;
      return false;
    }
    return false;
  }

  public isValidWorkspaceId(workspaceId: unknown): workspaceId is string {
    return typeof workspaceId === 'string' && VALID_WORKSPACE_ID_RE.test(workspaceId.trim());
  }

  public resolveWorkspaceOwner(workspaceId: string): string | null {
    const clean = workspaceId.trim();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT owner_user_id FROM workspaces WHERE workspace_id = ?')
      .get(clean) as { owner_user_id: string } | undefined;
    if (row) return row.owner_user_id;
    const userRow = this.db
      .prepare('SELECT user_id FROM auth_users WHERE private_workspace_id = ?')
      .get(clean) as { user_id: string } | undefined;
    if (userRow) return userRow.user_id;
    return null;
  }

  public registerWorkspace(workspaceId: string, ownerUserId: string, kind = 'custom'): void {
    const clean = workspaceId.trim();
    if (!this.isValidWorkspaceId(clean)) {
      throw new Error('Invalid workspace identifier.');
    }
    this.db
      .prepare('INSERT OR IGNORE INTO workspaces (workspace_id, owner_user_id, kind, created_at) VALUES (?, ?, ?, ?)')
      .run(clean, ownerUserId, kind, new Date().toISOString());
  }

  public canUserReadWorkspace(
    principal: AuthenticatedPrincipal | null | undefined,
    workspaceId: string,
    cachedShares?: ResourceShareRecord[]
  ): boolean {
    if (!principal) return true;
    const clean = workspaceId.trim();
    if (!this.isValidWorkspaceId(clean)) return false;
    // Device restriction ALWAYS narrows and never expands user permissions.
    if (Array.isArray(principal.allowedWorkspaces) && !principal.allowedWorkspaces.includes(clean)) {
      return false;
    }
    const wsOwner = this.resolveWorkspaceOwner(clean);
    if (wsOwner === principal.userId) return true;
    if (wsOwner !== null) {
      const shares = cachedShares ?? this.getActiveSharesTargetingUser(principal.userId);
      return shares.some(
        (s) => s.resourceType === 'workspace' && s.resourceId === clean && s.ownerUserId === wsOwner
      );
    }
    return false;
  }

  /**
   * AUDIT-010 & AUDIT-035 (prereq): Canonical server-side workspace write/create authorization.
   * Enforces:
   * - Valid workspace ID format.
   * - Explicit device `allowedWorkspaces` restrictions strictly NARROW (never expand) user permissions.
   * - User may write only in: their private workspace, workspaces they own, or workspaces explicitly shared
   *   with them with 'edit' permission (or brand-new non-private custom workspaces created by an owner).
   */
  public canWriteToWorkspace(
    principal: AuthenticatedPrincipal | null | undefined,
    workspaceId: string,
    cachedShares?: ResourceShareRecord[]
  ): WorkspaceWriteDecision {
    const clean = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    if (!this.isValidWorkspaceId(clean)) {
      return { allowed: false, ownerUserId: null, error: 'Missing or invalid workspace identifier.' };
    }
    if (!principal) {
      return { allowed: true, ownerUserId: OWNER_USER_ID };
    }
    // 1. Device-specific restriction narrows FIRST and can never be bypassed by shares or role.
    if (Array.isArray(principal.allowedWorkspaces) && !principal.allowedWorkspaces.includes(clean)) {
      return {
        allowed: false,
        ownerUserId: null,
        error: `Device token is not authorized to write to workspace "${clean}".`,
      };
    }

    // 2. Check authoritative workspace ownership.
    const wsOwner = this.resolveWorkspaceOwner(clean);
    if (wsOwner === principal.userId) {
      return { allowed: true, ownerUserId: principal.userId };
    }
    if (wsOwner !== null && wsOwner !== principal.userId) {
      const shares = cachedShares ?? this.getActiveSharesTargetingUser(principal.userId);
      const editShare = shares.find(
        (s) =>
          s.resourceType === 'workspace' &&
          s.resourceId === clean &&
          s.ownerUserId === wsOwner &&
          s.permission === 'edit'
      );
      if (editShare) {
        return { allowed: true, ownerUserId: wsOwner };
      }
      return {
        allowed: false,
        ownerUserId: null,
        error: `Not authorized to create or write in workspace "${clean}".`,
      };
    }

    // 3. Unregistered workspace ID: block reserved private workspace namespace and non-owner workspace creation.
    if (clean.startsWith('ws_user_')) {
      return {
        allowed: false,
        ownerUserId: null,
        error: `Workspace "${clean}" belongs to a reserved private namespace.`,
      };
    }
    if (principal.role === 'owner') {
      return { allowed: true, ownerUserId: principal.userId, autoCreateOwner: true };
    }
    return {
      allowed: false,
      ownerUserId: null,
      error: `Not authorized to create records in unregistered workspace "${clean}".`,
    };
  }

  /**
   * Authoritative server-side ACL evaluator for any record read/write.
   * Enforces:
   * - Explicit device `allowedWorkspaces` narrowing (including `[]` = deny all) across BOTH owned and shared records.
   * - Strict multi-user ownership isolation (private records of User A are NEVER visible to User B,
   *   and private records of User B are NEVER visible to User A/owner unless explicitly shared).
   * - Explicit record, calendar, collection, and workspace sharing with `read` vs `edit` permissions.
   */
  public getEffectiveRecordPermission(
    principal: AuthenticatedPrincipal | null | undefined,
    record: ServerLifeRecord,
    cachedShares?: ResourceShareRecord[]
  ): 'owner' | 'edit' | 'read' | null {
    if (!principal) return record.type === 'music_artist_credit' ? null : 'owner'; // Auth explicitly disabled (open local dev mode)

    // Device-level workspace narrowing applies universally to BOTH owned and shared records.
    if (Array.isArray(principal.allowedWorkspaces)) {
      if (!record.workspaceId || !principal.allowedWorkspaces.includes(record.workspaceId)) {
        return null;
      }
    }

    const recordOwner = record.ownerUserId || OWNER_USER_ID;

    // 1. Check ownership first
    if (recordOwner === principal.userId) {
      return 'owner';
    }
    if (record.type === 'music_artist_credit') return null;

    // 2. Not the owner -> ONLY accessible via explicit active resource_shares targeting principal.userId!
    const shares = cachedShares ?? this.getActiveSharesTargetingUser(principal.userId);
    let best: 'edit' | 'read' | null = null;
    for (const share of shares) {
      if (this.doesShareMatchRecord(share, record)) {
        if (share.permission === 'edit') return 'edit';
        best = 'read';
      }
    }
    return best;
  }

  /**
   * AUDIT-009: Separates read, edit, delete, and ownership capabilities cleanly so future
   * granular collaboration permissions can plug in without conflating edit and delete.
   */
  public getRecordCapabilities(
    principal: AuthenticatedPrincipal | null | undefined,
    record: ServerLifeRecord,
    cachedShares?: ResourceShareRecord[]
  ): RecordCapabilities {
    const perm = this.getEffectiveRecordPermission(principal, record, cachedShares);
    return {
      perm,
      canRead: perm !== null,
      canEdit: perm === 'owner' || perm === 'edit',
      canDelete: perm === 'owner',
      isOwner: perm === 'owner',
    };
  }

  public recordShareActivity(
    actorUserId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    detail: string
  ): void {
    const user = this.getUserById(actorUserId);
    const actorName = user?.displayName || (actorUserId === OWNER_USER_ID ? 'Owner' : actorUserId);
    this.db
      .prepare('INSERT INTO share_activity (at, actor_user_id, actor_name, action, resource_type, resource_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), actorUserId, actorName, action, resourceType, resourceId, detail.slice(0, 300));
  }

  public listShareActivity(userId: string, role: AuthRole, limit = 50): ShareActivityEntry[] {
    const lim = Math.max(1, Math.min(200, limit));
    const rows =
      role === 'owner'
        ? (this.db
            .prepare('SELECT id, at, actor_user_id, actor_name, action, resource_type, resource_id, detail FROM share_activity ORDER BY id DESC LIMIT ?')
            .all(lim) as Array<{
            id: number;
            at: string;
            actor_user_id: string;
            actor_name: string;
            action: string;
            resource_type: string;
            resource_id: string;
            detail: string;
          }>)
        : (this.db
            .prepare(
              'SELECT id, at, actor_user_id, actor_name, action, resource_type, resource_id, detail FROM share_activity WHERE actor_user_id = ? OR resource_id IN (SELECT resource_id FROM resource_shares WHERE target_user_id = ? AND revoked_at IS NULL) ORDER BY id DESC LIMIT ?'
            )
            .all(userId, userId, lim) as Array<{
            id: number;
            at: string;
            actor_user_id: string;
            actor_name: string;
            action: string;
            resource_type: string;
            resource_id: string;
            detail: string;
          }>);
    return rows.map((r) => ({
      id: r.id,
      at: r.at,
      actorUserId: r.actor_user_id,
      actorName: r.actor_name,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      detail: r.detail,
    }));
  }

  public recordBlobOwner(hash: string, ownerUserId: string, workspaceId: string | null): void {
    const cleanHash = hash.toLowerCase();
    const now = new Date().toISOString();
    const effectiveWs = workspaceId && workspaceId.trim() ? workspaceId.trim() : 'ws_personal';
    // Keep legacy blob_owners populated (INSERT OR IGNORE) for 5.0.10 rollback compatibility.
    this.db
      .prepare('INSERT OR IGNORE INTO blob_owners (hash, owner_user_id, workspace_id, created_at) VALUES (?, ?, ?, ?)')
      .run(cleanHash, ownerUserId, effectiveWs, now);
    // Record per-user/workspace access independently so deduplication never leaks or steals ownership.
    this.db
      .prepare('INSERT OR IGNORE INTO blob_access (hash, user_id, workspace_id, created_at) VALUES (?, ?, ?, ?)')
      .run(cleanHash, ownerUserId, effectiveWs, now);
  }

  public getBlobOwner(hash: string): { ownerUserId: string; workspaceId: string | null } | null {
    const row = this.db
      .prepare('SELECT owner_user_id, workspace_id FROM blob_owners WHERE hash = ?')
      .get(hash.toLowerCase()) as { owner_user_id: string; workspace_id: string | null } | undefined;
    if (!row) return null;
    return { ownerUserId: row.owner_user_id, workspaceId: row.workspace_id };
  }

  /**
   * AUDIT-004 & AUDIT-035 (prereq): Authoritative per-user/workspace blob read check.
   * Grants access only when the caller:
   * 1. Has a blob_access grant for a workspace they STILL have read access to (narrowed by device allowedWorkspaces), OR
   * 2. Owns the workspace associated with a blob_access / legacy blob_owners record (narrowed by allowedWorkspaces), OR
   * 3. Has read/edit/owner access to an active synced record referencing this blob hash.
   */
  public canAccessBlob(
    principal: AuthenticatedPrincipal | null | undefined,
    hash: string,
    records: BlobRecordLookup,
    cachedShares?: ResourceShareRecord[]
  ): boolean {
    if (!principal) return true;
    const cleanHash = hash.toLowerCase();
    const shares = cachedShares ?? this.getActiveSharesTargetingUser(principal.userId);

    const grants = this.db
      .prepare('SELECT user_id, workspace_id FROM blob_access WHERE hash = ?')
      .all(cleanHash) as Array<{ user_id: string; workspace_id: string }>;
    let legacyOwner: string | null = null;

    if (grants.length > 0) {
      for (const g of grants) {
        if (g.user_id === principal.userId && this.canUserReadWorkspace(principal, g.workspace_id, shares)) {
          return true;
        }
        if (
          this.resolveWorkspaceOwner(g.workspace_id) === principal.userId &&
          (!Array.isArray(principal.allowedWorkspaces) || principal.allowedWorkspaces.includes(g.workspace_id))
        ) {
          return true;
        }
      }
    } else {
      // Legacy unrecorded blob (e.g., pre-multiuser file on disk without blob_owners/blob_access): owned by OWNER_USER_ID
      const ownerInfo = this.getBlobOwner(cleanHash);
      const ownerUserId = ownerInfo?.ownerUserId ?? OWNER_USER_ID;
      const ws = ownerInfo?.workspaceId ?? null;
      if (ownerUserId === principal.userId) {
        if (!Array.isArray(principal.allowedWorkspaces)) return true;
        if (!ws || principal.allowedWorkspaces.includes(ws)) return true;
      }
      legacyOwner = ownerUserId;
    }

    // Prompt 1.6 review: a record only conveys access when it is entitled to the attachment. Recorded uploads
    // use explicit bindings made by someone who could already reach the bytes. Unrecorded legacy files convey
    // access only through records of their legacy owner. Mentioning a digest in your own record grants nothing.
    const eligible = legacyOwner === null
      ? records.byIds(this.getBoundRecordIds(cleanHash))
      : records.referencing().filter((rec) => (rec.ownerUserId || OWNER_USER_ID) === legacyOwner);
    return eligible.some((rec) => !rec.deletedAt && this.getEffectiveRecordPermission(principal, rec, shares) !== null);
  }
}
