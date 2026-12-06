import React, { useMemo, useState } from 'react';
import { CheckCircle2, History, Play, Plus, Power, Sparkles, Trash2, Zap } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import {
  ACTION_CATALOG,
  AUTOMATION_TEMPLATES,
  evaluateAutomations,
  NUMERIC_TRIGGERS,
  TRIGGER_CATALOG,
  type AutomationAction,
  type AutomationCondition,
  type AutomationRulePayload,
  type AutomationTrigger,
} from '../../core/automations';
import type { LifeRecord } from '../../core/types';
import { DecimalInput, IntegerInput } from '../../components/Common/Fields';
import { DialogActions, PhoneDisclosure, PhoneFab, PhoneFormSheet, usePhoneMode } from '../../components/Common/PhoneLayout';

export const AutomationsView: React.FC = () => {
  const { settings, records, logicalToday, pushToast } = useApp();

  const rules = useMemo(
    () => records.filter((r) => r.type === 'automation_rule') as Array<LifeRecord<AutomationRulePayload>>,
    [records]
  );

  // Builder state
  const [title, setTitle] = useState('');
  const [trigger, setTrigger] = useState<AutomationTrigger>('pantry_staple_zero');
  // Prompt 2.2: empty means no threshold; an invalid draft holds Save.
  const [threshold, setThreshold] = useState<number | null>(0);
  const [numInvalid, setNumInvalid] = useState<{ threshold?: boolean; delay?: boolean }>({});
  const formInvalid = Boolean(numInvalid.threshold || numInvalid.delay);
  const isPhone = usePhoneMode();
  const [createOpen, setCreateOpen] = useState(false);
  const [conditionLogic, setConditionLogic] = useState<'all' | 'any'>('all');
  const [conditions, setConditions] = useState<AutomationCondition[]>([]);
  const [condField, setCondField] = useState<AutomationCondition['field']>('category');
  const [condOp, setCondOp] = useState<AutomationCondition['operator']>('contains');
  const [condVal, setCondVal] = useState('');

  const [action, setAction] = useState<AutomationAction>('add_to_grocery_list');
  const [targetLabel, setTargetLabel] = useState('');
  const [haDomain, setHaDomain] = useState('scene');
  const [haService, setHaService] = useState('turn_on');
  const [haEntityId, setHaEntityId] = useState('');
  const [delaySec, setDelaySec] = useState(0);

  const [dryRunOutput, setDryRunOutput] = useState<string>('');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const selectedTriggerMeta = TRIGGER_CATALOG.find((t) => t.id === trigger);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formInvalid) return;
    const cleanTitle = title.trim() || `${selectedTriggerMeta?.label || trigger} → ${action}`;
    const isNum = NUMERIC_TRIGGERS.has(trigger);
    const parsedThreshold = isNum && threshold !== null ? threshold : undefined;

    await createRecord<AutomationRulePayload>('automation_rule', cleanTitle, {
      enabled: true,
      trigger,
      conditionThreshold: Number.isFinite(parsedThreshold) ? parsedThreshold : undefined,
      conditionLogic,
      conditions,
      action,
      actionTargetLabel: targetLabel.trim() || undefined,
      actions: [
        {
          action,
          targetLabel: targetLabel.trim() || undefined,
          haDomain: action === 'ha_call_service' ? haDomain : undefined,
          haService: action === 'ha_call_service' ? haService : undefined,
          haEntityId: action === 'ha_call_service' ? haEntityId.trim() || undefined : undefined,
          delaySec: delaySec > 0 ? delaySec : undefined,
        },
      ],
      delaySec: delaySec > 0 ? delaySec : undefined,
      runtimeScope: selectedTriggerMeta?.runtimeScope ?? 'in_app',
      fireCount: 0,
      executionHistory: [],
    });

    setTitle('');
    setTargetLabel('');
    setConditions([]);
    setDelaySec(0);
    setCreateOpen(false);
    pushToast(`Created automation "${cleanTitle}"`, { canUndo: true });
  };

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Zap size={22} /> Local Automation Engine
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Build reliable When → If → Then rules across Calendar, Tasks, Chores, Timers, Pantry, Receipts, and Home Assistant. Loop-guarded, deduplicated, and workspace-isolated.
          </p>
        </div>
        <span className="dp-pill">
          {rules.filter((r) => r.payload.enabled).length} / {rules.length} active
        </span>
      </div>

      {/* Capability Clarity Banner */}
      <PhoneDisclosure phone={isPhone} label="How rules run" summary="In-app and background scope">
      <div className="dp-card" style={{ padding: '10px 12px', fontSize: '0.82rem', background: 'var(--dp-surface-2)' }}>
        <strong>Execution Scope Transparency:</strong> Rules marked <span className="dp-pill">In-App</span> fire immediately whenever Planaday is open (or on real-time sync/HA updates). Rules marked <span className="dp-pill highlight">Background / Docker</span> also work with scheduled time triggers and alarm/timer completions. Sensitive smart-home security actions (locks, garage covers, alarm panels) are automatically blocked from unattended execution.
      </div>
      </PhoneDisclosure>

      {/* 1-Click Starter Templates */}
      <PhoneDisclosure phone={isPhone} label="Starter templates" summary={`${AUTOMATION_TEMPLATES.length} one-tap rules`}>
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
        <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Sparkles size={15} /> Reusable Automation Templates (1-Click Install)
        </strong>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 8 }}>
          {AUTOMATION_TEMPLATES.map((tpl) => (
            <div key={tpl.id} className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
              <div className="dp-between">
                <strong style={{ fontSize: '0.84rem' }}>{tpl.title}</strong>
                <span className="dp-pill" style={{ fontSize: '0.68rem' }}>
                  {tpl.payload.runtimeScope === 'background_capable' ? 'Background' : 'In-App'}
                </span>
              </div>
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.78rem' }}>{tpl.summary}</p>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={async () => {
                  await createRecord<AutomationRulePayload>('automation_rule', tpl.title, {
                    ...tpl.payload,
                    fireCount: 0,
                    executionHistory: [],
                  });
                  pushToast(`Installed "${tpl.title}"`, { canUndo: true });
                }}
              >
                <Plus size={13} /> Install Template
              </button>
            </div>
          ))}
        </div>
      </div>
      </PhoneDisclosure>

      {/* Visual Rule Builder */}
      {isPhone && <PhoneFab label="New rule" showLabel onClick={() => setCreateOpen(true)} />}
      <PhoneFormSheet phone={isPhone} open={createOpen} onClose={() => setCreateOpen(false)} title="New automation rule"
        dirty={Boolean(title.trim() || targetLabel.trim() || conditions.length || haEntityId.trim())} discardTitle="Discard this rule?"
        onDiscard={() => { setTitle(''); setTargetLabel(''); setConditions([]); setHaEntityId(''); }}
        footer={(close) => <DialogActions formId="dp-automation-create-form" onCancel={close} saveLabel="Save Automation" saveDisabled={formInvalid} />}>
      <form id="dp-automation-create-form" className="dp-card dp-stack" style={{ padding: 14, gap: 10 }} onSubmit={handleCreate}>
        <strong>Create Custom Rule (When → If → Then)</strong>
        <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input
            aria-label="Rule name"
            className="dp-input"
            style={{ flex: '2 1 200px' }}
            placeholder="Rule name (e.g., Refill coffee when pantry hits 0)…"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label className="dp-row" style={{ gap: 5 }}>
            <span className="dp-muted">WHEN:</span>
            <select
              aria-label="Automation trigger"
              className="dp-select"
              style={{ width: 'auto' }}
              value={trigger}
              onChange={(e) => setTrigger(e.target.value as AutomationTrigger)}
            >
              {TRIGGER_CATALOG.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </label>
          {NUMERIC_TRIGGERS.has(trigger) && (
            <DecimalInput className="dp-field-inline dp-field-xs" label="IF ≤" allowEmpty allowNegative min={-1_000_000_000} max={1_000_000_000}
              value={threshold} onCommit={setThreshold} onValidityChange={(ok) => setNumInvalid(prev => ({ ...prev, threshold: !ok }))} />
          )}
        </div>

        {/* Optional Multi-Condition Builder */}
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.82rem' }}>
          <span className="dp-muted">Extra IF Conditions:</span>
          <select aria-label="Condition logic" className="dp-select" style={{ width: 'auto' }} value={conditionLogic} onChange={(e) => setConditionLogic(e.target.value as 'all' | 'any')}>
            <option value="all">Match ALL (AND)</option>
            <option value="any">Match ANY (OR)</option>
          </select>
          <select aria-label="Condition field" className="dp-select" style={{ width: 'auto' }} value={condField} onChange={(e) => setCondField(e.target.value as AutomationCondition['field'])}>
            <option value="subjectName">Item / Title</option>
            <option value="category">Category</option>
            <option value="tag">Tag</option>
            <option value="entityId">HA Entity ID</option>
            <option value="state">HA State</option>
            <option value="weekday">Weekday (0=Sun..6=Sat)</option>
            <option value="timeHHMM">Time (HH:MM)</option>
          </select>
          <select aria-label="Condition operator" className="dp-select" style={{ width: 'auto' }} value={condOp} onChange={(e) => setCondOp(e.target.value as AutomationCondition['operator'])}>
            <option value="contains">contains</option>
            <option value="eq">equals</option>
            <option value="neq">not equals</option>
            <option value="lte">≤</option>
            <option value="gte">≥</option>
          </select>
          <input className="dp-input" style={{ width: 150 }} placeholder="Value…" value={condVal} onChange={(e) => setCondVal(e.target.value)} />
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => {
              if (!condVal.trim()) return;
              const val = condField === 'weekday' || condOp === 'lte' || condOp === 'gte' ? Number(condVal) : condVal.trim();
              setConditions((prev) => [...prev, { field: condField, operator: condOp, value: val }]);
              setCondVal('');
            }}
          >
            + Add Condition
          </button>
        </div>

        {conditions.length > 0 && (
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {conditions.map((c, idx) => (
              <span key={idx} className="dp-pill">
                {c.field} {c.operator} {String(c.value)}
                <button
                  type="button"
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', paddingInlineStart: 4, color: 'inherit' }}
                  onClick={() => setConditions((prev) => prev.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Action Selector */}
        <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label className="dp-row" style={{ gap: 5 }}>
            <span className="dp-muted">THEN:</span>
            <select
              aria-label="Automation action"
              className="dp-select"
              style={{ width: 'auto' }}
              value={action}
              onChange={(e) => setAction(e.target.value as AutomationAction)}
            >
              {ACTION_CATALOG.map((a) => (
                <option key={a.id} value={a.id}>{a.label}</option>
              ))}
            </select>
          </label>
          <input
            className="dp-input"
            style={{ flex: '1 1 180px' }}
            placeholder="Target title / note / message (supports {{subject}} & {{date}})…"
            value={targetLabel}
            onChange={(e) => setTargetLabel(e.target.value)}
          />
          {action === 'ha_call_service' && (
            <>
              <input className="dp-input" style={{ width: 100 }} placeholder="scene" value={haDomain} onChange={(e) => setHaDomain(e.target.value)} aria-label="HA domain" />
              <input className="dp-input" style={{ width: 110 }} placeholder="turn_on" value={haService} onChange={(e) => setHaService(e.target.value)} aria-label="HA service" />
              <input className="dp-input" style={{ width: 170 }} placeholder="scene.focus_lights" value={haEntityId} onChange={(e) => setHaEntityId(e.target.value)} aria-label="HA entity ID" />
            </>
          )}
          <IntegerInput className="dp-field-inline dp-field-xs" label="Delay" unit="s" min={0} max={300} value={delaySec}
            onCommit={(next) => { if (next !== null) setDelaySec(next); }} onValidityChange={(ok) => setNumInvalid(prev => ({ ...prev, delay: !ok }))} />
          {!isPhone && (
          <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm" disabled={formInvalid}>
            <Plus size={14} /> Save Automation
          </button>
          )}
        </div>
      </form>
      </PhoneFormSheet>

      {dryRunOutput && (
        <div className="dp-card" role="status" style={{ padding: 12, borderColor: 'var(--dp-accent)', fontSize: '0.84rem' }}>
          <strong>Dry-Run Simulation:</strong> {dryRunOutput}
        </div>
      )}

      {/* Rules List + History + Dry Run */}
      <div className="dp-stack" style={{ gap: 8 }}>
        <strong>Your Automation Rules ({rules.length})</strong>
        {rules.length === 0 ? (
          <div className="dp-card dp-muted" style={{ padding: 16 }}>
            No rules yet — install a starter template above or build your own When → If → Then rule.
          </div>
        ) : (
          rules.map((r) => (
            <div key={r.id} className="dp-card dp-stack" style={{ padding: 12, gap: 8, opacity: r.payload.enabled ? 1 : 0.65 }}>
              <div className="dp-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <strong>{r.title}</strong>
                    <span className={`dp-pill ${r.payload.enabled ? 'highlight' : ''}`}>
                      {r.payload.enabled ? 'Enabled' : 'Paused'}
                    </span>
                    <span className="dp-pill">
                      {r.payload.runtimeScope === 'background_capable' ? 'Background / Docker' : 'In-App'}
                    </span>
                    <span className="dp-pill">Runs: {r.payload.fireCount ?? 0}</span>
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.8rem', marginTop: 3 }}>
                    WHEN <code>{r.payload.trigger}</code>
                    {r.payload.conditionThreshold !== undefined ? ` (≤ ${r.payload.conditionThreshold})` : ''}
                    {(r.payload.conditions?.length ?? 0) > 0
                      ? ` IF ${r.payload.conditions!.map((c) => `${c.field} ${c.operator} ${c.value}`).join(r.payload.conditionLogic === 'any' ? ' OR ' : ' AND ')}`
                      : ''}
                    {' '}→ THEN <code>{r.payload.action}</code>
                  </div>
                  {r.payload.lastError && (
                    <div style={{ color: 'var(--dp-danger)', fontSize: '0.78rem', marginTop: 2 }}>
                      Last error: {r.payload.lastError}
                    </div>
                  )}
                </div>

                <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const res = await evaluateAutomations(r.payload.trigger, {
                        subjectName: 'Sample Item',
                        numericValue: r.payload.conditionThreshold ?? 0,
                        category: r.payload.conditions?.find((c) => c.field === 'category')?.value ? String(r.payload.conditions.find((c) => c.field === 'category')!.value) : 'work',
                        weekday: Number(r.payload.conditions?.find((c) => c.field === 'weekday')?.value ?? 0),
                        timeHHMM: String(r.payload.conditions?.find((c) => c.field === 'timeHHMM')?.value ?? '19:00'),
                        todayIso: logicalToday,
                        dryRun: true,
                      });
                      const hit = res.find((x) => x.ruleId === r.id);
                      const msg = hit
                        ? `${r.title}: ${hit.matched ? 'WOULD RUN' : 'SKIPPED'} — ${hit.effectSummary}${hit.skippedReason ? ` (${hit.skippedReason})` : ''}`
                        : `${r.title}: Rule is disabled or did not match test context.`;
                      setDryRunOutput(msg);
                      pushToast(msg);
                    }}
                  >
                    <Play size={13} /> Dry Run
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => setExpandedHistoryId(expandedHistoryId === r.id ? null : r.id)}
                  >
                    <History size={13} /> History ({r.payload.executionHistory?.length ?? 0})
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() =>
                      void updateRecord<AutomationRulePayload>(r.id, (c) => ({
                        ...c,
                        payload: { ...c.payload, enabled: !c.payload.enabled },
                      }))
                    }
                  >
                    <Power size={13} /> {r.payload.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button aria-label="Move automation to Trash" title="Move automation to Trash"
                    type="button"
                    className="dp-btn dp-btn-danger dp-btn-sm"
                    onClick={async () => {
                      await softDeleteRecord(r.id);
                      pushToast(`Moved "${r.title}" to Trash`, { canUndo: true });
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              {expandedHistoryId === r.id && (
                <div className="dp-stack" style={{ borderTop: '1px dashed var(--dp-border)', paddingTop: 8, gap: 4, fontSize: '0.78rem' }}>
                  {(r.payload.executionHistory?.length ?? 0) === 0 ? (
                    <span className="dp-muted">No executions recorded yet.</span>
                  ) : (
                    r.payload.executionHistory!.map((entry, idx) => (
                      <div key={idx} className="dp-between" style={{ gap: 6 }}>
                        <span>
                          <CheckCircle2 size={12} style={{ verticalAlign: '-2px' }} /> [{entry.status}] {entry.summary}
                          {entry.error ? ` — ${entry.error}` : ''}
                        </span>
                        <span className="dp-muted">{entry.at.slice(0, 19).replace('T', ' ')}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
