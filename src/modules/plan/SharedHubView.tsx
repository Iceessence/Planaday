import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Check, Copy, History, Lock, Plus, RefreshCw, Share2, Shield, Trash2, UserPlus, Users } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { isRecordShared } from '../../core/recordVisibility';
import { updateRecord } from '../../core/repository';
import {
  createFamilyInvitation,
  grantResourceShare,
  listFamilyInvitations,
  listFamilyUsers,
  listResourceShares,
  listShareActivity,
  redeemFamilyInvitation,
  registerFamilyUser,
  revokeFamilyInvitation,
  revokeResourceShare,
  signInFamilyUser,
  type FamilyUserSummary,
  type ServerInvitationSummary,
  type ServerResourceShare,
  type ServerShareActivity,
} from '../../core/sharing';
import { useOpenRecord } from '../../components/Common/recordNavigation';
import type { LifeRecord } from '../../core/types';

type HubTab = 'items' | 'shares' | 'family' | 'activity';

export const SharedHubView: React.FC = () => {
  const { settings, patchSettings, allWorkspaceRecords, pushToast, triggerSyncNow } = useApp();
  const openRecord = useOpenRecord();

  const [tab, setTab] = useState<HubTab>('items');
  const [typeFilter, setTypeFilter] = useState<'all' | 'event' | 'task' | 'chore' | 'note' | 'grocery_item'>('all');
  const [loadingServer, setLoadingServer] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [users, setUsers] = useState<FamilyUserSummary[]>([]);
  const [shares, setShares] = useState<ServerResourceShare[]>([]);
  const [invitations, setInvitations] = useState<ServerInvitationSummary[]>([]);
  const [activity, setActivity] = useState<ServerShareActivity[]>([]);

  // Share form state
  const [shareTargetUserId, setShareTargetUserId] = useState('');
  const [shareKind, setShareKind] = useState<'calendar' | 'collection' | 'record' | 'workspace'>('calendar');
  const [shareResourceId, setShareResourceId] = useState('cal_family');
  const [sharePermission, setSharePermission] = useState<'read' | 'edit'>('edit');

  // Family member / invitation forms
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [inviteLabel, setInviteLabel] = useState('Spouse / Family Member');
  const [inviteShareCal, setInviteShareCal] = useState(true);
  const [inviteShareGrocery, setInviteShareGrocery] = useState(true);
  const [invitePerm, setInvitePerm] = useState<'read' | 'edit'>('edit');
  const [generatedInviteCode, setGeneratedInviteCode] = useState<string | null>(null);

  // Redeem / sign-in on family member's own device
  const [redeemCode, setRedeemCode] = useState('');
  const [redeemUsername, setRedeemUsername] = useState('');
  const [redeemName, setRedeemName] = useState('');
  const [redeemPass, setRedeemPass] = useState('');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPass, setLoginPass] = useState('');

  const sharedRecords = useMemo(() => {
    return allWorkspaceRecords.filter((r) => {
      if (!isRecordShared(r)) return false;
      if (typeFilter !== 'all' && r.type !== typeFilter) return false;
      return true;
    });
  }, [allWorkspaceRecords, typeFilter]);

  const ownShareableRecords = useMemo(
    () =>
      allWorkspaceRecords
        .filter((r) => r.sharePermission !== 'read' && r.sharePermission !== 'edit' && ['event', 'task', 'chore', 'note', 'grocery_item'].includes(r.type))
        .slice(0, 60),
    [allWorkspaceRecords]
  );

  const refreshServerSharing = useCallback(async () => {
    if (settings.operatingMode !== 'docker-sync') {
      setServerError('Connect to your Planaday Sync Server in Settings → 3-Mode Sync to manage multi-user accounts and server-enforced sharing.');
      return;
    }
    setLoadingServer(true);
    setServerError(null);
    try {
      const [u, sh, inv, act] = await Promise.all([
        listFamilyUsers().catch(() => []),
        listResourceShares().catch(() => []),
        listFamilyInvitations().catch(() => []),
        listShareActivity(40).catch(() => []),
      ]);
      setUsers(u);
      setShares(sh);
      setInvitations(inv);
      setActivity(act);
      if (!shareTargetUserId && u.length > 0) {
        const nonOwner = u.find((x) => x.role !== 'owner') ?? u[0];
        if (nonOwner) setShareTargetUserId(nonOwner.userId);
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Could not contact Planaday sync server.');
    } finally {
      setLoadingServer(false);
    }
  }, [settings.operatingMode, shareTargetUserId]);

  useEffect(() => {
    if (settings.operatingMode === 'docker-sync') {
      void refreshServerSharing();
    }
  }, [settings.operatingMode, refreshServerSharing]);

  const userNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(u.userId, `${u.displayName} (@${u.username})`);
    return map;
  }, [users]);

  const handleGrantShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareTargetUserId || !shareResourceId) {
      pushToast('Choose a family member and item to share.', { tone: 'warn' });
      return;
    }
    try {
      let label = shareResourceId;
      if (shareKind === 'calendar') {
        const cal = (settings.calendars ?? []).find((c) => c.id === shareResourceId);
        label = cal ? `${cal.emoji} ${cal.name}` : shareResourceId;
      } else if (shareKind === 'record') {
        const rec = allWorkspaceRecords.find((r) => r.id === shareResourceId);
        label = rec ? rec.title : shareResourceId;
        if (rec) {
          await updateRecord(rec.id, (cur) => ({
            ...cur,
            sharedWithUserIds: Array.from(new Set([...(cur.sharedWithUserIds ?? []), shareTargetUserId])),
          }));
        }
      }
      await grantResourceShare({
        targetUserId: shareTargetUserId,
        resourceType: shareKind,
        resourceId: shareResourceId,
        permission: sharePermission,
        label,
      });
      pushToast(`Shared "${label}" (${sharePermission === 'edit' ? 'Can Edit' : 'Read-Only'})`, { tone: 'ok' });
      await refreshServerSharing();
      void triggerSyncNow();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not grant share', { tone: 'warn' });
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() || !newPassphrase) return;
    try {
      const created = await registerFamilyUser({
        username: newUsername.trim(),
        displayName: newDisplayName.trim() || newUsername.trim(),
        passphrase: newPassphrase,
        role: 'member',
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassphrase('');
      setShareTargetUserId(created.userId);
      pushToast(`Created private account for ${created.displayName} (workspace ${created.privateWorkspaceId})`, { tone: 'ok' });
      await refreshServerSharing();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not create family account', { tone: 'warn' });
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const grants: ServerInvitationSummary['grantedShares'] = [];
      if (inviteShareCal) {
        grants.push({ resourceType: 'calendar', resourceId: 'cal_family', permission: invitePerm, label: 'Shared Family Calendar' });
      }
      if (inviteShareGrocery) {
        grants.push({ resourceType: 'collection', resourceId: 'grocery_item', permission: invitePerm, label: 'Shared Grocery List' });
      }
      const res = await createFamilyInvitation({
        label: inviteLabel.trim() || 'Family Member',
        targetRole: 'member',
        grantedShares: grants,
        ttlHours: 72,
      });
      setGeneratedInviteCode(res.code);
      pushToast(`Created family invitation code ${res.code}`, { tone: 'ok' });
      await refreshServerSharing();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not create invitation', { tone: 'warn' });
    }
  };

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={22} /> Shared Family Hub
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Only explicitly shared calendars, notes, tasks, chores, and groceries appear here. Private records stay isolated per user on the database and sync server.
          </p>
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <select
            aria-label="Global view data scope"
            className="dp-select"
            style={{ width: 'auto' }}
            value={settings.activeViewScope ?? 'combined'}
            onChange={(e) => void patchSettings({ activeViewScope: e.target.value as 'personal' | 'shared' | 'combined' })}
          >
            <option value="combined">Modules: Personal + Shared</option>
            <option value="personal">Modules: Personal Only</option>
            <option value="shared">Modules: Shared Only</option>
          </select>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => void refreshServerSharing()} disabled={loadingServer}>
            <RefreshCw size={14} /> {loadingServer ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Shared hub sections" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'items' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('items')}>
          <Share2 size={14} /> Shared Items ({sharedRecords.length})
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'shares' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('shares')}>
          <Shield size={14} /> Permissions &amp; Sharing ({shares.length})
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'family' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('family')}>
          <UserPlus size={14} /> Family Accounts &amp; Invites ({users.length})
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${tab === 'activity' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('activity')}>
          <History size={14} /> Shared Activity ({activity.length})
        </button>
      </div>

      {serverError && (
        <div className="dp-card" style={{ borderColor: 'var(--dp-warn)', fontSize: '0.84rem' }}>
          <strong>Sync Server Notice:</strong> {serverError}
        </div>
      )}

      {/* TAB 1: Shared Items ONLY */}
      {tab === 'items' && (
        <div className="dp-stack" style={{ gap: 10 }}>
          <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Shared item type" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                ['all', 'All Shared'],
                ['event', '📅 Calendar'],
                ['task', '✅ Tasks'],
                ['chore', '🧹 Chores'],
                ['note', '📝 Notes'],
                ['grocery_item', '🛒 Groceries'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`dp-chip ${typeFilter === k ? 'active' : ''}`}
                onClick={() => setTypeFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>

          {sharedRecords.length === 0 ? (
            <div className="dp-card dp-stack" style={{ padding: 18, alignItems: 'flex-start' }}>
              <strong>No shared items yet</strong>
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
                Your private notes, tasks, diary, finances, and laboratory records stay strictly private. Use the <strong>Permissions &amp; Sharing</strong> tab to share a family calendar, grocery list, or individual record with read-only or edit access.
              </p>
            </div>
          ) : (
            <div className="dp-stack" style={{ gap: 8 }}>
              {sharedRecords.map((rec: LifeRecord) => (
                <div key={rec.id} className="dp-card dp-between" style={{ padding: '10px 12px', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <strong>{rec.title}</strong>
                      <span className="dp-pill">{rec.type.replace('_', ' ')}</span>
                      <span className={`dp-pill ${rec.sharePermission === 'read' ? '' : 'highlight'}`}>
                        {rec.sharePermission === 'read'
                          ? '👁 Read-Only'
                          : rec.sharePermission === 'edit'
                            ? '✏️ Shared (Can Edit)'
                            : '🏡 Shared by You'}
                      </span>
                      {rec.ownerUserId && (
                        <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
                          Owner: {userNameById.get(rec.ownerUserId) || rec.ownerUserId}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="dp-row" style={{ gap: 6 }}>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => openRecord(rec)}>
                      Open
                    </button>
                    {rec.sharePermission !== 'read' && rec.sharePermission !== 'edit' && rec.sharedWithAll && (
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={async () => {
                          await updateRecord(rec.id, (cur) => ({ ...cur, sharedWithAll: false, sharedWithProfileIds: [] }));
                          pushToast(`Made "${rec.title}" private again`, { canUndo: true });
                        }}
                      >
                        <Lock size={13} /> Make Private
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Server-Enforced Resource Shares */}
      {tab === 'shares' && (
        <div className="dp-stack" style={{ gap: 12 }}>
          <form className="dp-card dp-stack" style={{ padding: 14, gap: 10 }} onSubmit={handleGrantShare}>
            <strong>Grant Selective Access (Server &amp; Database Enforced)</strong>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label className="dp-row" style={{ gap: 5 }}>
                <span className="dp-muted">Family Member:</span>
                <select
                  aria-label="Target family member"
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={shareTargetUserId}
                  onChange={(e) => setShareTargetUserId(e.target.value)}
                >
                  <option value="">Select account…</option>
                  {users.map((u) => (
                    <option key={u.userId} value={u.userId}>
                      {u.displayName} (@{u.username})
                    </option>
                  ))}
                </select>
              </label>

              <label className="dp-row" style={{ gap: 5 }}>
                <span className="dp-muted">What to share:</span>
                <select
                  aria-label="Share resource type"
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={shareKind}
                  onChange={(e) => {
                    const next = e.target.value as typeof shareKind;
                    setShareKind(next);
                    if (next === 'calendar') setShareResourceId('cal_family');
                    else if (next === 'collection') setShareResourceId('grocery_item');
                    else if (next === 'workspace') setShareResourceId(settings.activeWorkspaceId);
                    else setShareResourceId(ownShareableRecords[0]?.id || '');
                  }}
                >
                  <option value="calendar">Shared Calendar</option>
                  <option value="collection">Shared Collection (Groceries / Chores / Tasks / Notes)</option>
                  <option value="record">Individual Record</option>
                  <option value="workspace">Entire Workspace</option>
                </select>
              </label>

              {shareKind === 'calendar' && (
                <select aria-label="Calendar to share" className="dp-select" style={{ width: 'auto' }} value={shareResourceId} onChange={(e) => setShareResourceId(e.target.value)}>
                  <option value="cal_family">🏡 Shared Family Calendar</option>
                  {(settings.calendars ?? []).map((c) => (
                    <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
                  ))}
                </select>
              )}

              {shareKind === 'collection' && (
                <select aria-label="Collection to share" className="dp-select" style={{ width: 'auto' }} value={shareResourceId} onChange={(e) => setShareResourceId(e.target.value)}>
                  <option value="grocery_item">🛒 Shared Grocery List</option>
                  <option value="chore">🧹 Shared Chores</option>
                  <option value="task">✅ Shared Tasks</option>
                  <option value="note">📝 Shared Notes</option>
                  <option value="event">📅 All Calendar Events</option>
                </select>
              )}

              {shareKind === 'record' && (
                <select aria-label="Individual record to share" className="dp-select" style={{ width: 'auto', maxWidth: 260 }} value={shareResourceId} onChange={(e) => setShareResourceId(e.target.value)}>
                  <option value="">Choose record…</option>
                  {ownShareableRecords.map((r) => (
                    <option key={r.id} value={r.id}>[{r.type}] {r.title}</option>
                  ))}
                </select>
              )}

              {shareKind === 'workspace' && (
                <select aria-label="Workspace to share" className="dp-select" style={{ width: 'auto' }} value={shareResourceId} onChange={(e) => setShareResourceId(e.target.value)}>
                  {settings.workspaces.map((w) => (
                    <option key={w.id} value={w.id}>{w.emoji} {w.name}</option>
                  ))}
                </select>
              )}

              <select aria-label="Share permission level" className="dp-select" style={{ width: 'auto' }} value={sharePermission} onChange={(e) => setSharePermission(e.target.value as 'read' | 'edit')}>
                <option value="edit">✏️ Can Edit</option>
                <option value="read">👁 Read-Only</option>
              </select>

              <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
                <Plus size={14} /> Share Now
              </button>
            </div>
          </form>

          <div className="dp-stack" style={{ gap: 8 }}>
            <strong>Active Shares ({shares.length})</strong>
            {shares.length === 0 ? (
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.85rem' }}>No active server shares yet.</p>
            ) : (
              shares.map((s) => (
                <div key={s.shareId} className="dp-card dp-between" style={{ padding: '10px 12px', gap: 8, flexWrap: 'wrap' }}>
                  <div>
                    <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <Calendar size={14} />
                      <strong>{s.label || s.resourceId}</strong>
                      <span className="dp-pill">{s.resourceType}</span>
                      <span className="dp-pill highlight">{s.permission === 'edit' ? 'Can Edit' : 'Read-Only'}</span>
                    </div>
                    <div className="dp-muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>
                      From {userNameById.get(s.ownerUserId) || s.ownerUserId} → {userNameById.get(s.targetUserId) || s.targetUserId}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="dp-btn dp-btn-danger dp-btn-sm"
                    onClick={async () => {
                      await revokeResourceShare(s.shareId);
                      pushToast('Access revoked — revoked records will be evicted from the member’s device on next sync.', { tone: 'ok' });
                      await refreshServerSharing();
                    }}
                  >
                    <Trash2 size={13} /> Revoke Access
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Family Accounts & Invitations */}
      {tab === 'family' && (
        <div className="dp-stack" style={{ gap: 14 }}>
          <div className="dp-grid-2" style={{ gap: 12 }}>
            <form className="dp-card dp-stack" style={{ padding: 14, gap: 8 }} onSubmit={handleCreateInvite}>
              <strong>1. Invite Family Member (Recommended)</strong>
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                Generates a one-time invite code so your spouse or family member creates their own private login and workspace while automatically receiving only the shared items you pick below.
              </p>
              <input className="dp-input" placeholder="Member label (e.g., Wife / Partner)" value={inviteLabel} onChange={(e) => setInviteLabel(e.target.value)} />
              <label className="dp-row" style={{ gap: 6, cursor: 'pointer', fontSize: '0.84rem' }}>
                <input type="checkbox" checked={inviteShareCal} onChange={(e) => setInviteShareCal(e.target.checked)} />
                <span>Include Shared Family Calendar</span>
              </label>
              <label className="dp-row" style={{ gap: 6, cursor: 'pointer', fontSize: '0.84rem' }}>
                <input type="checkbox" checked={inviteShareGrocery} onChange={(e) => setInviteShareGrocery(e.target.checked)} />
                <span>Include Shared Grocery List</span>
              </label>
              <label className="dp-row" style={{ gap: 6, fontSize: '0.84rem' }}>
                <span className="dp-muted">Default permission:</span>
                <select className="dp-select" style={{ width: 'auto' }} value={invitePerm} onChange={(e) => setInvitePerm(e.target.value as 'read' | 'edit')}>
                  <option value="edit">Can Edit</option>
                  <option value="read">Read-Only</option>
                </select>
              </label>
              <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
                <UserPlus size={14} /> Generate Invitation Code
              </button>
              {generatedInviteCode && (
                <div className="dp-card dp-between" style={{ padding: '8px 10px', background: 'var(--dp-highlight)' }}>
                  <code style={{ fontWeight: 700, fontSize: '0.96rem' }}>{generatedInviteCode}</code>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(generatedInviteCode);
                      pushToast('Copied invitation code!');
                    }}
                  >
                    <Copy size={13} /> Copy
                  </button>
                </div>
              )}
            </form>

            <form className="dp-card dp-stack" style={{ padding: 14, gap: 8 }} onSubmit={handleCreateAccount}>
              <strong>2. Direct Family Account Creation (Owner)</strong>
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                Each user gets their own username, scrypt-hashed passphrase, and isolated private workspace. Neither user automatically sees the other’s private data.
              </p>
              <input className="dp-input" placeholder="Username (e.g., sarah)" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} />
              <input className="dp-input" placeholder="Display name (e.g., Sarah)" value={newDisplayName} onChange={(e) => setNewDisplayName(e.target.value)} />
              <input type="password" className="dp-input" placeholder="Passphrase (min 8 chars)" value={newPassphrase} onChange={(e) => setNewPassphrase(e.target.value)} />
              <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
                <Check size={14} /> Create Private Family Account
              </button>
            </form>
          </div>

          <div className="dp-grid-2" style={{ gap: 12 }}>
            <form
              className="dp-card dp-stack"
              style={{ padding: 14, gap: 8 }}
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await redeemFamilyInvitation({
                    code: redeemCode,
                    username: redeemUsername,
                    displayName: redeemName || redeemUsername,
                    passphrase: redeemPass,
                  });
                  if (res.reloading) return;
                  pushToast(`Welcome ${res.user.displayName}! Connected to your private workspace.`, { tone: 'ok' });
                  setRedeemCode('');
                  setRedeemPass('');
                  void triggerSyncNow();
                  await refreshServerSharing();
                } catch (err) {
                  pushToast(err instanceof Error ? err.message : 'Could not redeem invite', { tone: 'warn' });
                }
              }}
            >
              <strong>Join Family Server with Invite Code</strong>
              <input className="dp-input" placeholder="Invitation code (FAM-XXXXXXXX)" value={redeemCode} onChange={(e) => setRedeemCode(e.target.value)} />
              <input className="dp-input" placeholder="Choose your username" value={redeemUsername} onChange={(e) => setRedeemUsername(e.target.value)} />
              <input className="dp-input" placeholder="Your display name" value={redeemName} onChange={(e) => setRedeemName(e.target.value)} />
              <input type="password" className="dp-input" placeholder="Choose your private passphrase (min 8 chars)" value={redeemPass} onChange={(e) => setRedeemPass(e.target.value)} />
              <button type="submit" className="dp-btn dp-btn-sm">Redeem Invitation &amp; Connect</button>
            </form>

            <form
              className="dp-card dp-stack"
              style={{ padding: 14, gap: 8 }}
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await signInFamilyUser({ username: loginUsername, passphrase: loginPass });
                  if (res.reloading) return;
                  pushToast(`Signed in as ${res.user.displayName}`, { tone: 'ok' });
                  setLoginPass('');
                  void triggerSyncNow();
                  await refreshServerSharing();
                } catch (err) {
                  pushToast(err instanceof Error ? err.message : 'Sign-in failed', { tone: 'warn' });
                }
              }}
            >
              <strong>Sign In as Existing Family User</strong>
              <input className="dp-input" placeholder="Username" value={loginUsername} onChange={(e) => setLoginUsername(e.target.value)} />
              <input type="password" className="dp-input" placeholder="Passphrase" value={loginPass} onChange={(e) => setLoginPass(e.target.value)} />
              <button type="submit" className="dp-btn dp-btn-sm">Sign In This Device</button>
            </form>
          </div>

          {invitations.length > 0 && (
            <div className="dp-card dp-stack" style={{ padding: 12, gap: 6 }}>
              <strong>Pending &amp; Recent Invitations</strong>
              {invitations.map((inv) => (
                <div key={inv.inviteId} className="dp-between" style={{ fontSize: '0.82rem', borderBottom: '1px dotted var(--dp-border)', paddingBottom: 4 }}>
                  <span>
                    <strong>{inv.label}</strong> · {inv.grantedShares.length} share(s) ·{' '}
                    {inv.revokedAt ? 'Revoked' : inv.redeemedAt ? 'Redeemed ✓' : `Expires ${inv.expiresAt.slice(0, 10)}`}
                  </span>
                  {!inv.revokedAt && !inv.redeemedAt && (
                    <button
                      type="button"
                      className="dp-btn dp-btn-danger dp-btn-sm"
                      onClick={async () => {
                        await revokeFamilyInvitation(inv.inviteId);
                        pushToast('Revoked invitation');
                        await refreshServerSharing();
                      }}
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Shared Activity History */}
      {tab === 'activity' && (
        <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
          <strong>Shared Activity History</strong>
          {activity.length === 0 ? (
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.85rem' }}>No shared activity recorded yet.</p>
          ) : (
            activity.map((entry) => (
              <div key={entry.id} className="dp-between" style={{ fontSize: '0.82rem', borderBottom: '1px dotted var(--dp-border)', paddingBottom: 6 }}>
                <div>
                  <strong>{entry.actorName}</strong> · <span className="dp-pill">{entry.action}</span> · {entry.detail}
                </div>
                <span className="dp-muted">{entry.at.slice(0, 16).replace('T', ' ')}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
