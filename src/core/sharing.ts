// Client helpers for Multi-User Family Accounts, Invitations & Selective Server-Enforced Sharing

import { getOrInitSettings } from './db';
import { activateAccount } from './accountSession';
import { resolveSyncAuthenticationBase } from './sync';

export interface FamilyUserSummary {
  userId: string;
  username: string;
  displayName: string;
  role: 'owner' | 'member';
  privateWorkspaceId: string;
  createdAt: string;
  disabledAt: string | null;
}

export interface ServerResourceShare {
  shareId: string;
  resourceType: 'record' | 'calendar' | 'collection' | 'workspace';
  resourceId: string;
  ownerUserId: string;
  targetUserId: string;
  permission: 'read' | 'edit';
  label?: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface ServerInvitationSummary {
  inviteId: string;
  createdBy: string;
  label: string;
  targetRole: 'owner' | 'member';
  grantedShares: Array<{
    resourceType: 'record' | 'calendar' | 'collection' | 'workspace';
    resourceId: string;
    permission: 'read' | 'edit';
    label?: string;
  }>;
  createdAt: string;
  expiresAt: string;
  redeemedBy: string | null;
  redeemedAt: string | null;
  revokedAt: string | null;
}

export interface ServerShareActivity {
  id: number;
  at: string;
  actorUserId: string;
  actorName: string;
  action: string;
  resourceType: string;
  resourceId: string;
  detail: string;
}

async function resolveApiContext() {
  const s = await getOrInitSettings();
  // Independent Prompt 1.10 review: with a token, only an address that proves it holds this sign-in; without one,
  // the verified or entered address as for any sign-in.
  const base = await resolveSyncAuthenticationBase(s);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (s.syncAuthToken?.trim()) {
    headers.Authorization = `Bearer ${s.syncAuthToken.trim()}`;
  }
  return { base, headers, settings: s };
}

export async function listFamilyUsers(fetchImpl: typeof fetch = fetch): Promise<FamilyUserSummary[]> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/users`, { headers });
  if (!res.ok) throw new Error(`Could not load family accounts (HTTP ${res.status})`);
  const json = (await res.json()) as { ok?: boolean; users?: FamilyUserSummary[] };
  return json.users ?? [];
}

export async function registerFamilyUser(
  payload: { username: string; displayName: string; passphrase: string; role?: 'owner' | 'member' },
  fetchImpl: typeof fetch = fetch
): Promise<FamilyUserSummary> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/users/register`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as { ok?: boolean; user?: FamilyUserSummary; error?: string };
  if (!res.ok || !json.ok || !json.user) throw new Error(json.error || `Register failed (HTTP ${res.status})`);
  return json.user;
}

export async function signInFamilyUser(
  payload: { username: string; passphrase: string; deviceLabel?: string },
  fetchImpl: typeof fetch = fetch
): Promise<{ token: string; user: FamilyUserSummary; reloading: boolean }> {
  const { base, settings } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/users/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: payload.username,
      passphrase: payload.passphrase,
      deviceId: settings.deviceId,
      deviceLabel: payload.deviceLabel || 'Planaday Device',
    }),
  });
  const json = (await res.json()) as { ok?: boolean; token?: string; user?: FamilyUserSummary; error?: string };
  if (!res.ok || !json.ok || !json.token || !json.user) {
    throw new Error(json.error || `Sign-in failed (HTTP ${res.status})`);
  }
  const { reloading } = await activateAccount(base, json.token, json.user.userId, fetchImpl);
  return { token: json.token, user: json.user, reloading };
}

export async function createFamilyInvitation(
  payload: {
    label: string;
    targetRole?: 'owner' | 'member';
    grantedShares?: ServerInvitationSummary['grantedShares'];
    ttlHours?: number;
  },
  fetchImpl: typeof fetch = fetch
): Promise<{ inviteId: string; code: string; expiresAt: string }> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/invitations`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as { ok?: boolean; inviteId?: string; code?: string; expiresAt?: string; error?: string };
  if (!res.ok || !json.ok || !json.code) throw new Error(json.error || `Create invitation failed (HTTP ${res.status})`);
  return { inviteId: json.inviteId!, code: json.code, expiresAt: json.expiresAt! };
}

export async function listFamilyInvitations(fetchImpl: typeof fetch = fetch): Promise<ServerInvitationSummary[]> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/invitations`, { headers });
  if (!res.ok) return [];
  const json = (await res.json()) as { ok?: boolean; invitations?: ServerInvitationSummary[] };
  return json.invitations ?? [];
}

export async function redeemFamilyInvitation(
  payload: { code: string; username: string; displayName: string; passphrase: string; deviceLabel?: string },
  fetchImpl: typeof fetch = fetch
): Promise<{ token: string; user: FamilyUserSummary; grantedShares: ServerResourceShare[]; reloading: boolean }> {
  const { base, settings } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/invitations/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      deviceId: settings.deviceId,
      deviceLabel: payload.deviceLabel || `${payload.displayName}'s Device`,
    }),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    token?: string;
    user?: FamilyUserSummary;
    grantedShares?: ServerResourceShare[];
    error?: string;
  };
  if (!res.ok || !json.ok || !json.token || !json.user) {
    throw new Error(json.error || `Redeem failed (HTTP ${res.status})`);
  }
  const { reloading } = await activateAccount(base, json.token, json.user.userId, fetchImpl);
  return { token: json.token, user: json.user, grantedShares: json.grantedShares ?? [], reloading };
}

export async function revokeFamilyInvitation(inviteId: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/invitations/${encodeURIComponent(inviteId)}/revoke`, {
    method: 'POST',
    headers,
  });
  const json = (await res.json()) as { ok?: boolean };
  return Boolean(res.ok && json.ok);
}

export async function listResourceShares(fetchImpl: typeof fetch = fetch): Promise<ServerResourceShare[]> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/shares`, { headers });
  if (!res.ok) return [];
  const json = (await res.json()) as { ok?: boolean; shares?: ServerResourceShare[] };
  return json.shares ?? [];
}

export async function grantResourceShare(
  payload: {
    targetUserId: string;
    resourceType: 'record' | 'calendar' | 'collection' | 'workspace';
    resourceId: string;
    permission: 'read' | 'edit';
    label?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<ServerResourceShare> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/shares`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as { ok?: boolean; share?: ServerResourceShare; error?: string };
  if (!res.ok || !json.ok || !json.share) throw new Error(json.error || `Share failed (HTTP ${res.status})`);
  return json.share;
}

export async function revokeResourceShare(shareId: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/shares/${encodeURIComponent(shareId)}`, {
    method: 'DELETE',
    headers,
  });
  const json = (await res.json()) as { ok?: boolean };
  return Boolean(res.ok && json.ok);
}

export async function listShareActivity(limit = 40, fetchImpl: typeof fetch = fetch): Promise<ServerShareActivity[]> {
  const { base, headers } = await resolveApiContext();
  const res = await fetchImpl(`${base}/api/shares/activity?limit=${limit}`, { headers });
  if (!res.ok) return [];
  const json = (await res.json()) as { ok?: boolean; activity?: ServerShareActivity[] };
  return json.activity ?? [];
}
