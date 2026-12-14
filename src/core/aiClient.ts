// Optional Local (Ollama) & Bring-Your-Own-Key (OpenAI-Compatible, Anthropic, Gemini) AI Client
// - Stores API keys ONLY in the AES-GCM encrypted local vault (never plaintext synced settings)
// - Enforces explicit user privacy opt-in before transmitting personal planner data to external cloud APIs
// - Supports per-workload model selection (fast, planning, vision) and graceful connection testing

import {
  buildAiServiceProfile,
  DEFAULT_CONNECTION_TIMEOUTS,
  connectionManager,
  isLocalOrTailscaleEndpoint,
  sortServiceEndpoints,
  type OrderedServiceRoute,
} from './connectionManager';
import { loadVaultSecret, saveVaultSecret } from './secureVault';
import type { AiConfig, AppSettings } from './types';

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
    const url = new URL(endpoint);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    return isLocalOrTailscaleEndpoint(url.toString());
  } catch {
    return false;
  }
}

export function getCandidateAiEndpoints(
  cfg: AiConfig,
  settings?: Partial<AppSettings> | null,
  fetchImpl: typeof fetch = fetch
): string[] {
  return orderAiCandidates(cfg, settings, fetchImpl).ordered;
}

function orderAiCandidates(
  cfg: AiConfig,
  settings: Partial<AppSettings> | null | undefined,
  fetchImpl: typeof fetch
): OrderedServiceRoute {
  const profile = buildAiServiceProfile(cfg, settings ?? {});
  connectionManager.syncFetchContext(profile.serviceId, profile, fetchImpl);
  const rawList = sortServiceEndpoints(profile, { includeDisabled: false, includeQuarantined: false })
    .map((ep) => ep.url)
    .filter((u) => !connectionManager.isEndpointQuarantined(profile.serviceId, u));
  const fallbackDefault = (cfg.endpoint?.trim() || getDefaultEndpointForProvider(cfg.provider)).replace(/\/+$/, '');
  const merged = rawList.length ? rawList : [fallbackDefault];
  const valid: string[] = [];
  for (const candidate of merged) {
    try {
      const url = new URL(candidate);
      const allowedProtocol = url.protocol === 'https:' ||
        (url.protocol === 'http:' && isLocalAiEndpoint(url.toString(), cfg.provider));
      if (!allowedProtocol || url.username || url.password || url.search || url.hash) continue;
      const clean = url.toString().replace(/\/+$/, '');
      if (!valid.includes(clean)) valid.push(clean);
    } catch {
      // skip invalid candidate
    }
  }
  return connectionManager.orderCandidates(profile, valid, { fetchIdentity: fetchImpl });
}

async function probeAiEndpoint(
  cfg: AiConfig,
  candidate: string,
  apiKey: string,
  profile: ReturnType<typeof buildAiServiceProfile>,
  fetchImpl: typeof fetch
): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(400, profile.probeTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUTS.probeTimeoutMs));
  const started = Date.now();
  try {
    const res = cfg.provider === 'ollama'
      ? await aiFetchWithSignalFallback(fetchImpl, `${candidate}/api/tags`, {}, ctrl)
      : await aiFetchWithSignalFallback(fetchImpl, `${candidate}/models`, apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}, ctrl);
    if (res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return true;
    }
    connectionManager.recordRequestFailure(profile, candidate, { reason: `AI endpoint HTTP ${res.status}`, serverUnavailable: res.status >= 500 });
    return false;
  } catch (err) {
    connectionManager.recordRequestFailure(profile, candidate, {
      reason: err instanceof Error ? err.message : `AI endpoint did not answer within ${Date.now() - started}ms`,
    });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function aiBaseUrl(cfg: AiConfig): string | null {
  return getCandidateAiEndpoints(cfg)[0] ?? null;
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

function isLoopbackAiUrl(input: string): boolean {
  try {
    const h = new URL(input).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
  } catch {
    return false;
  }
}

async function aiFetchWithSignalFallback(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
  ctrl: AbortController
): Promise<Response> {
  try {
    return await fetchImpl(input, { ...init, redirect: 'error', signal: ctrl.signal });
  } catch (err) {
    if (!ctrl.signal.aborted && err instanceof TypeError && /AbortSignal|signal/i.test(err.message) && isLoopbackAiUrl(input)) {
      return await new Promise<Response>((resolve, reject) => {
        const onAbort = () => reject(new Error('Request timed out'));
        ctrl.signal.addEventListener('abort', onAbort, { once: true });
        fetchImpl(input, { ...init, redirect: 'error' }).then(
          (res) => { ctrl.signal.removeEventListener('abort', onAbort); resolve(res); },
          (e) => { ctrl.signal.removeEventListener('abort', onAbort); reject(e); }
        );
      });
    }
    throw err;
  }
}

const ENDPOINT_RULE = 'Use an HTTPS AI endpoint or a local Ollama or OpenAI-compatible address.';
const PRIVACY_GUARD = 'Privacy Guard blocked sending personal planner data to an external AI API. Turn on the Explicit Privacy Opt-In in AI Assistant → Provider & Privacy, or use a local endpoint.';

export type AiSendDecision = { allowed: true; endpoint: string; local: boolean } | { allowed: false; reason: string };

/**
 * Prompt 2.4.1A11 (permission contract): the decision every AI request passes before anything leaves the device.
 * Turning AI on is not consent: personal content goes to an endpoint outside this device, network or Tailscale only
 * over HTTPS and only with the Explicit Privacy Opt-In. Addresses carrying credentials, a query or a fragment are refused.
 */
export function decideAiSend(request: {
  enabled: boolean; endpoint: string; provider: AiConfig['provider']; personal: boolean; allowExternalData: boolean;
}): AiSendDecision {
  if (!request.enabled) return { allowed: false, reason: 'AI helpers are turned off.' };
  let url: URL;
  try { url = new URL(request.endpoint.trim()); } catch { return { allowed: false, reason: ENDPOINT_RULE }; }
  const local = isLocalAiEndpoint(url.toString(), request.provider);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local)) || url.username || url.password || url.search || url.hash) {
    return { allowed: false, reason: ENDPOINT_RULE };
  }
  if (request.personal && !local && !request.allowExternalData) return { allowed: false, reason: PRIVACY_GUARD };
  return { allowed: true, endpoint: url.toString().replace(/\/+$/, ''), local };
}

/** Prompt 2.4.1A11: All-in-One's Propose Suggestion sends pasted text, so it passes the same decision as the assistant. */
export async function runAiSuggestion(
  settings: Pick<AppSettings, 'aiEnabled' | 'aiEndpoint' | 'aiModel' | 'aiConfig'>,
  text: string,
  fetchImpl: typeof fetch = fetch
): Promise<AiCompletionResult & { blocked?: boolean }> {
  const decision = decideAiSend({
    enabled: settings.aiEnabled, endpoint: settings.aiEndpoint, provider: 'ollama', personal: true,
    allowExternalData: settings.aiConfig?.allowExternalData === true,
  });
  if (!decision.allowed) return { ok: false, text: '', error: decision.reason, blocked: true };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), settings.aiConfig?.timeoutMs ?? 25_000);
  try {
    const res = await aiFetchWithSignalFallback(fetchImpl, `${decision.endpoint}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: settings.aiModel, prompt: `Summarize cleanly into actionable planner bullet points:\n\n${text}`, stream: false }),
    }, ctrl);
    if (!res.ok) return { ok: false, text: '', error: `Ollama HTTP ${res.status}` };
    return { ok: true, text: ((await readAiJson(res)) as { response?: string }).response ?? '', provider: 'ollama', modelUsed: settings.aiModel };
  } catch (err) {
    return { ok: false, text: '', error: err instanceof Error ? err.message : 'AI request failed.' };
  } finally {
    clearTimeout(timer);
  }
}

export async function testAiConnection(
  cfg: AiConfig,
  opts: { apiKeyOverride?: string; fetchImpl?: typeof fetch; settings?: Partial<AppSettings> | null } = {}
): Promise<{ ok: boolean; models: string[]; activeUrl?: string; message: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const profile = buildAiServiceProfile(cfg, opts.settings ?? {});
  const candidates = getCandidateAiEndpoints(cfg, opts.settings, fetchImpl);
  if (!candidates.length) {
    return { ok: false, models: [], message: ENDPOINT_RULE };
  }
  const timeoutMs = Math.max(2000, Math.min(20_000, cfg.timeoutMs ?? profile.timeoutMs ?? 10_000));
  const apiKey = (opts.apiKeyOverride ?? (await loadAiApiKey())).trim();

  if (cfg.provider === 'ollama') {
    let lastError = 'Could not reach Ollama endpoint.';
    for (const base of candidates) {
      const started = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await aiFetchWithSignalFallback(fetchImpl, `${base}/api/tags`, {}, ctrl);
        if (!res.ok) {
          lastError = `Ollama HTTP ${res.status}`;
          connectionManager.recordRequestFailure(profile, base, { reason: lastError, serverUnavailable: res.status >= 500 });
          continue;
        }
        const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
        if (ct && ct.includes('text/html')) {
          connectionManager.quarantineRuntimeEndpoint(profile.serviceId, base, 'Endpoint returned HTML instead of Ollama JSON API.', 'ollama');
          lastError = 'Endpoint returned HTML instead of Ollama API.';
          continue;
        }
        const json = (await readAiJson(res)) as { models?: Array<{ name: string }> };
        if (!Array.isArray(json.models)) {
          connectionManager.quarantineRuntimeEndpoint(profile.serviceId, base, 'Endpoint did not return a valid Ollama model list.', 'ollama');
          lastError = 'Unexpected response from Ollama endpoint.';
          continue;
        }
        const models = json.models.map((m) => m.name);
        connectionManager.recordRequestSuccess(profile, base, { latencyMs: Date.now() - started, identity: `Ollama (${models.length} models)` });
        return { ok: true, models, activeUrl: base, message: `Connected to local Ollama at ${base} (${models.length} model(s) installed).` };
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Could not reach Ollama endpoint.';
        connectionManager.recordRequestFailure(profile, base, { reason: lastError });
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: false, models: [], message: lastError };
  }

  const base = candidates[0];
  if (!apiKey) {
    return { ok: false, models: [], message: `Enter your ${cfg.provider} API key first (stored encrypted on this device).` };
  }

  if (cfg.provider === 'openai_compatible') {
    let lastError = 'Connection failed.';
    for (const candidate of candidates) {
      const started = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await aiFetchWithSignalFallback(fetchImpl, `${candidate}/models`, {
          headers: { Authorization: `Bearer ${apiKey}` },
        }, ctrl);
        if (res.status === 401 || res.status === 403) {
          lastError = `OpenAI-compatible endpoint authentication failed (HTTP ${res.status}).`;
          connectionManager.recordRequestFailure(profile, candidate, { reason: lastError, authRequired: true });
          break;
        }
        if (!res.ok) {
          lastError = `OpenAI-compatible endpoint returned HTTP ${res.status}.`;
          connectionManager.recordRequestFailure(profile, candidate, { reason: lastError, serverUnavailable: res.status >= 500 });
          continue;
        }
        const json = (await readAiJson(res)) as { data?: Array<{ id: string }> };
        const models = (json.data ?? []).map((m) => m.id).slice(0, 30);
        connectionManager.recordRequestSuccess(profile, candidate, { latencyMs: Date.now() - started, authVerified: true });
        return { ok: true, models, activeUrl: candidate, message: `Connected to OpenAI-compatible API (${models.length} models visible).` };
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Connection failed.';
        connectionManager.recordRequestFailure(profile, candidate, { reason: lastError });
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: false, models: [], message: lastError };
  }

  const requestOptions = { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) } as const;
  if (cfg.provider === 'gemini') {
    try {
      const res = await fetchImpl(`${base}/models`, { ...requestOptions, headers: { 'x-goog-api-key': apiKey } });
      if (!res.ok) return { ok: false, models: [], message: `Gemini API returned HTTP ${res.status}.` };
      const json = (await readAiJson(res)) as { models?: Array<{ name: string }> };
      const models = (json.models ?? []).map((m) => m.name.replace(/^models\//, '')).slice(0, 30);
      return { ok: true, models, activeUrl: base, message: `Connected to Gemini API (${models.length} models visible).` };
    } catch (err) {
      return { ok: false, models: [], message: err instanceof Error ? err.message : 'Connection failed.' };
    }
  }

  // Anthropic has no unbilled GET /models on older tiers; validate endpoint & key format cleanly
  return {
    ok: apiKey.startsWith('sk-ant-') || apiKey.length >= 20,
    models: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
    activeUrl: base,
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
    settings?: Partial<AppSettings> | null;
  } = {}
): Promise<AiCompletionResult> {
  if (!cfg.enabled) {
    return { ok: false, text: '', error: 'AI Assistant is currently disabled. Enable it in the AI Assistant tab.' };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const profile = buildAiServiceProfile(cfg, opts.settings ?? {});
  const route = orderAiCandidates(cfg, opts.settings, fetchImpl);
  const candidates = route.ordered;
  if (!candidates.length) {
    return { ok: false, text: '', error: ENDPOINT_RULE };
  }
  const base = candidates[0];
  // Strict privacy guard (2.4.1A11: the shared decision): no personal planner context to an external API without opt-in.
  const decision = decideAiSend({
    enabled: true, endpoint: base, provider: cfg.provider, personal: Boolean(opts.includesPersonalContext), allowExternalData: cfg.allowExternalData,
  });
  if (!decision.allowed) return { ok: false, text: '', error: decision.reason };
  const isLocal = decision.local;

  const model = selectModelForWorkload(cfg, opts.workload ?? 'planning');
  const apiKey = (opts.apiKeyOverride ?? (await loadAiApiKey())).trim();

  if (!isLocal && !apiKey && cfg.provider !== 'ollama') {
    return { ok: false, text: '', error: `Missing API key for ${cfg.provider}. Add your key in AI Setup.` };
  }

  const perAttemptTimeoutMs = opts.timeoutMs ?? cfg.timeoutMs ?? 25_000;

  if (cfg.provider === 'ollama' || cfg.provider === 'openai_compatible') {
    let lastError = 'AI request failed.';
    for (const candidate of candidates) {
      if (opts.includesPersonalContext && !isLocalAiEndpoint(candidate, cfg.provider) && !cfg.allowExternalData) {
        continue;
      }
      // Independent Prompt 1.10 review: a higher-priority endpoint re-tried while a fallback works gets a short
      // health probe first, so a missing LAN costs the probe timeout rather than the full completion timeout.
      if (route.failbackProbeUrls.has(candidate) && !(await probeAiEndpoint(cfg, candidate, apiKey, profile, fetchImpl))) {
        continue;
      }
      const started = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), perAttemptTimeoutMs);
      try {
        if (cfg.provider === 'ollama') {
          const res = await aiFetchWithSignalFallback(fetchImpl, `${candidate}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model, messages, stream: false }),
          }, ctrl);
          if (!res.ok) {
            lastError = `Ollama HTTP ${res.status}`;
            connectionManager.recordRequestFailure(profile, candidate, { reason: lastError, serverUnavailable: res.status >= 500 });
            continue;
          }
          const json = (await readAiJson(res)) as { message?: { content?: string }; response?: string };
          connectionManager.recordRequestSuccess(profile, candidate, { latencyMs: Date.now() - started });
          return { ok: true, text: json.message?.content ?? json.response ?? '', modelUsed: model, provider: 'ollama' };
        }
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        const res = await aiFetchWithSignalFallback(fetchImpl, `${candidate}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model, messages, temperature: 0.3 }),
        }, ctrl);
        if (res.status === 401 || res.status === 403) {
          lastError = `OpenAI-compatible HTTP ${res.status}`;
          connectionManager.recordRequestFailure(profile, candidate, { reason: lastError, authRequired: true });
          break;
        }
        if (!res.ok) {
          lastError = `OpenAI-compatible HTTP ${res.status}`;
          connectionManager.recordRequestFailure(profile, candidate, { reason: lastError, serverUnavailable: res.status >= 500 });
          continue;
        }
        const json = (await readAiJson(res)) as { choices?: Array<{ message?: { content?: string } }> };
        connectionManager.recordRequestSuccess(profile, candidate, { latencyMs: Date.now() - started, authVerified: Boolean(apiKey) });
        return { ok: true, text: json.choices?.[0]?.message?.content ?? '', modelUsed: model, provider: 'openai_compatible' };
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'AI request failed.';
        connectionManager.recordRequestFailure(profile, candidate, { reason: lastError });
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: false, text: '', error: lastError };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), perAttemptTimeoutMs);

  try {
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
