export const REPOSITORY: string;
export const RELEASE_PREFIX: string;
export const DOCKER_REPOSITORY: string;
export const ANDROID_PACKAGE: string;
export const ANDROID_CERT_SHA256: string;
export const CHANNEL_VALIDITY_DAYS: number;
export const CHANNEL_ASSET: RegExp;
export const MANIFEST_PAYLOAD_TYPE: string;

export interface ReleaseFacts {
  tag: string;
  version: string;
  sourceCommit: string;
  android: { file: string; versionCode: number; minSdk: number; abis: string[]; certificateSha256: string; size: number; sha256: string };
  windows: { file: string; size: number; sha256: string };
  docker: { digest: string; versionTag: string; platform: string; isolatedChecks?: { passed: number; total: number } | null };
  provenance: { nativeRun: string; dockerRun: string };
}

export interface ChannelSummary {
  version: string;
  tag: string;
  sequence: number;
  manifestSha256: string;
  keysetVersion: number;
  keyId: string;
  issued: string;
  expires: string;
  expired: boolean;
  sourceCommit: string;
  dockerDigest: string | null;
  androidUrl: string | null;
  windowsUrl: string | null;
  testTrust: boolean;
}

export function sha256(bytes: Buffer | Uint8Array): string;
export function parseKeyValue(text: string): Record<string, string>;
export function parseSha256Sums(text: string): Map<string, string>;
export function parseBadging(text: string): { packageId: string; versionCode: number; versionName: string; minSdk: number; abis: string[] };
export function parseSignerCertificates(text: string): string[];
export function collectReleaseFacts(input: { tag: string; files: Map<string, Buffer>; badging: string; certificates: string }): ReleaseFacts;
export function readChannelInput(input: unknown, version: string): Record<string, unknown>;
export function buildManifest(input: {
  facts: ReleaseFacts;
  input: unknown;
  sequence: number;
  now: number;
  publishedAt: string;
  prerelease: boolean;
}): Record<string, any>;
export function verificationForManifest(report: unknown, facts: ReleaseFacts): Record<string, any>;
export function refreshManifest(current: Record<string, any>, now: number): Record<string, any>;
export function manifestBytes(manifest: unknown): Buffer;
export function manifestFromChannel(doc: unknown): Record<string, any>;
export function verifyChannel(input: {
  verifier: unknown;
  document: unknown;
  now?: number;
  lastSequence?: number;
  lastSha?: string | null;
  allowExpired?: boolean;
  prefix?: string;
}): Promise<ChannelSummary>;
export const PHYSICAL_TESTING_PENDING: string;
export function physicalTestingLimitations(reviewed: { physicalDeviceTesting: { status: 'pending' | 'passed'; notes: string[] } | null; limitations: string[] }): string[];
