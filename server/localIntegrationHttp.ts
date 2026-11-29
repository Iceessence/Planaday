import dns from 'node:dns/promises';
import http, { type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import https from 'node:https';
import net from 'node:net';

export function requireIntegrationOrigin(url: URL, configuredOrigins: string): void {
  if (!configuredOrigins.split(',').some(value => value.trim() === url.origin)) {
    throw new Error('This integration server origin is not configured on the Planaday server.');
  }
}

function isForbiddenAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (net.isIPv4(normalized)) {
    const [first, second] = normalized.split('.').map(Number);
    return first === 0 || first >= 224 || (first === 169 && second === 254);
  }
  const ipv6 = new URL(`http://[${normalized}]/`).hostname.slice(1, -1);
  return ipv6 === '::' || /^(?:::ffff:|64:ff9b:|100:|fe[89ab]|ff)/.test(ipv6);
}

export async function openIntegrationResponse(
  url: URL,
  options: { method?: 'GET' | 'HEAD' | 'POST'; headers?: OutgoingHttpHeaders; body?: string; timeoutMs: number; signal: AbortSignal },
): Promise<IncomingMessage> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const family = net.isIP(hostname);
  const addresses = family ? [{ address: hostname, family }] : await dns.lookup(hostname, { all: true });
  options.signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => isForbiddenAddress(address) ||
    (!family && (address.startsWith('127.') || address === '::1')))) {
    throw new Error('This integration server resolved to an unavailable network address.');
  }
  const address = addresses.find(candidate => candidate.family === 4) ?? addresses[0];
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request({
      // Use the vetted address for this connection, while keeping the original HTTP Host and TLS identity.
      hostname: address.address,
      family: address.family,
      port: url.port || undefined,
      servername: family ? undefined : hostname,
      path: url.pathname + url.search,
      method: options.method ?? 'GET',
      headers: { ...options.headers, host: url.host, 'accept-encoding': 'identity' },
      agent: false,
      signal: options.signal,
    }, response => {
      clearTimeout(connectDeadline);
      resolve(response);
    });
    const connectDeadline = setTimeout(() => request.destroy(new Error('The integration server did not respond in time.')), options.timeoutMs);
    request.setTimeout(options.timeoutMs, () => request.destroy(new Error('The integration connection became idle.')));
    request.once('error', reject);
    request.once('close', () => clearTimeout(connectDeadline));
    request.end(options.body);
  });
}

export async function readIntegrationBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      response.destroy();
      throw new Error('The integration response exceeded its size limit.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}
