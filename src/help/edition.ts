import type { Article } from './library';
import { sha256HexOfText } from '../core/portableCrypto';

// A release never consumes a different edition, even if an old service worker answers the request.
export async function readEdition(digest: string, version: string): Promise<readonly Article[]> {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid Help asset');
  const response = await fetch('/assets/help-' + digest + '.json', {
    mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error('Missing Help asset');
  const text = await response.text();
  if (sha256HexOfText(text) !== digest) throw new Error('Damaged Help asset');
  const data = JSON.parse(text);
  if (data?.format !== 1 || data.version !== version || !Array.isArray(data.articles) || !data.articles.length)
    throw new Error('Incompatible Help edition');
  return data.articles;
}
