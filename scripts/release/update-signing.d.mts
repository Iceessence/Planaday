import type { KeyObject } from 'node:crypto';

export const KEYSET_PAYLOAD_TYPE: string;
export const MANIFEST_PAYLOAD_TYPE: string;
export function pae(payloadType: string, body: Buffer): Buffer;
export function rawPublicKey(key: KeyObject): Buffer;
export function keyIdFor(raw: Buffer): string;
export function signEnvelope(
  payloadType: string,
  payloadBytes: Buffer,
  privateKey: KeyObject | string,
): { payloadType: string; payload: string; signatures: Array<{ keyid: string; sig: string }> };
