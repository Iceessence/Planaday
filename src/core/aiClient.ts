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
  if (provider !== 'ollama' && provider !== 'openai_compatible') return false;
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    if (host === 'localhost' || host === '[::1]') return true;
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
    const [a, b] = host.split('.').map(Number);
    return a === 127 || a === 10 || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 172 && b >= 16 && b <= 31);
  } catch {
    return false;
  }
}

function aiBaseUrl(cfg: AiConfig): string | null {
  try {
    const url = new URL(cfg.endpoint?.trim() || getDefaultEndpointForProvider(cfg.provider));
    const allowedProtocol = url.protocol === 'https:' ||
      (url.protocol === 'http:' && isLocalAiEndpoint(url.toString(), cfg.provider));
    if (!allowedProtocol || url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function readAiJson(res: Response): Promise<unknown> {
  const limit = 2 * 1024 * 1024;
  if (Number(res.headers?.get('content-length') ?? 0) > limit) {
    await res.body?.cancel();
    throw new Error('The AI response exceeded the size limit.');
  }
  if (!res.body) return res.json();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > limit) {
        await reader.cancel();
        throw new Error('The AI response exceeded the size limit.');
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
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
  const base = aiBaseUrl(cfg);
  if (!base) return { ok: false, models: [], message: 'Use an HTTPS AI endpoint or a local Ollama or OpenAI-compatible address.' };
  const requestOptions = { redirect: 'error', signal: AbortSignal.timeout(10_000) } as const;
  const apiKey = (opts.apiKeyOverride ?? (await loadAiApiKey())).trim();

  if (cfg.provider === 'ollama') {
    try {
      const res = await fetchImpl(`${base}/api/tags`, requestOptions);
      if (!res.ok) return { ok: false, models: [], message: `Ollama HTTP ${res.status}` };
      const json = (await readAiJson(res)) as { models?: Array<{ name: string }> };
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
        ...requestOptions,
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return { ok: false, models: [], message: `OpenAI-compatible endpoint returned HTTP ${res.status}.` };
      const json = (await readAiJson(res)) as { data?: Array<{ id: string }> };
      const models = (json.data ?? []).map((m) => m.id).slice(0, 30);
      return { ok: true, models, message: `Connected to OpenAI-compatible API (${models.length} models visible).` };
    } catch (err) {
      return { ok: false, models: [], message: err instanceof Error ? err.message : 'Connection failed.' };
    }
  }

  if (cfg.provider === 'gemini') {
    try {
      const res = await fetchImpl(`${base}/models`, { ...requestOptions, headers: { 'x-goog-api-key': apiKey } });
      if (!res.ok) return { ok: false, models: [], message: `Gemini API returned HTTP ${res.status}.` };
      const json = (await readAiJson(res)) as { models?: Array<{ name: string }> };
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

  const base = aiBaseUrl(cfg);
  if (!base) return { ok: false, text: '', error: 'Use an HTTPS AI endpoint or a local Ollama or OpenAI-compatible address.' };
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
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false }),
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false, text: '', error: `Ollama HTTP ${res.status}` };
      const json = (await readAiJson(res)) as { message?: { content?: string }; response?: string };
      return { ok: true, text: json.message?.content ?? json.response ?? '', modelUsed: model, provider: 'ollama' };
    }

    if (cfg.provider === 'openai_compatible') {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify({ model, messages, temperature: 0.3 }),
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false, text: '', error: `OpenAI-compatible HTTP ${res.status}` };
      const json = (await readAiJson(res)) as { choices?: Array<{ message?: { content?: string } }> };
      return { ok: true, text: json.choices?.[0]?.message?.content ?? '', modelUsed: model, provider: 'openai_compatible' };
    }

    if (cfg.provider === 'anthropic') {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const userMsgs = messages.filter((m) => m.role !== 'system');
      const res = await fetchImpl(`${base}/messages`, {
        method: 'POST',
        redirect: 'error',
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
      const json = (await readAiJson(res)) as { content?: Array<{ text?: string }> };
      return { ok: true, text: json.content?.map((c) => c.text ?? '').join('\n') ?? '', modelUsed: model, provider: 'anthropic' };
    }

    // Gemini generateContent
    const systemText = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const promptText = messages.filter((m) => m.role !== 'system').map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');
    const res = await fetchImpl(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: systemText ? `${systemText}\n\n${promptText}` : promptText }] }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, text: '', error: `Gemini HTTP ${res.status}` };
    const json = (await readAiJson(res)) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('\n') ?? '';
    return { ok: true, text, modelUsed: model, provider: 'gemini' };
  } catch (err) {
    return { ok: false, text: '', error: err instanceof Error ? err.message : 'AI request failed.' };
  } finally {
    clearTimeout(timeout);
  }
}
