import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, getOrInitSettings } from '../src/core/db';
import { isLocalAiEndpoint, runAiCompletion, selectModelForWorkload } from '../src/core/aiClient';
import { applyConfirmedAiActions, parseProposedAiActions } from '../src/core/aiActions';
import type { AiConfig } from '../src/core/types';

describe('Local Ollama & BYOK AI Assistant + Privacy & Confirmation Safeguards', () => {
  beforeEach(async () => {
    await db.records.clear();
    await db.settings.clear();
    await getOrInitSettings();
  });

  it('blocks personal planner data from being sent to external cloud APIs unless privacy opt-in is enabled', async () => {
    const cloudCfg: AiConfig = {
      enabled: true,
      provider: 'openai_compatible',
      endpoint: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4o-mini',
      fastModel: 'gpt-4o-mini',
      planningModel: 'gpt-4o',
      visionModel: 'gpt-4o',
      allowExternalData: false,
      useServerProxy: false,
    };

    const fetchSpy = vi.fn();
    const blocked = await runAiCompletion(
      cloudCfg,
      [{ role: 'user', content: 'Summarize my tasks' }],
      { includesPersonalContext: true, apiKeyOverride: 'sk-test-1234567890', fetchImpl: fetchSpy }
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/Privacy Guard/i);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Local Ollama works privately even with allowExternalData: false
    const ollamaCfg: AiConfig = {
      ...cloudCfg,
      provider: 'ollama',
      endpoint: 'http://127.0.0.1:11434',
      planningModel: 'llama3.1:8b',
    };
    const ollamaFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ message: { content: 'Local private reply!' } }),
    });
    const okLocal = await runAiCompletion(
      ollamaCfg,
      [{ role: 'user', content: 'Plan my day' }],
      { includesPersonalContext: true, workload: 'planning', fetchImpl: ollamaFetch }
    );
    expect(okLocal.ok).toBe(true);
    expect(okLocal.text).toBe('Local private reply!');
    expect(selectModelForWorkload(cloudCfg, 'fast')).toBe('gpt-4o-mini');
    expect(selectModelForWorkload(cloudCfg, 'planning')).toBe('gpt-4o');
  });

  it('parses allowlisted structured actions, drops unsafe/disallowed commands, and applies ONLY user-confirmed items', async () => {
    const llmReply = `Here is your plan:
\`\`\`json
{
  "actions": [
    { "kind": "create_task", "title": "Buy coffee beans", "doDate": "2026-11-29", "estimateMin": 15 },
    { "kind": "create_grocery_item", "title": "Oat Milk", "quantity": 2, "unit": "carton" },
    { "kind": "delete_all_records", "title": "DROP TABLE" },
    { "kind": "run_shell", "title": "rm -rf /" },
    { "kind": "create_automation_rule", "title": "Unlock door", "haDomain": "lock", "haService": "unlock" }
  ]
}
\`\`\``;

    const proposals = parseProposedAiActions(llmReply);
    // Only the 2 safe allowlisted actions survive validation!
    expect(proposals).toHaveLength(2);
    expect(proposals.map((p) => p.kind)).toEqual(['create_task', 'create_grocery_item']);

    // Uncheck the second proposal so only user-confirmed action #1 is applied
    proposals[1].selected = false;

    const res = await applyConfirmedAiActions(proposals, { todayIso: '2026-11-29', timeZone: 'America/Los_Angeles' });
    expect(res.appliedCount).toBe(1);

    const tasks = await db.records.where('type').equals('task').toArray();
    const groceries = await db.records.where('type').equals('grocery_item').toArray();
    expect(tasks.some((t) => t.title === 'Buy coffee beans')).toBe(true);
    expect(groceries).toHaveLength(0);
  });

  it('refuses cleartext remote hosts and bounds direct provider responses without putting Gemini keys in URLs', async () => {
    const config = { ...(await getOrInitSettings()).aiConfig!, enabled: true };
    const fetchSpy = vi.fn().mockResolvedValue(new Response('x'.repeat(2 * 1024 * 1024 + 1)));
    const messages = [{ role: 'user' as const, content: 'Test only' }];
    expect(isLocalAiEndpoint('https://10.example.test', 'ollama')).toBe(false);
    const rejected = await runAiCompletion({ ...config, provider: 'ollama', endpoint: 'http://10.example.test' }, messages,
      { fetchImpl: fetchSpy });
    expect(rejected.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    const oversized = await runAiCompletion({ ...config, provider: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta' },
      messages, { apiKeyOverride: 'fixture-key', fetchImpl: fetchSpy });
    expect(oversized.error).toMatch(/size limit/);
    expect(fetchSpy.mock.calls[0][0]).not.toContain('fixture-key');
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { 'x-goog-api-key': 'fixture-key' } });
  });
});
