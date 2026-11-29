import { openIntegrationResponse, readIntegrationBody, requireIntegrationOrigin } from './localIntegrationHttp.js';

export interface HaProxyTarget {
  baseUrl: string;
  token: string;
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  '169.254.170.2',
]);

export function validateHomeAssistantBaseUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid Home Assistant URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Home Assistant URL must use http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Home Assistant URL must not embed credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host)) {
    throw new Error('Blocked metadata host.');
  }
  return parsed;
}

export async function haProxyRequest<T = unknown>(
  target: HaProxyTarget,
  apiPath: string,
  opts: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; expectBinary?: boolean;
    allowedOrigins?: string } = {}
): Promise<{ ok: boolean; status: number; data?: T; buffer?: Buffer; contentType?: string; error?: string }> {
  const base = validateHomeAssistantBaseUrl(target.baseUrl);
  requireIntegrationOrigin(base, opts.allowedOrigins ?? process.env.PLANADAY_HOME_ASSISTANT_ORIGINS ?? '');
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  if (!cleanPath.startsWith('/api/')) {
    throw new Error('Home Assistant proxy only allows official /api/* endpoints.');
  }
  if (!target.token || target.token.trim().length < 8) {
    throw new Error('Missing Home Assistant Long-Lived Access Token.');
  }

  const url = new URL(base.origin);
  url.pathname = `${base.pathname.replace(/\/+$/, '')}${cleanPath}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${target.token.trim()}`,
    };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const res = await openIntegrationResponse(url, {
      method: opts.method ?? 'GET',
      headers,
      body,
      timeoutMs: opts.timeoutMs ?? 8000,
      signal: controller.signal,
    });

    const status = res.statusCode ?? 502;
    if (status < 200 || status >= 300) {
      res.destroy();
      return { ok: false, status: status >= 400 ? status : 502, error: `Home Assistant HTTP ${status}` };
    }

    const buffer = await readIntegrationBody(res, 4 * 1024 * 1024);
    if (opts.expectBinary) {
      return { ok: true, status, buffer, contentType: res.headers['content-type'] || 'image/jpeg' };
    }

    return { ok: true, status, data: JSON.parse(buffer.toString('utf8')) as T };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Could not reach Home Assistant.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
