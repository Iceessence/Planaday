import { db, getOrInitSettings } from './db';
import { isRecordReadOnly } from './recordVisibility';
import { createRecord, updateRecord } from './repository';
import { canonicalizeIngredientName, inferAisle } from './kitchenActions';
import { callHomeAssistantService, isSensitiveHomeAssistantAction } from './homeAssistant';
import { musicPlayer } from './musicPlayer';
import { fetchPlaylistDetail, getServersForActiveProfile } from './navidrome';
import { getOfflineProfileScope } from './offlineMusic';
import { getBuildDistributionChannel, isFeatureEntitled } from './entitlements';
import type { AppSettings, GroceryItemPayload, LifeRecord, NavView, NotePayload, RecordType, TaskPayload } from './types';

export type AutomationTrigger =
  | 'alarm_dismissed'
  | 'pantry_staple_zero'
  | 'inventory_low'
  | 'focus_timer_ended'
  | 'timer_started'
  | 'med_low_stock'
  | 'task_completed'
  | 'chore_completed'
  | 'habit_completed'
  | 'calendar_event_started'
  | 'receipt_imported'
  | 'record_changed'
  | 'ha_entity_state'
  | 'scheduled_time';

export type AutomationAction =
  | 'open_morning_kickoff'
  | 'open_view'
  | 'add_to_grocery_list'
  | 'create_task'
  | 'create_refill_task'
  | 'start_timer'
  | 'prompt_break_timer'
  | 'send_notification'
  | 'create_review_note'
  | 'log_maintenance_entry'
  | 'refresh_recipe_availability'
  | 'ha_call_service'
  | 'music_play_playlist'
  | 'music_pause'
  | 'music_set_volume';

export interface AutomationCondition {
  field: 'numericValue' | 'subjectName' | 'category' | 'tag' | 'entityId' | 'state' | 'weekday' | 'timeHHMM';
  operator: 'lte' | 'lt' | 'gte' | 'gt' | 'eq' | 'neq' | 'contains';
  value: string | number;
}

export interface AutomationActionStep {
  action: AutomationAction;
  targetLabel?: string;
  targetView?: NavView;
  durationSec?: number;
  category?: string;
  haDomain?: string;
  haService?: string;
  haEntityId?: string;
  delaySec?: number;
}

export interface AutomationRunLogEntry {
  at: string;
  status: 'success' | 'skipped' | 'error';
  summary: string;
  error?: string;
  dryRun?: boolean;
}

export interface AutomationRulePayload {
  enabled: boolean;
  trigger: AutomationTrigger;
  conditionField?: string;
  conditionThreshold?: number;
  conditionLogic?: 'all' | 'any';
  conditions?: AutomationCondition[];
  action: AutomationAction;
  actionTargetLabel?: string;
  actions?: AutomationActionStep[];
  delaySec?: number;
  runtimeScope?: 'in_app' | 'background_capable';
  lastFiredKey?: string;
  lastError?: string | null;
  fireCount?: number;
  executionHistory?: AutomationRunLogEntry[];
}

export interface AutomationExecutionResult {
  ruleId: string;
  ruleTitle: string;
  matched: boolean;
  dryRun: boolean;
  skippedReason?: string;
  error?: string;
  effectSummary: string;
  navigateView?: NavView;
}

export interface AutomationTriggerContext {
  subjectName?: string;
  itemName?: string;
  numericValue?: number;
  category?: string;
  tags?: string[];
  entityId?: string;
  state?: string;
  weekday?: number; // 0=Sun..6=Sat
  timeHHMM?: string;
  todayIso?: string;
  workspaceId?: string;
  profileId?: string | null;
  idempotencyKey?: string;
  /** Prompt 2.4.1A1 (OWNER-FIX-03): the user action that triggered the rule; its writes join that action's undo. */
  operationId?: string;
  dryRun?: boolean;
  _visitedRuleIds?: Set<string>;
  _depth?: number;
}

export interface AutomationRuntimeCallbacks {
  navigate?: (view: NavView) => void;
  startTimer?: (label: string, durationSec: number, kind?: 'countdown' | 'pomodoro') => Promise<unknown> | void;
  notify?: (title: string, body: string) => void;
}

let runtimeCallbacks: AutomationRuntimeCallbacks = {};

export function registerAutomationRuntime(callbacks: AutomationRuntimeCallbacks): () => void {
  runtimeCallbacks = { ...runtimeCallbacks, ...callbacks };
  return () => {
    runtimeCallbacks = {};
  };
}

export const NUMERIC_TRIGGERS = new Set<AutomationTrigger>(['med_low_stock', 'pantry_staple_zero', 'inventory_low']);

export const TRIGGER_CATALOG: Array<{
  id: AutomationTrigger;
  label: string;
  runtimeScope: 'in_app' | 'background_capable';
  description: string;
}> = [
  { id: 'pantry_staple_zero', label: 'Pantry staple runs low / zero', runtimeScope: 'in_app', description: 'Fires when a pantry lot quantity drops to or below threshold.' },
  { id: 'inventory_low', label: 'Inventory item below threshold', runtimeScope: 'in_app', description: 'Fires when supplies or lab inventory drop low.' },
  { id: 'med_low_stock', label: 'Medication supply low', runtimeScope: 'in_app', description: 'Fires when doses remaining reach your refill threshold.' },
  { id: 'calendar_event_started', label: 'Calendar event starts', runtimeScope: 'background_capable', description: 'Fires when a scheduled calendar event reaches its start time.' },
  { id: 'focus_timer_ended', label: 'Focus / Pomodoro timer finishes', runtimeScope: 'background_capable', description: 'Fires automatically when a countdown or focus timer completes.' },
  { id: 'timer_started', label: 'Timer started', runtimeScope: 'in_app', description: 'Fires when any countdown or focus timer begins.' },
  { id: 'alarm_dismissed', label: 'Smart alarm dismissed', runtimeScope: 'background_capable', description: 'Fires right after dismissing a ringing alarm.' },
  { id: 'task_completed', label: 'Task completed', runtimeScope: 'in_app', description: 'Fires when a task is marked complete.' },
  { id: 'chore_completed', label: 'Chore completed', runtimeScope: 'in_app', description: 'Fires when a household chore is completed.' },
  { id: 'habit_completed', label: 'Habit checked off', runtimeScope: 'in_app', description: 'Fires when a daily habit is logged.' },
  { id: 'receipt_imported', label: 'Receipt imported', runtimeScope: 'in_app', description: 'Fires after importing items from a grocery receipt.' },
  { id: 'record_changed', label: 'Record created or updated', runtimeScope: 'in_app', description: 'Fires when matching records change.' },
  { id: 'ha_entity_state', label: 'Home Assistant entity state changes', runtimeScope: 'in_app', description: 'Fires on live Home Assistant state_changed events.' },
  { id: 'scheduled_time', label: 'Recurring day & time schedule', runtimeScope: 'background_capable', description: 'Fires on a chosen day of week and HH:MM time (e.g., Sunday 19:00).' },
];

export const ACTION_CATALOG: Array<{ id: AutomationAction; label: string; description: string }> = [
  { id: 'add_to_grocery_list', label: 'Add item to Groceries', description: 'Adds subject or target item to Smart Grocery List (deduplicated).' },
  { id: 'create_task', label: 'Create Task', description: 'Creates a task with optional template variables ({{subject}}, {{date}}).' },
  { id: 'create_refill_task', label: 'Create Medication Refill Task', description: 'Creates a high-priority Refill task due today (deduplicated).' },
  { id: 'start_timer', label: 'Start Countdown Timer', description: 'Starts a live countdown or break timer immediately.' },
  { id: 'prompt_break_timer', label: 'Start 5m Stretch Break Timer', description: 'Launches a 5-minute break timer and sends a reminder.' },
  { id: 'open_morning_kickoff', label: 'Open Morning Kickoff Ritual', description: 'Opens the Morning Kickoff screen.' },
  { id: 'open_view', label: 'Navigate to Planaday Module', description: 'Opens a chosen view (Today, Calendar, Notes, Smart Home, etc.).' },
  { id: 'send_notification', label: 'Send Notification / Alert', description: 'Displays an alert toast and OS notification.' },
  { id: 'create_review_note', label: 'Create Weekly / Daily Review Note', description: 'Creates a structured reflection/review note in Notes.' },
  { id: 'log_maintenance_entry', label: 'Log Maintenance History Entry', description: 'Appends a timestamped completion note to your Maintenance Log.' },
  { id: 'refresh_recipe_availability', label: 'Refresh Pantry-Cookable Recipes', description: 'Checks current pantry lots against saved recipes and notifies matches.' },
  { id: 'music_play_playlist', label: 'Play Navidrome Playlist', description: 'Starts a chosen Navidrome playlist (by playlist ID or name) when this user-configured rule fires.' },
  { id: 'music_pause', label: 'Pause Planaday Music', description: 'Pauses active music playback smoothly.' },
  { id: 'music_set_volume', label: 'Set Music Playback Volume', description: 'Adjusts Planaday music relative volume (10–100%).' },
  { id: 'ha_call_service', label: 'Trigger Home Assistant Scene / Service', description: 'Activates safe Home Assistant scenes, lights, or switches (security devices blocked).' },
];

export const AUTOMATION_TEMPLATES: Array<{
  id: string;
  title: string;
  summary: string;
  payload: AutomationRulePayload;
}> = [
  {
    id: 'tpl_pantry_grocery',
    title: 'Low Pantry Staple → Add to Groceries',
    summary: 'When a pantry item hits 0, automatically add it to your Smart Grocery List.',
    payload: {
      enabled: true,
      trigger: 'pantry_staple_zero',
      conditionThreshold: 0,
      action: 'add_to_grocery_list',
      runtimeScope: 'in_app',
    },
  },
  {
    id: 'tpl_work_event_ha',
    title: 'Work Calendar Event → Activate Focus Lights Scene',
    summary: 'When a Work event starts, trigger a Home Assistant Focus Lights scene.',
    payload: {
      enabled: true,
      trigger: 'calendar_event_started',
      conditions: [{ field: 'category', operator: 'contains', value: 'work' }],
      action: 'ha_call_service',
      actions: [{ action: 'ha_call_service', haDomain: 'scene', haService: 'turn_on', haEntityId: 'scene.focus_lights', targetLabel: 'Focus Lights Scene' }],
      runtimeScope: 'in_app',
    },
  },
  {
    id: 'tpl_focus_break',
    title: 'Focus Timer Done → Start 5m Break Timer',
    summary: 'When a focus/Pomodoro timer completes, start a 5-minute break timer automatically.',
    payload: {
      enabled: true,
      trigger: 'focus_timer_ended',
      action: 'prompt_break_timer',
      actions: [{ action: 'prompt_break_timer', durationSec: 300, targetLabel: '5m Stretch Break' }],
      runtimeScope: 'background_capable',
    },
  },
  {
    id: 'tpl_chore_maintenance',
    title: 'Chore Completed → Log Maintenance History',
    summary: 'When a chore is completed, record a timestamped entry in your Home Maintenance Log note.',
    payload: {
      enabled: true,
      trigger: 'chore_completed',
      action: 'log_maintenance_entry',
      actionTargetLabel: 'Home Maintenance Log',
      runtimeScope: 'in_app',
    },
  },
  {
    id: 'tpl_sunday_review',
    title: 'Sunday Evening (19:00) → Create Weekly Review Note',
    summary: 'Every Sunday at 7:00 PM, create a Weekly Review note and open a reminder.',
    payload: {
      enabled: true,
      trigger: 'scheduled_time',
      conditions: [
        { field: 'weekday', operator: 'eq', value: 0 },
        { field: 'timeHHMM', operator: 'eq', value: '19:00' },
      ],
      action: 'create_review_note',
      actionTargetLabel: 'Weekly Review',
      runtimeScope: 'background_capable',
    },
  },
  {
    id: 'tpl_receipt_recipes',
    title: 'Receipt Imported → Refresh Pantry Recipe Availability',
    summary: 'After importing a grocery receipt, recalculate which saved recipes you can cook right now.',
    payload: {
      enabled: true,
      trigger: 'receipt_imported',
      action: 'refresh_recipe_availability',
      runtimeScope: 'in_app',
    },
  },
];

const MAX_LOOP_DEPTH = 3;

function interpolateTemplate(template: string, subject: string, todayIso: string): string {
  return template
    .replace(/\{\{subject\}\}/gi, subject || 'Item')
    .replace(/\{\{date\}\}/gi, todayIso);
}

function evaluateSingleCondition(cond: AutomationCondition, context: AutomationTriggerContext): boolean {
  const rawSubject = context.subjectName || context.itemName || '';
  let actual: string | number | undefined;
  switch (cond.field) {
    case 'numericValue':
      actual = context.numericValue;
      break;
    case 'subjectName':
      actual = rawSubject;
      break;
    case 'category':
      actual = context.category || '';
      break;
    case 'tag':
      actual = (context.tags ?? []).join(' ');
      break;
    case 'entityId':
      actual = context.entityId || '';
      break;
    case 'state':
      actual = context.state || '';
      break;
    case 'weekday':
      actual = context.weekday;
      break;
    case 'timeHHMM':
      actual = context.timeHHMM || '';
      break;
  }

  if (cond.operator === 'lte' || cond.operator === 'lt' || cond.operator === 'gte' || cond.operator === 'gt') {
    const aNum = typeof actual === 'number' ? actual : Number(actual);
    const bNum = typeof cond.value === 'number' ? cond.value : Number(cond.value);
    if (!Number.isFinite(aNum) || !Number.isFinite(bNum)) return false;
    if (cond.operator === 'lte') return aNum <= bNum;
    if (cond.operator === 'lt') return aNum < bNum;
    if (cond.operator === 'gte') return aNum >= bNum;
    return aNum > bNum;
  }
  const aStr = String(actual ?? '').toLowerCase();
  const bStr = String(cond.value ?? '').toLowerCase();
  if (cond.operator === 'eq') return aStr === bStr;
  if (cond.operator === 'neq') return aStr !== bStr;
  if (cond.operator === 'contains') return aStr.includes(bStr);
  return false;
}

function evaluateRuleConditions(rule: AutomationRulePayload, trigger: AutomationTrigger, context: AutomationTriggerContext): { ok: boolean; reason?: string } {
  // Legacy numeric threshold check (ONLY enforce on numeric triggers or when numericValue is supplied!)
  if (
    rule.conditionThreshold !== undefined &&
    (NUMERIC_TRIGGERS.has(trigger) || context.numericValue !== undefined)
  ) {
    if (context.numericValue === undefined || !Number.isFinite(context.numericValue) || context.numericValue > rule.conditionThreshold) {
      return { ok: false, reason: `Value ${context.numericValue} above threshold ${rule.conditionThreshold}` };
    }
  }

  const list = rule.conditions ?? [];
  if (list.length === 0) return { ok: true };

  const logic = rule.conditionLogic === 'any' ? 'any' : 'all';
  if (logic === 'any') {
    const anyHit = list.some((c) => evaluateSingleCondition(c, context));
    return anyHit ? { ok: true } : { ok: false, reason: 'None of the OR conditions matched' };
  }
  for (const c of list) {
    if (!evaluateSingleCondition(c, context)) {
      return { ok: false, reason: `Condition failed: ${c.field} ${c.operator} ${c.value}` };
    }
  }
  return { ok: true };
}

function canRunRule(rule: LifeRecord, settings: AppSettings, context: AutomationTriggerContext) {
  const profile = context.profileId ?? settings.activeProfileId;
  return !rule.deletedAt && rule.status === 'active' && rule.workspaceId === settings.activeWorkspaceId &&
    (!context.workspaceId || rule.workspaceId === context.workspaceId) &&
    (!rule.ownerProfileId || rule.ownerProfileId === profile) &&
    (!rule.ownerUserId || rule.ownerUserId === (settings.signedInUserId ?? 'usr_owner')) &&
    rule.sharePermission !== 'read' && rule.sharePermission !== 'edit';
}

async function claimSynchronizedRun(rule: LifeRecord, eventKey: string, settings: AppSettings,
  profileId: string | null): Promise<'claimed' | 'already-claimed' | 'unavailable'> {
  if (settings.operatingMode !== 'docker-sync') return 'claimed';
  if (!settings.syncServerUrl && !settings.signedInServerId && !settings.lastSyncServerId) return 'claimed';
  const base = settings.syncServerUrl.replace(/\/+$/, '');
  try {
    if (settings.signedInServerId) {
      const probe = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2500) });
      if (!probe.ok || (await probe.json()).serverId !== settings.signedInServerId || !settings.syncAuthToken) {
        return 'unavailable';
      }
    }
    const response = await fetch(`${base}/api/automations/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        ...(settings.syncAuthToken ? { Authorization: `Bearer ${settings.syncAuthToken}` } : {}) },
      body: JSON.stringify({ ruleId: rule.id, workspaceId: rule.workspaceId, eventKey, profileId }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return 'unavailable';
    return (await response.json()).claimed === true ? 'claimed' : 'already-claimed';
  } catch {
    return 'unavailable';
  }
}

async function executeActionStep(
  step: AutomationActionStep,
  rule: LifeRecord<AutomationRulePayload>,
  context: AutomationTriggerContext,
  todayIso: string
): Promise<{ summary: string; navigateView?: NavView; error?: string }> {
  const subject = context.subjectName || context.itemName || step.targetLabel || rule.payload.actionTargetLabel || 'Item';
  const dryRun = Boolean(context.dryRun);
  const scope = { workspaceId: rule.workspaceId, ownerProfileId: rule.ownerProfileId ?? null };
  const writeOptions = context.operationId ? { operationId: context.operationId } : {};
  const recordsForRule = (type: RecordType) => db.records.where('[workspaceId+type]').equals([scope.workspaceId, type])
    .filter(record => !record.deletedAt && !isRecordReadOnly(record) &&
      (!record.ownerProfileId || record.ownerProfileId === scope.ownerProfileId)).toArray();

  switch (step.action) {
    case 'open_morning_kickoff': {
      if (!dryRun) runtimeCallbacks.navigate?.('rituals');
      return { summary: 'Opens guided Morning Kickoff ritual', navigateView: 'rituals' };
    }
    case 'open_view': {
      const target = step.targetView || 'today';
      if (!dryRun) runtimeCallbacks.navigate?.(target);
      return { summary: `Opens ${target} module`, navigateView: target };
    }
    case 'add_to_grocery_list': {
      const itemName = subject || 'Pantry Staple';
      const canon = canonicalizeIngredientName(itemName);
      if (!dryRun) {
        const existing = (await recordsForRule('grocery_item')).find(
          (r) => !r.deletedAt && !(r.payload as GroceryItemPayload).checked && (r.payload as GroceryItemPayload).canonicalName === canon
        );
        if (!existing) {
          await createRecord<GroceryItemPayload>('grocery_item', itemName, {
            canonicalName: canon,
            quantity: 1,
            unit: 'item',
            aisle: inferAisle(itemName),
            store: 'Local Market',
            checked: false,
            sourceLabel: `Automation: ${rule.title}`,
          }, scope, writeOptions);
        }
      }
      return { summary: `Adds "${itemName}" to Smart Grocery List`, navigateView: 'shopping' };
    }
    case 'create_task': {
      const title = interpolateTemplate(step.targetLabel || rule.payload.actionTargetLabel || 'Follow up on {{subject}}', subject, todayIso);
      if (!dryRun) {
        await createRecord<TaskPayload>(
          'task',
          title,
          { subtasks: [], boardColumn: 'next', sourceProvenance: `automation:${rule.id}` },
          { ...scope, doDate: todayIso, category: step.category || 'Automation', tags: ['automation'] },
          writeOptions
        );
      }
      return { summary: `Creates task "${title}" for ${todayIso}`, navigateView: 'tasks' };
    }
    case 'create_refill_task': {
      const medName = subject || 'Medication';
      if (!dryRun) {
        const existing = (await recordsForRule('task')).find(
          (r) => !r.deletedAt && r.status === 'active' && r.title.toLowerCase().includes(`refill ${medName.toLowerCase()}`)
        );
        if (!existing) {
          await createRecord<TaskPayload>(
            'task',
            `Refill ${medName}`,
            { subtasks: [], boardColumn: 'next', sourceProvenance: `automation:${rule.id}` },
            { ...scope, doDate: todayIso, dueDate: todayIso, priority: 'high', category: 'Health', tags: ['refill'] },
            writeOptions
          );
        }
      }
      return { summary: `Creates Refill Task for "${medName}" due today`, navigateView: 'tasks' };
    }
    case 'start_timer': {
      const secs = Math.max(10, step.durationSec ?? 300);
      const lbl = interpolateTemplate(step.targetLabel || rule.payload.actionTargetLabel || 'Automation Timer', subject, todayIso);
      if (!dryRun) {
        await runtimeCallbacks.startTimer?.(lbl, secs, 'countdown');
      }
      return { summary: `Starts ${Math.round(secs / 60)}m timer "${lbl}"`, navigateView: 'timers' };
    }
    case 'prompt_break_timer': {
      const secs = Math.max(30, step.durationSec ?? 300);
      const lbl = step.targetLabel || 'Stretch Break';
      if (!dryRun) {
        await runtimeCallbacks.startTimer?.(lbl, secs, 'countdown');
        runtimeCallbacks.notify?.('Focus Session Complete', `Started ${Math.round(secs / 60)}m break timer.`);
      }
      return { summary: `Logs focus session and starts ${Math.round(secs / 60)}m break timer`, navigateView: 'timers' };
    }
    case 'send_notification': {
      const msg = interpolateTemplate(step.targetLabel || rule.payload.actionTargetLabel || `${rule.title}: {{subject}}`, subject, todayIso);
      if (!dryRun) {
        runtimeCallbacks.notify?.(rule.title, msg);
      }
      return { summary: `Sends alert: "${msg}"` };
    }
    case 'create_review_note': {
      const noteTitle = interpolateTemplate(step.targetLabel || rule.payload.actionTargetLabel || `Weekly Review — {{date}}`, subject, todayIso);
      if (!dryRun) {
        await createRecord<NotePayload>('note', noteTitle, {
          notebookId: 'nb_personal',
          writtenForDate: todayIso,
          content: `# ${noteTitle}\n\n## Wins This Week\n- \n\n## Open Tasks & Next Priorities\n- \n\n## Adjustments for Next Week\n- \n`,
          citations: [],
          attachmentBlobIds: [],
          voiceMemoBlobIds: [],
          touchedDates: [todayIso],
        }, scope, writeOptions);
      }
      return { summary: `Creates review note "${noteTitle}"`, navigateView: 'notes' };
    }
    case 'log_maintenance_entry': {
      const logTitle = step.targetLabel || rule.payload.actionTargetLabel || 'Home Maintenance Log';
      const entryLine = `- ${todayIso}: Completed **${subject}**`;
      if (!dryRun) {
        const existing = (await recordsForRule('note')).find(
          (r) => !r.deletedAt && r.title.toLowerCase() === logTitle.toLowerCase()
        ) as LifeRecord<NotePayload> | undefined;
        if (existing) {
          await updateRecord<NotePayload>(existing.id, (c) => ({
            ...c,
            payload: { ...c.payload, content: `${c.payload.content || ''}\n${entryLine}`.trim() },
          }), writeOptions);
        } else {
          await createRecord<NotePayload>('note', logTitle, {
            notebookId: 'nb_personal',
            writtenForDate: todayIso,
            content: `# ${logTitle}\n\n${entryLine}`,
            citations: [],
            attachmentBlobIds: [],
            voiceMemoBlobIds: [],
            touchedDates: [todayIso],
          }, scope, writeOptions);
        }
      }
      return { summary: `Logged "${subject}" in "${logTitle}"`, navigateView: 'notes' };
    }
    case 'refresh_recipe_availability': {
      const lots = (await recordsForRule('pantry_lot')).filter(
        (r) => !r.deletedAt && Number((r.payload as { quantity?: number }).quantity ?? 0) > 0
      );
      const recipes = await recordsForRule('recipe');
      const lotNames = new Set(lots.map((l) => canonicalizeIngredientName(String((l.payload as { ingredientName?: string }).ingredientName || l.title))));
      let cookable = 0;
      for (const rec of recipes) {
        const ings = ((rec.payload as { ingredients?: Array<{ name?: string }> }).ingredients ?? []);
        if (ings.length > 0 && ings.every((ing) => lotNames.has(canonicalizeIngredientName(ing.name || '')))) {
          cookable++;
        }
      }
      const msg = `Pantry refreshed: ${cookable}/${recipes.length} saved recipe(s) ready to cook with current stock.`;
      if (!dryRun) {
        runtimeCallbacks.notify?.('Recipes Updated', msg);
      }
      return { summary: msg, navigateView: 'recipes' };
    }
    case 'ha_call_service': {
      const domain = step.haDomain || 'scene';
      const service = step.haService || 'turn_on';
      const entityId = step.haEntityId || step.targetLabel || '';
      if (isSensitiveHomeAssistantAction(domain, service, entityId ? { entity_id: entityId, attributes: {} } : null)) {
        return {
          summary: `Blocked sensitive security action ${domain}.${service} in unattended automation`,
          error: 'Sensitive security devices (locks, garage doors, alarm panels) cannot be operated unattended by automations.',
        };
      }
      if (!dryRun) {
        const settings = await getOrInitSettings();
        if (!settings.homeAssistantConfig?.enabled) {
          return { summary: `Home Assistant disabled — skipped ${domain}.${service}`, error: 'Home Assistant is not connected.' };
        }
        const res = await callHomeAssistantService(
          settings.homeAssistantConfig,
          settings,
          domain,
          service,
          entityId ? { entity_id: entityId } : {}
        );
        if (!res.ok) {
          return { summary: `Failed ${domain}.${service}`, error: res.error || 'HA service call failed' };
        }
      }
      return { summary: `Calls Home Assistant ${domain}.${service}${entityId ? ` (${entityId})` : ''}`, navigateView: 'smart_home' };
    }
    case 'music_play_playlist': {
      const targetPl = (step.targetLabel || rule.payload.actionTargetLabel || '').trim();
      if (!targetPl) {
        return { summary: 'No Navidrome playlist ID specified', error: 'Configure a Navidrome playlist ID in this rule first.' };
      }
      if (!dryRun) {
        const settings = await getOrInitSettings();
        const servers = getServersForActiveProfile(settings.musicConfig?.servers ?? [], settings.activeProfileId);
        const srv = servers.find((s) => s.id === settings.musicConfig?.activeServerId) ?? servers[0];
        if (!srv) {
          return { summary: 'No Navidrome server configured', error: 'Connect a Navidrome server in Music first.' };
        }
        const detail = await fetchPlaylistDetail(srv, targetPl, { settings }).catch(() => null);
        if (!detail?.entries?.length) {
          return { summary: `Playlist "${targetPl}" had no playable tracks`, error: 'Playlist not found or empty.' };
        }
        musicPlayer.setContext(srv, settings, getOfflineProfileScope(settings));
        await musicPlayer.playQueue(detail.entries, 0, true);
      }
      return { summary: `Starts Navidrome playlist "${targetPl}"`, navigateView: 'music' };
    }
    case 'music_pause': {
      if (!dryRun) {
        await musicPlayer.pause();
      }
      return { summary: 'Pauses active music playback' };
    }
    case 'music_set_volume': {
      const pct = Math.max(5, Math.min(100, Number(step.durationSec ?? step.targetLabel ?? 60) || 60));
      if (!dryRun) {
        musicPlayer.setVolume(pct / 100);
      }
      return { summary: `Sets Planaday music volume to ${pct}%` };
    }
  }
}

async function evaluateAutomationsInternal(
  trigger: AutomationTrigger,
  context: AutomationTriggerContext
): Promise<AutomationExecutionResult[]> {
  const depth = context._depth ?? 0;
  if (depth >= MAX_LOOP_DEPTH) return [];
  const visited = new Set(context._visitedRuleIds ?? []);
  const todayIso = context.todayIso || new Date().toISOString().slice(0, 10);

  const settings = await getOrInitSettings();
  if (getBuildDistributionChannel() === 'play_store' && !isFeatureEntitled(settings, 'automations')) return [];
  const activeWs = context.workspaceId || settings.activeWorkspaceId;

  const rules = await db.records.where('[workspaceId+type]').equals([activeWs, 'automation_rule'])
    .filter(r => canRunRule(r, settings, context) && Boolean(r.payload.enabled)).toArray() as Array<LifeRecord<AutomationRulePayload>>;

  const results: AutomationExecutionResult[] = [];

  for (const rule of rules) {
    if (rule.payload.trigger !== trigger) continue;
    if (visited.has(rule.id)) {
      results.push({
        ruleId: rule.id,
        ruleTitle: rule.title,
        matched: false,
        dryRun: Boolean(context.dryRun),
        skippedReason: 'Loop guard prevented recursive execution',
        effectSummary: 'Skipped (loop guard)',
      });
      continue;
    }

    const condCheck = evaluateRuleConditions(rule.payload, trigger, context);
    if (!condCheck.ok) {
      results.push({
        ruleId: rule.id,
        ruleTitle: rule.title,
        matched: false,
        dryRun: Boolean(context.dryRun),
        skippedReason: condCheck.reason,
        effectSummary: 'Condition not met',
      });
      continue;
    }

    const subj = context.subjectName || context.itemName || context.entityId || '';
    const idemKey = context.idempotencyKey || `${trigger}:${subj}:${context.timeHHMM || ''}:${todayIso}`;
    if (!context.dryRun && rule.payload.lastFiredKey === idemKey) {
      results.push({
        ruleId: rule.id,
        ruleTitle: rule.title,
        matched: false,
        dryRun: false,
        skippedReason: 'Idempotency guard: already executed for this event',
        effectSummary: 'Skipped (already applied)',
      });
      continue;
    }
    if (!context.dryRun) {
      const claim = await claimSynchronizedRun(rule, idemKey, settings, context.profileId ?? settings.activeProfileId);
      if (claim !== 'claimed') {
        results.push({ ruleId: rule.id, ruleTitle: rule.title, matched: false, dryRun: false,
          skippedReason: claim === 'unavailable' ? 'The sync server could not confirm this automation.' : 'Already handled by another device.',
          effectSummary: 'Skipped',
        });
        continue;
      }
    }

    visited.add(rule.id);

    const steps: AutomationActionStep[] =
      Array.isArray(rule.payload.actions) && rule.payload.actions.length > 0
        ? rule.payload.actions
        : [{ action: rule.payload.action, targetLabel: rule.payload.actionTargetLabel, delaySec: rule.payload.delaySec }];

    const summaries: string[] = [];
    let navigateView: NavView | undefined;
    let firstError: string | undefined;

    for (const step of steps) {
      const delayMs = !context.dryRun && step.delaySec && step.delaySec > 0 ? Math.min(300_000, step.delaySec * 1000) : 0;
      if (delayMs > 0) {
        summaries.push(`Scheduled ${step.action} after ${step.delaySec}s delay`);
        setTimeout(() => {
          void Promise.all([getOrInitSettings(), db.records.get(rule.id)]).then(([current, currentRule]) => {
            if (currentRule && current.signedInUserId === settings.signedInUserId && currentRule.rev === rule.rev + 1 &&
              canRunRule(currentRule, current, context) && currentRule.payload.enabled) {
              return executeActionStep(step, rule, context, todayIso);
            }
          }).catch(() => undefined);
        }, delayMs);
        continue;
      }
      try {
        const res = await executeActionStep(step, rule, context, todayIso);
        summaries.push(res.summary);
        if (res.navigateView && !navigateView) navigateView = res.navigateView;
        if (res.error && !firstError) firstError = res.error;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Action execution failed';
        firstError = firstError ?? msg;
        summaries.push(`Error: ${msg}`);
      }
    }

    const effectSummary = summaries.join(' · ');

    if (!context.dryRun) {
      const logEntry: AutomationRunLogEntry = {
        at: new Date().toISOString(),
        status: firstError ? 'error' : 'success',
        summary: effectSummary,
        error: firstError,
      };
      await updateRecord<AutomationRulePayload>(
        rule.id,
        (current) => ({
          ...current,
          payload: {
            ...current.payload,
            lastFiredKey: idemKey,
            lastError: firstError ?? null,
            fireCount: (current.payload.fireCount ?? 0) + 1,
            executionHistory: [logEntry, ...(current.payload.executionHistory ?? [])].slice(0, 20),
          },
        }),
        { skipUndo: true }
      );
    }

    results.push({
      ruleId: rule.id,
      ruleTitle: rule.title,
      matched: true,
      dryRun: Boolean(context.dryRun),
      error: firstError,
      effectSummary,
      navigateView,
    });
  }

  return results;
}

let automationQueue: Promise<unknown> = Promise.resolve();
export function evaluateAutomations(
  trigger: AutomationTrigger,
  context: AutomationTriggerContext
): Promise<AutomationExecutionResult[]> {
  if (context.dryRun) return evaluateAutomationsInternal(trigger, context);
  const run = automationQueue.then(() => evaluateAutomationsInternal(trigger, context));
  automationQueue = run.catch(() => undefined);
  return run;
}
