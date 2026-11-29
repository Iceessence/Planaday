// Authenticated Home Assistant Proxy Helper for Self-Hosted Docker Server
// - Always forwards the user's official Home Assistant Long-Lived Access Token (never bypasses HA auth!)
// - Validates URL scheme strictly (http/https only, no cloud metadata 169.254.169.254, no embedded credentials)
// - Allows user-configured local LAN / Tailscale Home Assistant addresses cleanly when explicitly called by an authenticated Planaday user.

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
  opts: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; expectBinary?: boolean } = {}
): Promise<{ ok: boolean; status: number; data?: T; buffer?: Buffer; contentType?: string; error?: string }> {
  const base = validateHomeAssistantBaseUrl(target.baseUrl);
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  if (!cleanPath.startsWith('/api/')) {
    throw new Error('Home Assistant proxy only allows official /api/* endpoints.');
  }
  if (!target.token || target.token.trim().length < 8) {
    throw new Error('Missing Home Assistant Long-Lived Access Token.');
  }

  const url = `${base.origin}${base.pathname.replace(/\/+$/, '')}${cleanPath}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${target.token.trim()}`,
    };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        error: errText ? `Home Assistant HTTP ${res.status}: ${errText.slice(0, 160)}` : `Home Assistant HTTP ${res.status}`,
      };
    }

    if (opts.expectBinary) {
      const ab = await res.arrayBuffer();
      return {
        ok: true,
        status: res.status,
        buffer: Buffer.from(ab),
        contentType: res.headers.get('content-type') || 'image/jpeg',
      };
    }

    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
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
