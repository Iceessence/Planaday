// Prompt 2.4.1A11 §8: every AI request passes one decision. Synthetic text and a controlled fetch only: no request leaves
// the test, and no personal data is used.
import { describe, expect, it, vi } from 'vitest';
import { decideAiSend, runAiCompletion, runAiSuggestion } from '../src/core/aiClient';
import type { AiConfig, AppSettings } from '../src/core/types';

const SYNTHETIC = 'Synthetic test text: buy flour, call the plumber.';
const LOCAL = 'http://127.0.0.1:11434';
const EXTERNAL = 'https://ai.example.test';

const controlledFetch = () => vi.fn(async () => new Response(JSON.stringify({ response: 'Synthetic proposal' }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
const settings = (patch: Partial<AppSettings> & { allowExternalData?: boolean } = {}) => {
  const { allowExternalData = false, ...rest } = patch;
  return {
    aiEnabled: true, aiEndpoint: LOCAL, aiModel: 'synthetic-model',
    aiConfig: { enabled: true, provider: 'ollama', endpoint: LOCAL, allowExternalData, timeoutMs: 2000 } as AiConfig,
    ...rest,
  } as Pick<AppSettings, 'aiEnabled' | 'aiEndpoint' | 'aiModel' | 'aiConfig'>;
};

describe('the shared AI decision [contract:ai.send.consent]', () => {
  const decide = (patch: Partial<Parameters<typeof decideAiSend>[0]>) =>
    decideAiSend({ enabled: true, endpoint: LOCAL, provider: 'ollama', personal: true, allowExternalData: false, ...patch });

  it('refuses while AI is off, and treats enabling as separate from consent [contract:ai.send.consent:permission]', () => {
    expect(decide({ enabled: false })).toEqual({ allowed: false, reason: 'AI helpers are turned off.' });
    const external = decide({ endpoint: EXTERNAL });
    expect(external.allowed).toBe(false);
    expect(external.allowed ? '' : external.reason).toMatch(/Privacy Guard/);
    expect(decide({ endpoint: EXTERNAL, allowExternalData: true })).toEqual({ allowed: true, endpoint: EXTERNAL, local: false });
    expect(decide({ endpoint: EXTERNAL, personal: false })).toEqual({ allowed: true, endpoint: EXTERNAL, local: false });
    expect(decide({})).toEqual({ allowed: true, endpoint: LOCAL, local: true });
  });

  it('accepts HTTPS or a local address only, without credentials, query or fragment [contract:ai.send.consent:validation]', () => {
    for (const endpoint of ['http://ai.example.test', 'ftp://ai.example.test', 'not a url', 'https://user:secret@ai.example.test', 'https://ai.example.test/?key=1', 'https://ai.example.test/#frag']) {
      expect(decide({ endpoint, allowExternalData: true }).allowed, endpoint).toBe(false);
    }
    expect(decide({ endpoint: `${EXTERNAL}///`, allowExternalData: true })).toEqual({ allowed: true, endpoint: EXTERNAL, local: false });
  });
});

describe('addresses that only look local are treated as external [contract:ai.send.consent]', () => {
  const decide = (endpoint: string) =>
    decideAiSend({ enabled: true, endpoint, provider: 'ollama', personal: true, allowExternalData: false });
  it('refuses personal text to look-alike hosts without the opt-in [contract:ai.send.consent:permission,validation]', () => {
    for (const endpoint of [
      'https://127.0.0.1.attacker.test', 'https://localhost.attacker.test', 'https://attacker.test#@127.0.0.1',
      'https://attacker.test\\@127.0.0.1', 'https://user@127.0.0.1', 'http://127.0.0.1.attacker.test', 'https://localhost.attacker.test:11434',
    ]) expect(decide(endpoint).allowed, endpoint).toBe(false);
    for (const endpoint of ['http://127.0.0.1:11434', 'http://localhost:11434']) expect(decide(endpoint).allowed, endpoint).toBe(true);
  });
});

describe('Propose Suggestion sends nothing it may not send [contract:ai.send.consent]', () => {
  it('makes no request while AI is off, or to an external endpoint without the opt-in [contract:ai.send.consent:permission,behavior]', async () => {
    for (const patch of [{ aiEnabled: false }, { aiEndpoint: EXTERNAL }, { aiEndpoint: 'http://ai.example.test', allowExternalData: true }, { aiEndpoint: 'https://u:p@ai.example.test', allowExternalData: true }]) {
      const fetchImpl = controlledFetch();
      const result = await runAiSuggestion(settings(patch), SYNTHETIC, fetchImpl);
      expect(result.ok, JSON.stringify(patch)).toBe(false);
      expect(result.blocked, JSON.stringify(patch)).toBe(true);
      expect(fetchImpl, JSON.stringify(patch)).not.toHaveBeenCalled();
    }
  });

  it('sends one request to a local endpoint, or to an external one after the opt-in [contract:ai.send.consent:behavior,workflow]', async () => {
    for (const [patch, url] of [[{}, `${LOCAL}/api/generate`], [{ aiEndpoint: EXTERNAL, allowExternalData: true }, `${EXTERNAL}/api/generate`]] as const) {
      const fetchImpl = controlledFetch();
      const result = await runAiSuggestion(settings(patch), SYNTHETIC, fetchImpl);
      expect(result).toMatchObject({ ok: true, text: 'Synthetic proposal' });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0][0]).toBe(url);
      expect(String((fetchImpl.mock.calls[0][1] as RequestInit).body)).toContain('buy flour');
    }
  });

  it('keeps the assistant’s planner context behind the same consent [contract:ai.send.consent:permission]', async () => {
    const cfg = { enabled: true, provider: 'openai_compatible', endpoint: EXTERNAL, defaultModel: 'synthetic-model', allowExternalData: false, useServerProxy: false } as AiConfig;
    const fetchImpl = controlledFetch();
    const result = await runAiCompletion(cfg, [{ role: 'user', content: SYNTHETIC }], { includesPersonalContext: true, apiKeyOverride: 'synthetic-key', fetchImpl });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Privacy Guard/);
    expect(fetchImpl).not.toHaveBeenCalled();
    const off = await runAiCompletion({ ...cfg, enabled: false }, [{ role: 'user', content: SYNTHETIC }], { fetchImpl });
    expect(off.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
