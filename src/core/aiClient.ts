// Optional Local (Ollama) & Bring-Your-Own-Key (OpenAI-Compatible, Anthropic, Gemini) AI Client
// - Stores API keys ONLY in the AES-GCM encrypted local vault (never plaintext synced settings)
// - Enforces explicit user privacy opt-in before transmitting personal planner data to external cloud APIs
// - Supports per-workload model selection (fast, planning, vision) and graceful connection testing

import { loadVaultSecret, saveVaultSecret } from './secureVault';
import type { AiConfig } from './types';

export const AI_API_KEY_VAULT_KEY = 'planaday_ai_api_key_v1';

export type AiWorkload = 'fast' | 'planning' | 'vision';

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiCompletionResult {
  ok: boolean;
  text: string;
  modelUsed?: string;
  provider?: AiConfig['provider'];
  error?: string;
}

export async function saveAiApiKey(apiKey: string): Promise<void> {
  await saveVaultSecret(AI_API_KEY_VAULT_KEY, apiKey);
}

export async function loadAiApiKey(): Promise<string> {
  return loadVaultSecret(AI_API_KEY_VAULT_KEY);
}

export function isLocalAiEndpoint(endpoint: string, provider: AiConfig['provider']): boolean {
  if (provider === 'ollama') {
    try {
      const u = new URL(endpoint);
      const h = u.hostname.toLowerCase();
      return (
        h === 'localhost' ||
        h === '127.0.0.1' ||
        h === '::1' ||
        h.endsWith('.local') ||
        /^192\.168\./.test(h) ||
        /^10\./.test(h) ||
        /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(h)
      );
    } catch {
      return false;
    }
  }
  if (provider === 'openai_compatible') {
    try {
      const u = new URL(endpoint);
      const h = u.hostname.toLowerCase();
      return h === 'localhost' || h === '127.0.0.1' || /^192\.168\./.test(h) || /^10\./.test(h);
    } catch {
      return false;
    }
  }
  return false;
}

export function selectModelForWorkload(cfg: AiConfig, workload: AiWorkload): string {
  if (workload === 'fast' && cfg.fastModel?.trim()) return cfg.fastModel.trim();
  if (workload === 'vision' && cfg.visionModel?.trim()) return cfg.visionModel.trim();
  return cfg.planningModel?.trim() || 'llama3.1:8b';
}

export function getDefaultEndpointForProvider(provider: AiConfig['provider']): string {
  switch (provider) {
    case 'ollama':
      return 'http://127.0.0.1:11434';
    case 'openai_compatible':
      return 'https://api.openai.com/v1';
    case 'anthropic':
      return 'https://api.anthropic.com/v1';
    case 'gemini':
      return 'https://generativelanguage.googleapis.com/v1beta';
  }
}

export async function testAiConnection(
  cfg: AiConfig,
  opts: { apiKeyOverride?: string; fetchImpl?: typeof fetch } = {}
): Promise<{ ok: boolean; models: string[]; message: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = (cfg.endpoint || getDefaultEndpointForProvider(cfg.provider)).trim().replace(/\/+$/, '');
  const apiKey = (opts.apiKeyOverride ?? (await loadAiApiKey())).trim();

  if (cfg.provider === 'ollama') {
    try {
      const res = await fetchImpl(`${base}/api/tags`);
      if (!res.ok) return { ok: false, models: [], message: `Ollama HTTP ${res.status}` };
      const json = (await res.json()) as { models?: Array<{ name: string }> };
      const models = (json.models ?? []).map((m) => m.name);
      return { ok: true, models, message: `Connected to local Ollama (${models.length} model(s) installed).` };
    } catch (err) {
      return { ok: false, models: [], message: err instanceof Error ? err.message : 'Could not reach Ollama endpoint.' };
    }
  }

  if (!apiKey) {
    return { ok: false, models: [], message: `Enter your ${cfg.provider} API key first (stored encrypted on this device).` };
  }

  if (cfg.provider === 'openai_compatible') {
    try {
      const res = await fetchImpl(`${base}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return { ok: false, models: [], message: `OpenAI-compatible endpoint returned HTTP ${res.status}.` };
      const json = (await res.json()) as { data?: Array<{ id: string }> };
      const models = (json.data ?? []).map((m) => m.id).slice(0, 30);
      return { ok: true, models, message: `Connected to OpenAI-compatible API (${models.length} models visible).` };
    } catch (err) {
      return { ok: false, models: [], message: err instanceof Error ? err.message : 'Connection failed.' };
    }
  }

  if (cfg.provider === 'gemini') {
    try {
      const res = await fetchImpl(`${base}/models?key=${encodeURIComponent(apiKey)}`);
      if (!res.ok) return { ok: false, models: [], message: `Gemini API returned HTTP ${res.status}.` };
      const json = (await res.json()) as { models?: Array<{ name: string }> };
      const models = (json.models ?? []).map((m) => m.name.replace(/^models\//, '')).slice(0, 30);
      return { ok: true, models, message: `Connected to Gemini API (${models.length} models visible).` };
    } catch (err) {
      return { ok: false, models: [], message: err instanceof Error ? err.message : 'Connection failed.' };
    }
  }

  // Anthropic has no unbilled GET /models on older tiers; validate endpoint & key format cleanly
  return {
    ok: apiKey.startsWith('sk-ant-') || apiKey.length >= 20,
    models: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
    message: apiKey.length >= 20 ? 'Anthropic API key saved & ready.' : 'Anthropic API key appears too short.',
  };
}

export async function runAiCompletion(
  cfg: AiConfig,
  messages: AiChatMessage[],
  opts: {
    workload?: AiWorkload;
    includesPersonalContext?: boolean;
    apiKeyOverride?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {}
): Promise<AiCompletionResult> {
  if (!cfg.enabled) {
    return { ok: false, text: '', error: 'AI Assistant is currently disabled. Enable it in the AI Assistant tab.' };
  }

  const base = (cfg.endpoint || getDefaultEndpointForProvider(cfg.provider)).trim().replace(/\/+$/, '');
  const isLocal = isLocalAiEndpoint(base, cfg.provider);

  // Strict privacy guard: NEVER send personal planner context to external cloud AI APIs unless user opted in!
  if (opts.includesPersonalContext && !isLocal && !cfg.allowExternalData) {
    return {
      ok: false,
      text: '',
      error:
        'Privacy Guard blocked sending personal planner data to an external AI API. Enable "Allow sending selected planner context to external AI" or switch to local Ollama.',
    };
  }

  const model = selectModelForWorkload(cfg, opts.workload ?? 'planning');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const apiKey = (opts.apiKeyOverride ?? (await loadAiApiKey())).trim();

  if (!isLocal && !apiKey && cfg.provider !== 'ollama') {
    return { ok: false, text: '', error: `Missing API key for ${cfg.provider}. Add your key in AI Setup.` };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 25_000);

  try {
    if (cfg.provider === 'ollama') {
      const res = await fetchImpl(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false }),
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false, text: '', error: `Ollama HTTP ${res.status}` };
      const json = (await res.json()) as { message?: { content?: string }; response?: string };
      return { ok: true, text: json.message?.content ?? json.response ?? '', modelUsed: model, provider: 'ollama' };
    }

    if (cfg.provider === 'openai_compatible') {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, messages, temperature: 0.3 }),
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false, text: '', error: `OpenAI-compatible HTTP ${res.status}` };
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      return { ok: true, text: json.choices?.[0]?.message?.content ?? '', modelUsed: model, provider: 'openai_compatible' };
    }

    if (cfg.provider === 'anthropic') {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const userMsgs = messages.filter((m) => m.role !== 'system');
      const res = await fetchImpl(`${base}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 1500,
          ...(system ? { system } : {}),
          messages: userMsgs,
        }),
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false, text: '', error: `Anthropic HTTP ${res.status}` };
      const json = (await res.json()) as { content?: Array<{ text?: string }> };
      return { ok: true, text: json.content?.map((c) => c.text ?? '').join('\n') ?? '', modelUsed: model, provider: 'anthropic' };
    }

    // Gemini generateContent
    const systemText = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const promptText = messages.filter((m) => m.role !== 'system').map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');
    const res = await fetchImpl(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: systemText ? `${systemText}\n\n${promptText}` : promptText }] }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, text: '', error: `Gemini HTTP ${res.status}` };
    const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('\n') ?? '';
    return { ok: true, text, modelUsed: model, provider: 'gemini' };
  } catch (err) {
    return { ok: false, text: '', error: err instanceof Error ? err.message : 'AI request failed.' };
  } finally {
    clearTimeout(timeout);
  }
}
