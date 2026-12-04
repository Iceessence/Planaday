// Planaday Configurable Commercial Entitlements, Google Play Billing Bridge & Ed25519 Owner Licensing
// - Separates commercial tier (Free vs Pro) cleanly from Interface Mode (Simple vs Advanced)
// - Never holds existing user data hostage after downgrade (full read & export always allowed)
// - Zero hardcoded passwords, zero client-side cheat toggles, zero permanent Play test purchases

import type { AppSettings, EntitlementState, PlanTier, RecordType } from './types';

export type EntitlementFeature =
  | 'cross_device_sync'
  | 'multiple_workspaces'
  | 'family_sharing'
  | 'advanced_studios'
  | 'laboratory'
  | 'receipt_intelligence'
  | 'pdf_studio'
  | 'automations'
  | 'home_assistant'
  | 'ai_assistant'
  | 'music'
  | 'advanced_customization';

export const PRO_FEATURE_CATALOG: Array<{
  key: EntitlementFeature;
  label: string;
  description: string;
}> = [
  { key: 'cross_device_sync', label: 'Cross-Device Synchronization', description: 'Sync across Android, Windows, and Docker over LAN/Tailscale.' },
  { key: 'multiple_workspaces', label: 'Multiple Workspaces', description: 'Separate Personal, Work, Laboratory, and Home workspaces.' },
  { key: 'family_sharing', label: 'Family Accounts & Selective Sharing', description: 'Private spouse/family accounts with server-enforced shared calendars and lists.' },
  { key: 'advanced_customization', label: 'Advanced Customization & Custom Tabs', description: 'Custom tabs, expanded themes, and advanced per-module tuning.' },
  { key: 'advanced_studios', label: 'Creative & Professional Studios', description: 'Kanban, Whiteboard, Code Studio, Spreadsheets, Presentations, Projects, Book & Game studios.' },
  { key: 'laboratory', label: 'Laboratory Management', description: 'Samples, QA/QC, calibrations, inventory, budgets, and wet/NIR tools.' },
  { key: 'receipt_intelligence', label: 'Receipt Scanning & Pantry Inventory', description: 'Receipt OCR, catalog price analytics, and lot-based pantry inventory.' },
  { key: 'pdf_studio', label: 'PDF Studio & Document Processing', description: 'PDF reader/editor, annotations, and physical note scanning.' },
  { key: 'automations', label: 'Local Automation Engine', description: 'When/If/Then workflow rules across tasks, chores, timers, pantry, and smart home.' },
  { key: 'home_assistant', label: 'Home Assistant Smart Home', description: 'Embedded dashboards, native smart-home controls, and pinned widgets.' },
  { key: 'ai_assistant', label: 'Optional Local & BYOK AI', description: 'Local Ollama or bring-your-own-key OpenAI/Anthropic/Gemini planning helpers.' },
  { key: 'music', label: 'Navidrome Self-Hosted Music Player', description: 'Connect your own Navidrome server with native Android background playback, offline downloads, EQ, lyrics, and planner integrations.' },
];

export const FREE_EDITION_FEATURES = [
  'Simple planning experience (Calendar, Today, Notes, Tasks, Chores, Diary)',
  'One personal workspace with unlimited ordinary personal records (device storage permitting)',
  '100% local offline-first IndexedDB storage',
  'Basic timers, stopwatches, alarms, and notifications',
  'Full JSON/ZIP/CSV/Markdown backup, restore, and personal data export',
];

export interface PricingCatalogDraft {
  approvedByOwner: boolean;
  note: string;
  skus: {
    proLifetime: {
      productId: string;
      billingType: 'one_time';
      suggestedRangeUsd: string;
      includes: string;
    };
    hostedRelayOptional: {
      productId: string;
      billingType: 'subscription';
      suggestedRangeUsd: string;
      includes: string;
    };
  };
}

/**
 * Configurable product catalog draft — retail prices are intentionally NOT finalized
 * until explicitly approved by the owner.
 */
export const PLANADAY_PRICING_DRAFT: PricingCatalogDraft = {
  approvedByOwner: false,
  note: 'Draft SKU catalog for evaluation only — final retail prices require owner approval before Google Play Console publication.',
  skus: {
    proLifetime: {
      productId: 'planaday_pro_lifetime',
      billingType: 'one_time',
      suggestedRangeUsd: 'TBD (recommended one-time lifetime unlock for offline & self-hosted Pro)',
      includes: 'All Planaday Pro offline, advanced studios, lab, automations, Home Assistant, BYOK/local AI, and self-hosted Docker sync.',
    },
    hostedRelayOptional: {
      productId: 'planaday_cloud_sync_monthly',
      billingType: 'subscription',
      suggestedRangeUsd: 'TBD (optional subscription ONLY if you ever operate hosted cloud relay/backup servers)',
      includes: 'Optional managed cloud sync relay for users without a self-hosted Docker server.',
    },
  },
};

export const OFFLINE_ENTITLEMENT_GRACE_DAYS = 14;

export interface OwnerLicensePayload {
  sub: string; // e.g., 'owner' or family email/name
  tier: 'pro';
  role: 'founder_owner' | 'family_grant';
  issuedAt: string;
  expiresAt?: string | null; // null = permanent founder license
  appId: string; // 'com.dayplana.planner'
}

export function getBuildDistributionChannel(): 'self_hosted' | 'play_store' {
  return import.meta.env?.VITE_PLANADAY_DISTRIBUTION === 'play_store' ? 'play_store' : 'self_hosted';
}

export function getConfiguredOwnerLicensePublicKeySpkiB64(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return (env?.VITE_PLANADAY_OWNER_PUBLIC_KEY || '').trim();
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(padded, 'base64'));
  }
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Cryptographically verifies an Ed25519 signed Planaday Owner / Founder License token:
 *   Format: `pldlic1.<base64url(jsonPayload)>.<base64url(ed25519Signature)>`
 * Cannot be forged without the owner's offline Ed25519 private key!
 */
export async function verifySignedOwnerLicense(
  licenseToken: string,
  publicKeySpkiB64 = getConfiguredOwnerLicensePublicKeySpkiB64()
): Promise<{ valid: boolean; payload?: OwnerLicensePayload; error?: string }> {
  const raw = licenseToken.trim();
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== 'pldlic1') {
    return { valid: false, error: 'Invalid license certificate format (expected pldlic1.<payload>.<signature>).' };
  }
  if (!publicKeySpkiB64) {
    return { valid: false, error: 'No owner public verification key is configured in this build.' };
  }
  try {
    const payloadBytes = fromBase64Url(parts[1]);
    const sigBytes = fromBase64Url(parts[2]);
    const spkiBytes = fromBase64Url(publicKeySpkiB64);

    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      return { valid: false, error: 'Web Crypto API unavailable for signature verification.' };
    }
    const key = await subtle.importKey('spki', spkiBytes as unknown as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    const dataToVerify = new TextEncoder().encode(`pldlic1.${parts[1]}`);
    const ok = await subtle.verify({ name: 'Ed25519' }, key, sigBytes as unknown as BufferSource, dataToVerify);
    if (!ok) {
      return { valid: false, error: 'Cryptographic signature verification failed.' };
    }

    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as OwnerLicensePayload;
    if (payload.appId !== 'com.dayplana.planner' || payload.tier !== 'pro') {
      return { valid: false, error: 'License certificate is not valid for Planaday Pro.' };
    }
    if (payload.expiresAt && Date.parse(payload.expiresAt) < Date.now()) {
      return { valid: false, error: 'License certificate has expired.' };
    }
    return { valid: true, payload };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : 'License verification error.' };
  }
}

export function getEffectivePlanTier(settings: Pick<AppSettings, 'entitlement'>, nowMs = Date.now()): PlanTier {
  const ent: EntitlementState | undefined = settings.entitlement;
  if (ent?.tier === 'pro') {
    if (ent.source === 'play_billing') {
      const validUntil = Date.parse(ent.expiresAt ?? ent.offlineGraceUntil ?? '');
      if (!Number.isFinite(validUntil) || validUntil <= nowMs) return 'free';
    } else if (ent.expiresAt && !(Date.parse(ent.expiresAt) > nowMs)) {
      return 'free';
    }
    return 'pro';
  }
  // Self-hosted builds grant full Pro on user's own hardware unless explicitly set to 'free' preview
  if (!ent && getBuildDistributionChannel() === 'self_hosted') {
    return 'pro';
  }
  return 'free';
}

export function isFeatureEntitled(
  settings: Pick<AppSettings, 'entitlement'>,
  feature: EntitlementFeature,
  nowMs = Date.now()
): boolean {
  const tier = getEffectivePlanTier(settings, nowMs);
  if (tier === 'pro') return true;
  // Planaday Free includes core planning, offline storage, basic timers/notifications, and export —
  // Pro features return false when on Free tier.
  void feature;
  return false;
}

export function canUseCommercialFeature(settings: Pick<AppSettings, 'entitlement'>, feature: EntitlementFeature): boolean {
  return getBuildDistributionChannel() !== 'play_store' || isFeatureEntitled(settings, feature);
}

export function requireCommercialFeature(settings: Pick<AppSettings, 'entitlement'>, feature: EntitlementFeature): void {
  if (canUseCommercialFeature(settings, feature)) return;
  const label = PRO_FEATURE_CATALOG.find(entry => entry.key === feature)?.label ?? feature;
  throw new Error(`${label} requires Planaday Pro.`);
}

export function requireCommercialRecordWrite(settings: Pick<AppSettings, 'entitlement'>, type: RecordType) {
  if (type.startsWith('lab_')) return requireCommercialFeature(settings, 'laboratory');
  switch (type) {
    case 'automation_rule': return requireCommercialFeature(settings, 'automations');
    case 'receipt':
    case 'pantry_lot':
    case 'product_catalog':
    case 'product_alias': return requireCommercialFeature(settings, 'receipt_intelligence');
    case 'pdf_doc':
    case 'scanned_doc': return requireCommercialFeature(settings, 'pdf_studio');
    case 'project':
    case 'spreadsheet':
    case 'presentation':
    case 'whiteboard':
    case 'game_project':
    case 'game_entity':
    case 'book_project':
    case 'book_chapter':
    case 'book_entity':
    case 'code_project':
    case 'code_snippet':
    case 'kanban_board':
    case 'kanban_card': return requireCommercialFeature(settings, 'advanced_studios');
  }
}

/**
 * Anti-hostage guarantee: users ALWAYS retain full read & export access to all existing local data
 * regardless of tier or downgrade!
 */
export function canReadOrExportUserData(): true {
  return true;
}

export function getMaxWorkspacesForTier(settings: Pick<AppSettings, 'entitlement'>): number {
  return getEffectivePlanTier(settings) === 'pro' ? 99 : 1;
}

// --- Google Play Billing Native Capacitor Plugin Bridge ---

interface PlanadayBillingNativePlugin {
  queryProducts(opts: { productIds: string[] }): Promise<{
    products: Array<{ productId: string; title: string; description: string; formattedPrice: string; billingType: 'one_time' | 'subscription' }>;
  }>;
  purchase(opts: { productId: string; billingType?: 'one_time' | 'subscription' }): Promise<{
    ok: boolean;
    productId?: string;
    purchaseToken?: string;
    orderId?: string;
    acknowledged?: boolean;
    error?: string;
  }>;
  restorePurchases(): Promise<{
    purchases: Array<{ productId: string; purchaseToken: string; purchaseState: number; acknowledged: boolean; purchaseTime: number }>;
  }>;
}

function getBillingPlugin(): PlanadayBillingNativePlugin | null {
  if (typeof window === 'undefined' || getBuildDistributionChannel() !== 'play_store') return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: { PlanadayBilling?: PlanadayBillingNativePlugin } } }).Capacitor;
  return cap?.Plugins?.PlanadayBilling ?? null;
}

export function isPlayBillingAvailable(): boolean {
  return getBillingPlugin() !== null;
}

export async function queryPlayStoreProducts() {
  const plugin = getBillingPlugin();
  if (!plugin) return [];
  const res = await plugin.queryProducts({
    productIds: [PLANADAY_PRICING_DRAFT.skus.proLifetime.productId, PLANADAY_PRICING_DRAFT.skus.hostedRelayOptional.productId],
  });
  return res.products ?? [];
}

export async function purchasePlayProLifetime(): Promise<{ ok: boolean; entitlement?: EntitlementState; error?: string }> {
  const plugin = getBillingPlugin();
  if (!plugin) {
    return { ok: false, error: 'Google Play Billing is only available in the Google Play Store Android build.' };
  }
  const sku = PLANADAY_PRICING_DRAFT.skus.proLifetime.productId;
  let res;
  try {
    res = await plugin.purchase({ productId: sku, billingType: 'one_time' });
  } catch {
    return { ok: false, error: 'Google Play Billing could not finish the purchase. Try restoring purchases.' };
  }
  if (!res.ok || !res.acknowledged || res.productId !== sku || !res.purchaseToken) {
    return { ok: false, error: res.error || 'Google Play has yet to confirm this purchase.' };
  }
  const now = new Date();
  const grace = new Date(now.getTime() + OFFLINE_ENTITLEMENT_GRACE_DAYS * 86_400_000).toISOString();
  return {
    ok: true,
    entitlement: {
      tier: 'pro',
      source: 'play_billing',
      distributionChannel: 'play_store',
      sku,
      verifiedAt: now.toISOString(),
      offlineGraceUntil: grace,
      expiresAt: null,
    },
  };
}

export async function restorePlayPurchases(): Promise<{ restored: boolean; entitlement?: EntitlementState; error?: string }> {
  const plugin = getBillingPlugin();
  if (!plugin) {
    return { restored: false, error: 'Google Play Billing is only available in the Google Play Store Android build.' };
  }
  let res;
  try {
    res = await plugin.restorePurchases();
  } catch {
    return { restored: false, error: 'Google Play could not check purchases. Your current offline access is unchanged.' };
  }
  const owned = (res.purchases ?? []).filter(
    (p) =>
      p.purchaseState === 1 &&
      (p.productId === PLANADAY_PRICING_DRAFT.skus.proLifetime.productId ||
        p.productId === PLANADAY_PRICING_DRAFT.skus.hostedRelayOptional.productId)
  );
  const proMatch = owned.find(p => p.acknowledged && p.purchaseToken);
  if (!proMatch) {
    if (owned.length) return { restored: false, error: 'Google Play has yet to finalize a purchase.' };
    return { restored: false, entitlement: { tier: 'free', source: 'default_free', distributionChannel: 'play_store' },
      error: 'No active Planaday Pro purchases were found on this Google Play account.' };
  }
  const now = new Date();
  const grace = new Date(now.getTime() + OFFLINE_ENTITLEMENT_GRACE_DAYS * 86_400_000).toISOString();
  return {
    restored: true,
    entitlement: {
      tier: 'pro',
      source: 'play_billing',
      distributionChannel: 'play_store',
      sku: proMatch.productId,
      verifiedAt: now.toISOString(),
      offlineGraceUntil: grace,
      expiresAt: null,
    },
  };
}
