// Structured AI Action Proposal Parser & Safe Confirmation-Gated Executor
// - Uses ONLY Planaday's allowlisted repository services (zero raw DB, shell, delete, or sensitive HA control!)
// - Every proposed modification is surfaced to the user in a Preview & Confirm checklist before applying.

import { createRecord } from './repository';
import { getOrInitSettings } from './db';
import { canonicalizeIngredientName, inferAisle } from './kitchenActions';
import { isSensitiveHomeAssistantAction } from './homeAssistant';
import { createNavidromePlaylist, getServersForActiveProfile, searchNavidromeLibrary } from './navidrome';
import type { AutomationRulePayload } from './automations';
import type { CalendarEventPayload, ChorePayload, GroceryItemPayload, NotePayload, TaskPayload } from './types';

export type AllowedAiActionKind =
  | 'create_task'
  | 'create_event'
  | 'create_chore'
  | 'create_note'
  | 'create_grocery_item'
  | 'create_automation_rule'
  | 'create_music_playlist';

export interface ProposedAiAction {
  id: string;
  kind: AllowedAiActionKind;
  summary: string;
  data: Record<string, unknown>;
  selected: boolean;
}

const ALLOWED_KINDS = new Set<string>([
  'create_task',
  'create_event',
  'create_chore',
  'create_note',
  'create_grocery_item',
  'create_automation_rule',
  'create_music_playlist',
]);

export const AI_STRUCTURED_SYSTEM_PROMPT = `You are Planaday's helpful planning assistant.
When proposing changes to the user's planner, ALWAYS reply with:
1. A brief, helpful plain-language summary.
2. An optional fenced \`\`\`json block containing an array under "actions" using ONLY these safe action kinds:
   - {"kind":"create_task","title":"...","doDate":"YYYY-MM-DD","estimateMin":30,"priority":"medium"}
   - {"kind":"create_event","title":"...","startDate":"YYYY-MM-DD","startTime":"09:00","endTime":"10:00","category":"Personal"}
   - {"kind":"create_chore","title":"...","room":"Kitchen","intervalDays":7}
   - {"kind":"create_note","title":"...","content":"..."}
   - {"kind":"create_grocery_item","title":"...","quantity":1,"unit":"item"}
   - {"kind":"create_automation_rule","title":"...","trigger":"pantry_staple_zero","action":"add_to_grocery_list"}
   - {"kind":"create_music_playlist","title":"Focus Instrumental Mix","queries":["ambient","piano","instrumental"]}
NEVER propose deleting data, running shell commands, accessing raw databases, or unlocking security devices.`;

/**
 * Extracts and validates structured action proposals from an LLM response.
 * Any disallowed action (deletes, shell execution, sensitive HA locks/alarms) is silently rejected!
 */
export function parseProposedAiActions(responseText: string): ProposedAiAction[] {
  const candidates: unknown[] = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = fenceRegex.exec(responseText)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim());
      if (Array.isArray(parsed)) candidates.push(...parsed);
      else if (parsed && Array.isArray((parsed as { actions?: unknown[] }).actions)) {
        candidates.push(...(parsed as { actions: unknown[] }).actions);
      }
    } catch {
      // ignore non-JSON fences
    }
  }

  // Fallback if entire reply is raw JSON
  if (candidates.length === 0 && responseText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(responseText.trim()) as { actions?: unknown[] };
      if (Array.isArray(parsed.actions)) candidates.push(...parsed.actions);
    } catch {
      // ignore
    }
  }

  const out: ProposedAiAction[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const raw = candidates[i] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') continue;
    const kind = String(raw.kind || '').trim();
    if (!ALLOWED_KINDS.has(kind)) continue;
    const title = String(raw.title || '').trim();
    if (!title) continue;

    // Extra security check: reject any automation rule targeting sensitive HA security devices
    if (kind === 'create_automation_rule') {
      const haDom = String(raw.haDomain || '');
      const haSvc = String(raw.haService || '');
      if (haDom && isSensitiveHomeAssistantAction(haDom, haSvc)) continue;
    }

    let summary = `${kind.replace('create_', 'Create ').replace(/_/g, ' ')}: "${title}"`;
    if (kind === 'create_event' && raw.startDate) {
      summary += ` (${String(raw.startDate)} ${String(raw.startTime || '')})`;
    } else if (kind === 'create_task' && raw.doDate) {
      summary += ` (for ${String(raw.doDate)})`;
    }

    out.push({
      id: `aiact_${i}_${title.slice(0, 12)}`,
      kind: kind as AllowedAiActionKind,
      summary,
      data: raw,
      selected: true,
    });
  }

  return out;
}

/**
 * Executes ONLY user-confirmed proposed actions via Planaday's standard repository services (full Undo support!).
 */
export async function applyConfirmedAiActions(
  actions: ProposedAiAction[],
  opts: { todayIso: string; timeZone: string }
): Promise<{ appliedCount: number; summaries: string[] }> {
  const summaries: string[] = [];
  for (const act of actions) {
    if (!act.selected) continue;
    const title = String(act.data.title || '').trim();
    if (!title) continue;

    if (act.kind === 'create_task') {
      await createRecord<TaskPayload>(
        'task',
        title,
        { subtasks: [], boardColumn: 'next', notes: String(act.data.notes || '') || undefined },
        {
          doDate: typeof act.data.doDate === 'string' && act.data.doDate ? act.data.doDate : opts.todayIso,
          estimateMin: Number(act.data.estimateMin) || 30,
          priority: (['none', 'low', 'medium', 'high', 'urgent'].includes(String(act.data.priority))
            ? String(act.data.priority)
            : 'medium') as 'none' | 'low' | 'medium' | 'high' | 'urgent',
        }
      );
      summaries.push(`Created task "${title}"`);
    } else if (act.kind === 'create_event') {
      const startDate = typeof act.data.startDate === 'string' && act.data.startDate ? act.data.startDate : opts.todayIso;
      await createRecord<CalendarEventPayload>(
        'event',
        title,
        {
          startDate,
          endDate: typeof act.data.endDate === 'string' && act.data.endDate ? act.data.endDate : startDate,
          startTime: typeof act.data.startTime === 'string' ? act.data.startTime : '10:00',
          endTime: typeof act.data.endTime === 'string' ? act.data.endTime : '11:00',
          allDay: Boolean(act.data.allDay),
          floating: false,
          timeZone: opts.timeZone,
          style: 'soft',
          eventStatus: 'confirmed',
          remindersMin: [15],
        },
        { category: typeof act.data.category === 'string' ? act.data.category : 'Personal' }
      );
      summaries.push(`Scheduled event "${title}" on ${startDate}`);
    } else if (act.kind === 'create_chore') {
      const room = typeof act.data.room === 'string' && act.data.room ? act.data.room : 'Home';
      await createRecord<ChorePayload>(
        'chore',
        title,
        {
          room,
          choreMode: 'after_completion',
          intervalDays: Math.max(1, Number(act.data.intervalDays) || 7),
          difficulty: 2,
          checklist: [],
          linkedSupplies: [],
          nextDueDate: opts.todayIso,
          completions: [],
        },
        { category: room, estimateMin: 15 }
      );
      summaries.push(`Created chore "${title}"`);
    } else if (act.kind === 'create_note') {
      await createRecord<NotePayload>('note', title, {
        notebookId: 'nb_personal',
        writtenForDate: opts.todayIso,
        content: String(act.data.content || ''),
        citations: [],
        attachmentBlobIds: [],
        voiceMemoBlobIds: [],
        touchedDates: [opts.todayIso],
      });
      summaries.push(`Created note "${title}"`);
    } else if (act.kind === 'create_grocery_item') {
      await createRecord<GroceryItemPayload>('grocery_item', title, {
        canonicalName: canonicalizeIngredientName(title),
        quantity: Math.max(1, Number(act.data.quantity) || 1),
        unit: typeof act.data.unit === 'string' && act.data.unit ? act.data.unit : 'item',
        aisle: inferAisle(title),
        store: 'Local Market',
        checked: false,
        sourceLabel: 'AI Assistant',
      });
      summaries.push(`Added "${title}" to Groceries`);
    } else if (act.kind === 'create_music_playlist') {
      const settings = await getOrInitSettings();
      const servers = getServersForActiveProfile(settings.musicConfig?.servers ?? [], settings.activeProfileId);
      const srv = servers.find((s) => s.id === settings.musicConfig?.activeServerId) ?? servers[0];
      if (!srv) {
        summaries.push(`Skipped playlist "${title}" (connect Navidrome in Music first)`);
      } else {
        const queries = Array.isArray(act.data.queries)
          ? (act.data.queries as unknown[]).map((q) => String(q)).filter(Boolean).slice(0, 5)
          : [title];
        const songIds: string[] = [];
        for (const q of queries) {
          const found = await searchNavidromeLibrary(srv, q, { songCount: 8, albumCount: 0, artistCount: 0, settings }).catch(() => ({
            songs: [],
            albums: [],
            artists: [],
          }));
          for (const s of found.songs) {
            if (!songIds.includes(s.id) && songIds.length < 25) songIds.push(s.id);
          }
        }
        const res = await createNavidromePlaylist(srv, title, songIds, { settings });
        summaries.push(res.ok ? `Created Navidrome playlist "${title}" (${songIds.length} tracks)` : `Could not create playlist "${title}": ${res.error}`);
      }
    } else if (act.kind === 'create_automation_rule') {
      await createRecord<AutomationRulePayload>('automation_rule', title, {
        enabled: true,
        trigger: (typeof act.data.trigger === 'string' ? act.data.trigger : 'pantry_staple_zero') as AutomationRulePayload['trigger'],
        action: (typeof act.data.action === 'string' ? act.data.action : 'add_to_grocery_list') as AutomationRulePayload['action'],
        actionTargetLabel: typeof act.data.targetLabel === 'string' ? act.data.targetLabel : undefined,
        runtimeScope: 'in_app',
        fireCount: 0,
        executionHistory: [],
      });
      summaries.push(`Created automation "${title}"`);
    }
  }
  return { appliedCount: summaries.length, summaries };
}
