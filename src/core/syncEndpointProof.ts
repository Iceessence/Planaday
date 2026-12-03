// Independent Prompt 1.10 review: proof that a saved address is this device's own Planaday server.
// The public server ID and sync epoch can be copied by any device, so they cannot decide where the sign-in token goes.
// The server stores sha256(token). It proves that it holds that hash by returning an HMAC over a fresh nonce, keyed by
// the hash. The device sends only a one-way lookup value derived from the hash, never the token itself.
// Leaf module: it imports only the portable crypto, so it adds no initialisation-order risk to the bundle.
import { bytesToHex, hmacSha256HexOfText, sha256HexOfText } from './portableCrypto';

/** The server in server/auth.ts uses the same values. */
export const ENDPOINT_PROOF_LOOKUP_PREFIX = 'planaday-endpoint-proof-lookup-v1:';
export const ENDPOINT_PROOF_CONTEXT = 'planaday-endpoint-proof-v1';

export function endpointProofTokenHash(token: string): string {
  return sha256HexOfText(token.trim());
}

export function endpointProofLookup(tokenHashHex: string): string {
  return sha256HexOfText(`${ENDPOINT_PROOF_LOOKUP_PREFIX}${tokenHashHex}`);
}

export function expectedEndpointProof(tokenHashHex: string, serverId: string, nonce: string): string {
  return hmacSha256HexOfText(tokenHashHex, `${ENDPOINT_PROOF_CONTEXT}\n${serverId}\n${nonce}`);
}

export function createEndpointProofNonce(): string {
  const bytes = new Uint8Array(24);
  const cryptoApi = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoApi?.getRandomValues) {
    // getRandomValues is available in insecure contexts too (LAN HTTP pages).
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytesToHex(bytes);
}

/** Compares two hex proofs without stopping at the first difference. */
export function endpointProofMatches(received: string, expected: string): boolean {
  const a = received.trim().toLowerCase();
  if (a.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export type EndpointProofOutcome = 'proven' | 'invalid' | 'unsupported' | 'rejected' | 'error';

/**
 * Asks `base` to prove it holds this device's token hash. Sends no credential.
 * proven: the address is the server that issued the token. invalid: it answered with a wrong proof (impersonation).
 * unsupported: the route does not exist (an older server). rejected: the server does not recognise this token.
 * error: no usable answer (timeout, network failure, rate limit, server error).
 */
export async function requestEndpointProof(
  base: string,
  token: string,
  serverId: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<EndpointProofOutcome> {
  const tokenHash = endpointProofTokenHash(token);
  const nonce = createEndpointProofNonce();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<'error'>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve('error');
    }, Math.max(400, timeoutMs));
  });
  const attempt = (async (): Promise<EndpointProofOutcome> => {
    const init: RequestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lookup: endpointProofLookup(tokenHash), nonce }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    };
    let res: Response;
    try {
      res = await fetchImpl(`${base}/api/auth/endpoint-proof`, { ...init, signal: controller.signal });
    } catch (err) {
      // Cross-realm AbortSignal mismatch in tests (jsdom signal with Node fetch): retry once without the signal.
      if (!controller.signal.aborted && err instanceof TypeError && /AbortSignal|signal/i.test(err.message)) {
        res = await fetchImpl(`${base}/api/auth/endpoint-proof`, init);
      } else {
        throw err;
      }
    }
    if (res.status === 404 || res.status === 405) return 'unsupported';
    if (res.status === 401 || res.status === 403) return 'rejected';
    if (!res.ok) return 'error';
    const json = (await res.json()) as { ok?: unknown; proof?: unknown; serverId?: unknown };
    if (json.ok !== true || typeof json.proof !== 'string' || json.serverId !== serverId) return 'invalid';
    return endpointProofMatches(json.proof, expectedEndpointProof(tokenHash, serverId, nonce)) ? 'proven' : 'invalid';
  })().catch((): EndpointProofOutcome => 'error');
  try {
    return await Promise.race([attempt, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
