import { beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { createDefaultSettings, db, getOrInitSettings } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { deleteVaultSecret, loadVaultSecret, saveVaultSecret } from '../src/core/secureVault';
import {
  callHomeAssistantService,
  isSensitiveHomeAssistantAction,
  saveHomeAssistantToken,
} from '../src/core/homeAssistant';
import { validateHomeAssistantBaseUrl } from '../server/homeAssistantProxy';
import {
  evaluateAutomations,
  registerAutomationRuntime,
  type AutomationRulePayload,
} from '../src/core/automations';

describe('Encrypted Secret Vault & Home Assistant Security Guards', () => {
  beforeEach(async () => {
    await db.records.clear();
    await db.settings.clear();
    await getOrInitSettings();
  });

  it('encrypts Home Assistant tokens at rest in IndexedDB (never stored in plaintext)', async () => {
    const secret = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.super_secret_llat';
    await saveVaultSecret('test_ha_token', secret);

    // Raw stored IndexedDB vault object must NOT contain plaintext secret!
    const rawVault = new Dexie('planaday-browser-credential-vault');
    try {
      await rawVault.open();
      const entries = await rawVault.table('entries').toArray();
      const key = await rawVault.table('keys').get('device');
      const entry = entries.find(item => item.id.includes('test_ha_token'));
      expect(Object.prototype.toString.call(entry?.data)).toBe('[object ArrayBuffer]');
      expect(new TextDecoder().decode(entry.data)).not.toContain(secret);
      expect(key.key.extractable).toBe(false);
      expect(JSON.stringify(await db.settings.toArray())).not.toContain(secret);
    } finally { rawVault.close(); }

    const decrypted = await loadVaultSecret('test_ha_token');
    expect(decrypted).toBe(secret);

    await deleteVaultSecret('test_ha_token');
    expect(await loadVaultSecret('test_ha_token')).toBe('');
  });

  it('requires explicit confirmation for sensitive security actions (locks, garage covers, alarms) and validates HA URLs', async () => {
    expect(isSensitiveHomeAssistantAction('lock', 'unlock')).toBe(true);
    expect(isSensitiveHomeAssistantAction('alarm_control_panel', 'alarm_disarm')).toBe(true);
    expect(
      isSensitiveHomeAssistantAction('cover', 'open_cover', {
        entity_id: 'cover.garage_door',
        attributes: { device_class: 'garage' },
      })
    ).toBe(true);
    expect(isSensitiveHomeAssistantAction('light', 'toggle')).toBe(false);
    expect(isSensitiveHomeAssistantAction('scene', 'turn_on')).toBe(false);

    // Validate HA proxy URL rules (allows LAN/Tailscale, blocks cloud metadata & embedded creds)
    expect(validateHomeAssistantBaseUrl('http://192.168.88.50:8123').hostname).toBe('192.168.88.50');
    expect(() => validateHomeAssistantBaseUrl('http://169.254.169.254')).toThrow(/Blocked metadata host/i);
    expect(() => validateHomeAssistantBaseUrl('http://user:pass@192.168.88.50:8123')).toThrow(/credentials/i);

    await saveHomeAssistantToken('ha_test_token_123456789');
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    const haCfg = {
      enabled: true,
      localUrl: 'http://192.168.88.50:8123',
      remoteUrl: '',
      useServerProxy: false,
      dashboardPath: '/lovelace/0',
      pinnedEntityIds: [],
      allowEmbeddedDashboard: true,
    };
    const settings = createDefaultSettings();

    // Without confirmation -> BLOCKED (fetch never called!)
    const blocked = await callHomeAssistantService(haCfg, settings, 'lock', 'unlock', { entity_id: 'lock.front_door' }, { fetchImpl: mockFetch });
    expect(blocked.ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();

    // With explicit confirmation -> ALLOWED
    const allowed = await callHomeAssistantService(
      haCfg,
      settings,
      'lock',
      'unlock',
      { entity_id: 'lock.front_door' },
      { confirmedSensitive: true, fetchImpl: mockFetch }
    );
    expect(allowed.ok).toBe(true);
    // Independent Prompt 1.10 review: a safe read selects one endpoint, then the command is sent exactly once.
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const posts = mockFetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(String(posts[0][0])).toBe('http://192.168.88.50:8123/api/services/lock/unlock');
  });
});

describe('Completed Local Automation Engine', () => {
  beforeEach(async () => {
    await db.records.clear();
    await db.settings.clear();
    await getOrInitSettings();
  });

  it('executes multi-condition rules, real runtime callbacks, maintenance logs, and blocks unattended security HA actions', async () => {
    const navSpy = vi.fn();
    const timerSpy = vi.fn();
    const notifySpy = vi.fn();
    const unsub = registerAutomationRuntime({ navigate: navSpy, startTimer: timerSpy, notify: notifySpy });

    // 1. Pantry zero -> Grocery item
    await createRecord<AutomationRulePayload>('automation_rule', 'Low Pantry -> Groceries', {
      enabled: true,
      trigger: 'pantry_staple_zero',
      conditionThreshold: 0,
      action: 'add_to_grocery_list',
    });

    // 2. Focus timer ended -> real 5m break timer!
    await createRecord<AutomationRulePayload>('automation_rule', 'Focus -> 5m Break', {
      enabled: true,
      trigger: 'focus_timer_ended',
      action: 'prompt_break_timer',
    });

    // 3. Chore completed -> Maintenance log note
    await createRecord<AutomationRulePayload>('automation_rule', 'Chore -> Maintenance Log', {
      enabled: true,
      trigger: 'chore_completed',
      action: 'log_maintenance_entry',
      actionTargetLabel: 'Home Maintenance Log',
    });

    // 4. Sunday 19:00 -> Weekly Review note
    await createRecord<AutomationRulePayload>('automation_rule', 'Sunday Weekly Review', {
      enabled: true,
      trigger: 'scheduled_time',
      conditions: [
        { field: 'weekday', operator: 'eq', value: 0 },
        { field: 'timeHHMM', operator: 'eq', value: '19:00' },
      ],
      action: 'create_review_note',
      actionTargetLabel: 'Weekly Review — {{date}}',
    });

    // 5. Unattended lock unlock attempt via automation MUST be blocked
    await createRecord<AutomationRulePayload>('automation_rule', 'Blocked Security Rule', {
      enabled: true,
      trigger: 'alarm_dismissed',
      action: 'ha_call_service',
      actions: [{ action: 'ha_call_service', haDomain: 'lock', haService: 'unlock', haEntityId: 'lock.front' }],
    });

    const r1 = await evaluateAutomations('pantry_staple_zero', { subjectName: 'Olive Oil', numericValue: 0, todayIso: '2026-11-29' });
    expect(r1[0].matched).toBe(true);
    const groceries = (await db.records.where('type').equals('grocery_item').toArray()).filter((g) => !g.deletedAt);
    expect(groceries.some((g) => g.title === 'Olive Oil')).toBe(true);

    // Idempotency prevents duplicate run for same event
    const r1Dup = await evaluateAutomations('pantry_staple_zero', { subjectName: 'Olive Oil', numericValue: 0, todayIso: '2026-11-29' });
    expect(r1Dup[0].matched).toBe(false);

    // Focus timer ended launches real 5m break timer callback
    const r2 = await evaluateAutomations('focus_timer_ended', { subjectName: 'Deep Work', todayIso: '2026-11-29' });
    expect(r2[0].matched).toBe(true);
    expect(timerSpy).toHaveBeenCalledWith('Stretch Break', 300, 'countdown');

    // Chore completed creates/appends Maintenance Log note
    const r3 = await evaluateAutomations('chore_completed', { subjectName: 'Replace HVAC Filter', todayIso: '2026-11-29' });
    expect(r3[0].matched).toBe(true);
    const notes = await db.records.where('type').equals('note').toArray();
    const maint = notes.find((n) => n.title === 'Home Maintenance Log');
    expect(String(maint?.payload.content)).toContain('Replace HVAC Filter');

    // Sunday 19:00 creates Weekly Review note (while Monday 19:00 does NOT!)
    const r4Miss = await evaluateAutomations('scheduled_time', { weekday: 1, timeHHMM: '19:00', todayIso: '2026-11-30' });
    expect(r4Miss[0].matched).toBe(false);
    const r4Hit = await evaluateAutomations('scheduled_time', { weekday: 0, timeHHMM: '19:00', todayIso: '2026-11-29' });
    expect(r4Hit[0].matched).toBe(true);
    const allNotes = await db.records.where('type').equals('note').toArray();
    expect(allNotes.some((n) => n.title === 'Weekly Review — 2026-11-29')).toBe(true);

    // Alarm dismissed automation trying to unlock a lock returns security error!
    const r5 = await evaluateAutomations('alarm_dismissed', { subjectName: 'Wake Up', todayIso: '2026-11-29' });
    expect(r5[0].error).toMatch(/Sensitive security devices/i);

    unsub();
  });
});
