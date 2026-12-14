import React, { useEffect, useMemo, useState } from 'react';
import { Check, Lock, Play, Send, Settings2, ShieldCheck, Sparkles, Utensils } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { DEFAULT_AI_CONFIG } from '../../core/db';
import {
  AI_API_KEY_VAULT_KEY,
  getDefaultEndpointForProvider,
  isLocalAiEndpoint,
  runAiCompletion,
  saveAiApiKey,
  testAiConnection,
  type AiWorkload,
} from '../../core/aiClient';
import {
  AI_STRUCTURED_SYSTEM_PROMPT,
  applyConfirmedAiActions,
  parseProposedAiActions,
  type ProposedAiAction,
} from '../../core/aiActions';
import { hasVaultSecret } from '../../core/secureVault';
import type { AiConfig, CalendarEventPayload, PantryLotPayload, TaskPayload } from '../../core/types';
import { SafeInput } from '../../components/Common/SafeTextEditor';

const QUICK_WORKFLOWS: Array<{ id: string; label: string; workload: AiWorkload; prompt: string; needsContext: boolean }> = [
  {
    id: 'nl_capture',
    label: 'Natural-Language Capture',
    workload: 'fast',
    prompt: 'Turn this into structured tasks, events, or notes:\n',
    needsContext: false,
  },
  {
    id: 'weekly_review',
    label: 'Generate Weekly Review',
    workload: 'planning',
    prompt: 'Summarize my recent tasks, upcoming schedule, and key notes into a concise Weekly Review note with 3 clear priorities for next week.',
    needsContext: true,
  },
  {
    id: 'schedule_opt',
    label: 'Optimize Schedule & Priorities',
    workload: 'planning',
    prompt: 'Review my open tasks and upcoming events. Propose a realistic prioritized schedule for today with time blocks.',
    needsContext: true,
  },
  {
    id: 'meal_plan',
    label: 'Meal Plan from Pantry',
    workload: 'planning',
    prompt: 'Using my current pantry ingredients below, suggest 3 simple dinners and list any missing groceries as create_grocery_item actions.',
    needsContext: true,
  },
  {
    id: 'project_plan',
    label: 'Break Down Project Plan',
    workload: 'planning',
    prompt: 'Break down the following goal into 5 concrete actionable tasks with time estimates:\n',
    needsContext: false,
  },
  {
    id: 'auto_rule',
    label: 'Draft Automation Rule',
    workload: 'fast',
    prompt: 'Draft a Planaday automation rule (create_automation_rule action) for the following workflow:\n',
    needsContext: false,
  },
];

export const AiAssistantView: React.FC = () => {
  const { settings, patchSettings, records, logicalToday, pushToast } = useApp();
  const cfg: AiConfig = useMemo(
    () => ({ ...DEFAULT_AI_CONFIG, ...(settings.aiConfig ?? {}) }),
    [settings.aiConfig]
  );

  const [tab, setTab] = useState<'assistant' | 'setup'>(() => (cfg.enabled ? 'assistant' : 'setup'));
  const [prompt, setPrompt] = useState('');
  const [workload, setWorkload] = useState<AiWorkload>('planning');
  const [includePlannerContext, setIncludePlannerContext] = useState(true);
  const [busy, setBusy] = useState(false);
  const [responseText, setResponseText] = useState('');
  const [proposedActions, setProposedActions] = useState<ProposedAiAction[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  // Setup state
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [testStatus, setTestStatus] = useState('');
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);

  useEffect(() => {
    void hasVaultSecret(AI_API_KEY_VAULT_KEY).then(setHasSavedKey);
  }, []);

  const patchAi = (patch: Partial<AiConfig>) => {
    const next = { ...cfg, ...patch };
    // 2.4.1A11: only the assistant's own switch turns the shared AI flag on or off, so turning on the opt-in (where a
    // refused All-in-One suggestion points) leaves the All-in-One helpers on.
    void patchSettings(patch.enabled === undefined ? { aiConfig: next } : { aiConfig: next, aiEnabled: next.enabled });
  };

  const isLocal = isLocalAiEndpoint(cfg.endpoint || getDefaultEndpointForProvider(cfg.provider), cfg.provider);

  const buildScopedContextSummary = () => {
    const tasks = records
      .filter((r) => r.type === 'task' && r.status === 'active')
      .slice(0, 15)
      .map((t) => `- Task: ${t.title} (do: ${t.doDate || 'unscheduled'}, est: ${t.estimateMin ?? 30}m, pri: ${t.priority || 'none'})`);
    const events = records
      .filter((r) => r.type === 'event' && r.status === 'active')
      .slice(0, 10)
      .map((e) => {
        const p = e.payload as CalendarEventPayload;
        return `- Event: ${e.title} (${p.startDate} ${p.startTime || 'all day'})`;
      });
    const pantry = records
      .filter((r) => r.type === 'pantry_lot')
      .slice(0, 15)
      .map((l) => {
        const p = l.payload as PantryLotPayload;
        return `- Pantry: ${p.ingredientName || l.title} (${p.quantity} ${p.unit})`;
      });
    return [
      `Today: ${logicalToday}`,
      tasks.length ? `Open Tasks:\n${tasks.join('\n')}` : '',
      events.length ? `Upcoming Events:\n${events.join('\n')}` : '',
      pantry.length ? `Pantry Stock:\n${pantry.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const handleRunPrompt = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setErrorMsg('');
    setResponseText('');
    setProposedActions([]);
    try {
      const userContent = includePlannerContext
        ? `${trimmed}\n\n--- Selected Planner Context ---\n${buildScopedContextSummary()}`
        : trimmed;
      const res = await runAiCompletion(
        cfg,
        [
          { role: 'system', content: AI_STRUCTURED_SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
        { workload, includesPersonalContext: includePlannerContext }
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'AI request failed.');
      } else {
        setResponseText(res.text);
        setProposedActions(parseProposedAiActions(res.text));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleApplyProposals = async () => {
    const selected = proposedActions.filter((a) => a.selected);
    if (selected.length === 0) return;
    const res = await applyConfirmedAiActions(selected, {
      todayIso: logicalToday,
      timeZone: settings.defaultTimeZone,
    });
    pushToast(`Applied ${res.appliedCount} confirmed AI change(s): ${res.summaries.join('; ')}`, { canUndo: true, tone: 'ok' });
    setProposedActions([]);
  };

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={22} /> Local &amp; BYOK AI Assistant (Optional)
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Use local Ollama models or your own OpenAI-compatible, Anthropic, or Gemini API keys. All proposed planner edits show a preview and require your confirmation.
          </p>
        </div>
        <div className="dp-row" style={{ gap: 6 }}>
          <span className={`dp-pill ${cfg.enabled ? 'highlight' : ''}`}>
            {cfg.enabled ? `${cfg.provider} · ${isLocal ? 'Local Private' : 'External BYOK'}` : 'Disabled (100% Optional)'}
          </span>
          <button type="button" className={`dp-btn dp-btn-sm ${tab === 'assistant' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('assistant')}>
            <Sparkles size={14} /> Workspace
          </button>
          <button type="button" className={`dp-btn dp-btn-sm ${tab === 'setup' ? 'dp-btn-primary' : ''}`} onClick={() => setTab('setup')}>
            <Settings2 size={14} /> Provider &amp; Privacy
          </button>
        </div>
      </div>

      {tab === 'setup' && (
        <div className="dp-card dp-stack" style={{ padding: 16, gap: 12 }}>
          <label className="dp-row" style={{ gap: 8, cursor: 'pointer', fontWeight: 600 }}>
            <input type="checkbox" checked={cfg.enabled} onChange={(e) => patchAi({ enabled: e.target.checked })} />
            <span>Enable Optional AI Assistant</span>
          </label>

          <div className="dp-grid-2" style={{ gap: 10 }}>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">AI Provider</span>
              <select
                aria-label="AI provider"
                className="dp-select"
                value={cfg.provider}
                onChange={(e) => {
                  const nextProv = e.target.value as AiConfig['provider'];
                  patchAi({ provider: nextProv, endpoint: getDefaultEndpointForProvider(nextProv) });
                }}
              >
                <option value="ollama">Local Ollama (Private On-Device / LAN)</option>
                <option value="openai_compatible">OpenAI-Compatible (OpenAI, OpenRouter, LM Studio, vLLM)</option>
                <option value="anthropic">Anthropic Claude (BYOK)</option>
                <option value="gemini">Google Gemini (BYOK)</option>
              </select>
            </label>

            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Base Endpoint URL</span>
              {/* Prompt 2.2: endpoint and model names are saved once when the field is left, never on each keystroke. */}
              <SafeInput
                className="dp-input"
                type="url" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false}
                recordKey="settings:aiConfig.endpoint" externalValue={cfg.endpoint}
                onCommit={async (endpoint) => { patchAi({ endpoint }); }}
                placeholder="http://127.0.0.1:11434"
              />
            </label>
          </div>

          <div className="dp-grid-3" style={{ gap: 10 }}>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Planning &amp; Reviews Model</span>
              <SafeInput className="dp-input" autoComplete="off" autoCapitalize="off" spellCheck={false} recordKey="settings:aiConfig.planningModel" externalValue={cfg.planningModel ?? ''}
                onCommit={async (planningModel) => { patchAi({ planningModel }); }} placeholder="llama3.1:8b / gpt-4o-mini" />
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Fast Capture Model</span>
              <SafeInput className="dp-input" autoComplete="off" autoCapitalize="off" spellCheck={false} recordKey="settings:aiConfig.fastModel" externalValue={cfg.fastModel ?? ''}
                onCommit={async (fastModel) => { patchAi({ fastModel }); }} placeholder="llama3.2:3b / gemini-2.0-flash" />
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Vision / Document Model</span>
              <SafeInput className="dp-input" autoComplete="off" autoCapitalize="off" spellCheck={false} recordKey="settings:aiConfig.visionModel" externalValue={cfg.visionModel ?? ''}
                onCommit={async (visionModel) => { patchAi({ visionModel }); }} placeholder="llava:7b / gpt-4o" />
            </label>
          </div>

          {cfg.provider !== 'ollama' && (
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">
                <Lock size={12} style={{ verticalAlign: '-2px' }} /> API Key {hasSavedKey ? '(Encrypted key saved in local vault ✓)' : '(Encrypted on device)'}
              </span>
              <div className="dp-row" style={{ gap: 6 }}>
                <input
                  type="password"
                  className="dp-input"
                  style={{ flex: 1 }}
                  placeholder={hasSavedKey ? '•••••••••••• (paste new key to replace)' : 'Paste your provider API key…'}
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    try {
                      await saveAiApiKey(apiKeyDraft);
                      setHasSavedKey(Boolean(apiKeyDraft.trim()));
                      setApiKeyDraft('');
                      pushToast('Saved encrypted API key to local device vault.');
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : 'Unable to save API key.', { tone: 'warn' });
                    }
                  }}
                >
                  Save Key
                </button>
              </div>
            </label>
          )}

          {/* Explicit External Data Privacy Opt-In Guard */}
          <div className="dp-card" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
            <label className="dp-row" style={{ gap: 8, cursor: 'pointer', fontSize: '0.84rem' }}>
              <input
                type="checkbox"
                checked={Boolean(cfg.allowExternalData)}
                onChange={(e) => patchAi({ allowExternalData: e.target.checked })}
              />
              <span>
                <ShieldCheck size={14} style={{ verticalAlign: '-2px' }} /> <strong>Explicit Privacy Opt-In:</strong> Allow sending selected tasks, calendar, and pantry context to external (non-local) AI APIs. (Local Ollama works privately without this.)
              </span>
            </label>
          </div>

          <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="dp-btn dp-btn-primary dp-btn-sm"
              onClick={async () => {
                try {
                  if (apiKeyDraft.trim()) {
                    await saveAiApiKey(apiKeyDraft.trim());
                    setHasSavedKey(true);
                    setApiKeyDraft('');
                  }
                  const res = await testAiConnection(cfg);
                  setTestStatus(res.message);
                  setDiscoveredModels(res.models);
                  pushToast(res.message, { tone: res.ok ? 'ok' : 'warn' });
                } catch (err) {
                  const msg = err instanceof Error ? err.message : 'Unable to test AI connection.';
                  setTestStatus(msg);
                  pushToast(msg, { tone: 'warn' });
                }
              }}
            >
              <Play size={13} /> Test Connection
            </button>
            {testStatus && <span className="dp-muted" style={{ fontSize: '0.82rem' }}>{testStatus}</span>}
          </div>

          {discoveredModels.length > 0 && (
            <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap', fontSize: '0.78rem' }}>
              <span className="dp-muted">Detected models (click to use):</span>
              {discoveredModels.slice(0, 12).map((m) => (
                <button key={m} type="button" className="dp-chip" onClick={() => patchAi({ planningModel: m })}>
                  {m}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'assistant' && (
        <div className="dp-stack" style={{ gap: 12 }}>
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {QUICK_WORKFLOWS.map((wf) => (
              <button
                key={wf.id}
                type="button"
                className="dp-chip"
                onClick={() => {
                  setPrompt(wf.prompt);
                  setWorkload(wf.workload);
                  setIncludePlannerContext(wf.needsContext);
                }}
              >
                {wf.id === 'meal_plan' ? <Utensils size={12} /> : <Sparkles size={12} />} {wf.label}
              </button>
            ))}
          </div>

          <form className="dp-card dp-stack" style={{ padding: 14, gap: 10 }} onSubmit={handleRunPrompt}>
            <textarea data-action="ai_assistant.ask"
              className="dp-textarea"
              rows={4}
              aria-label="AI prompt"
              placeholder="Ask Planaday AI to capture tasks/events, optimize your schedule, build a meal plan from your pantry, summarize notes, or draft an automation…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="dp-row" style={{ gap: 10, flexWrap: 'wrap', fontSize: '0.82rem' }}>
                <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
                  <input type="checkbox" checked={includePlannerContext} onChange={(e) => setIncludePlannerContext(e.target.checked)} />
                  <span>Include Today&apos;s Tasks, Calendar &amp; Pantry Context</span>
                </label>
                <select aria-label="AI workload model tier" className="dp-select" style={{ width: 'auto' }} value={workload} onChange={(e) => setWorkload(e.target.value as AiWorkload)}>
                  <option value="planning">Planning Model ({cfg.planningModel})</option>
                  <option value="fast">Fast Model ({cfg.fastModel})</option>
                  <option value="vision">Vision Model ({cfg.visionModel})</option>
                </select>
              </div>
              <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={busy || !prompt.trim()}>
                <Send size={13} /> {busy ? 'Thinking…' : 'Run Assistant'}
              </button>
            </div>
          </form>

          {errorMsg && (
            <div className="dp-card" role="alert" style={{ borderColor: 'var(--dp-danger)', color: 'var(--dp-danger)', fontSize: '0.85rem' }}>
              {errorMsg}
            </div>
          )}

          {responseText && (
            <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
              <strong>Assistant Response</strong>
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '0.88rem', lineHeight: 1.55 }}>
                {responseText}
              </pre>
            </div>
          )}

          {proposedActions.length > 0 && (
            <div className="dp-card dp-stack" style={{ padding: 14, gap: 10, borderColor: 'var(--dp-accent)' }}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <strong>Preview &amp; Confirm Proposed Planner Changes ({proposedActions.filter((a) => a.selected).length}/{proposedActions.length})</strong>
                <div className="dp-row" style={{ gap: 6 }}>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setProposedActions([])}>Discard</button>
                  <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => void handleApplyProposals()}>
                    <Check size={14} /> Confirm &amp; Apply Selected
                  </button>
                </div>
              </div>
              {proposedActions.map((act) => (
                <label key={act.id} className="dp-row" style={{ gap: 8, cursor: 'pointer', fontSize: '0.86rem' }}>
                  <input
                    type="checkbox"
                    checked={act.selected}
                    onChange={(e) =>
                      setProposedActions((prev) =>
                        prev.map((x) => (x.id === act.id ? { ...x, selected: e.target.checked } : x))
                      )
                    }
                  />
                  <span>{act.summary}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
