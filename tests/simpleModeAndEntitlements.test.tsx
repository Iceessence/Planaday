import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  hasAdvancedFeature,
  isSimpleMode,
  isViewVisibleInInterfaceMode,
  shouldCarryForwardTasks,
} from '../src/core/interfaceMode';
import {
  canReadOrExportUserData,
  getEffectivePlanTier,
  getMaxWorkspacesForTier,
  isFeatureEntitled,
  PLANADAY_PRICING_DRAFT,
  verifySignedOwnerLicense,
} from '../src/core/entitlements';
import { createDefaultSettings } from '../src/core/db';

function toBase64Url(buf: Uint8Array | Buffer): string {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

describe('Simple Mode & Advanced Mode Interface Controller', () => {
  it('shows only core modules in Simple Mode while preserving selective feature opt-in overrides', () => {
    const simpleSettings = {
      ...createDefaultSettings(),
      interfaceMode: 'simple' as const,
      simpleModeOverrides: {},
      carryForwardTasksInSimpleMode: false,
    };

    expect(isSimpleMode(simpleSettings)).toBe(true);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'calendar')).toBe(true);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'today')).toBe(true);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'notes')).toBe(true);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'tasks')).toBe(true);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'chores')).toBe(true);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'diary')).toBe(true);

    // Advanced modules hidden cleanly in Simple Mode by default
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'lab')).toBe(false);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'automations')).toBe(false);
    expect(isViewVisibleInInterfaceMode(simpleSettings, 'smart_home')).toBe(false);
    expect(hasAdvancedFeature(simpleSettings, 'independent_daily_notes')).toBe(false);
    expect(hasAdvancedFeature(simpleSettings, 'diary_trackers')).toBe(false);
    expect(shouldCarryForwardTasks(simpleSettings)).toBe(false);

    // Selective opt-in while staying in Simple Mode!
    const customizedSimple = {
      ...simpleSettings,
      carryForwardTasksInSimpleMode: true,
      simpleModeOverrides: {
        smart_home: true,
        diary_trackers: true,
      },
    };
    expect(isSimpleMode(customizedSimple)).toBe(true);
    expect(isViewVisibleInInterfaceMode(customizedSimple, 'smart_home')).toBe(true);
    expect(isViewVisibleInInterfaceMode(customizedSimple, 'lab')).toBe(false);
    expect(hasAdvancedFeature(customizedSimple, 'diary_trackers')).toBe(true);
    expect(shouldCarryForwardTasks(customizedSimple)).toBe(true);
  });

  it('enables all capabilities in Advanced Mode and decouples interface mode from commercial tier', () => {
    const paidUserPreferringSimple = {
      ...createDefaultSettings(),
      interfaceMode: 'simple' as const,
      entitlement: { tier: 'pro' as const, source: 'signed_owner_license' as const },
    };
    expect(isSimpleMode(paidUserPreferringSimple)).toBe(true);
    expect(getEffectivePlanTier(paidUserPreferringSimple)).toBe('pro');

    const advancedSettings = {
      ...createDefaultSettings(),
      interfaceMode: 'advanced' as const,
    };
    expect(isSimpleMode(advancedSettings)).toBe(false);
    expect(isViewVisibleInInterfaceMode(advancedSettings, 'lab')).toBe(true);
    expect(isViewVisibleInInterfaceMode(advancedSettings, 'smart_home')).toBe(true);
    expect(hasAdvancedFeature(advancedSettings, 'independent_daily_notes')).toBe(true);
  });
});

describe('Free & Paid Entitlements + Cryptographic Ed25519 Owner License', () => {
  it('enforces Free vs Pro feature gates while guaranteeing data is never held hostage', () => {
    const freeSettings = {
      ...createDefaultSettings(),
      entitlement: { tier: 'free' as const, source: 'default_free' as const },
    };
    expect(getEffectivePlanTier(freeSettings)).toBe('free');
    expect(getMaxWorkspacesForTier(freeSettings)).toBe(1);
    expect(isFeatureEntitled(freeSettings, 'cross_device_sync')).toBe(false);
    expect(isFeatureEntitled(freeSettings, 'family_sharing')).toBe(false);
    expect(isFeatureEntitled(freeSettings, 'home_assistant')).toBe(false);
    expect(canReadOrExportUserData()).toBe(true);

    const proSettings = {
      ...createDefaultSettings(),
      entitlement: { tier: 'pro' as const, source: 'play_billing' as const,
        offlineGraceUntil: new Date(Date.now() + 86_400_000).toISOString() },
    };
    expect(getEffectivePlanTier(proSettings)).toBe('pro');
    expect(getMaxWorkspacesForTier(proSettings)).toBeGreaterThan(1);
    expect(isFeatureEntitled(proSettings, 'cross_device_sync')).toBe(true);
    expect(isFeatureEntitled(proSettings, 'family_sharing')).toBe(true);
    expect(isFeatureEntitled(proSettings, 'home_assistant')).toBe(true);
    expect(getEffectivePlanTier(proSettings, Date.now() + 2 * 86_400_000)).toBe('free');

    // Pricing draft must remain unapproved until owner confirms retail prices
    expect(PLANADAY_PRICING_DRAFT.approvedByOwner).toBe(false);
  });

  it('verifies authentic Ed25519 owner licenses and rejects tampered or wrong-key tokens', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubSpkiB64 = toBase64Url(publicKey.export({ type: 'spki', format: 'der' }));

    const payload = {
      sub: 'Peter Platz (Founder)',
      tier: 'pro',
      role: 'founder_owner',
      issuedAt: new Date().toISOString(),
      expiresAt: null,
      appId: 'com.dayplana.planner',
    };
    const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
    const sig = crypto.sign(null, Buffer.from(`pldlic1.${payloadB64}`, 'utf8'), privateKey);
    const validToken = `pldlic1.${payloadB64}.${toBase64Url(sig)}`;

    const okRes = await verifySignedOwnerLicense(validToken, pubSpkiB64);
    expect(okRes.valid).toBe(true);
    expect(okRes.payload?.sub).toBe('Peter Platz (Founder)');
    expect(okRes.payload?.role).toBe('founder_owner');

    // Tampered payload must fail signature verification
    const tamperedPayload = toBase64Url(Buffer.from(JSON.stringify({ ...payload, sub: 'Attacker' }), 'utf8'));
    const tamperedToken = `pldlic1.${tamperedPayload}.${toBase64Url(sig)}`;
    const badRes = await verifySignedOwnerLicense(tamperedToken, pubSpkiB64);
    expect(badRes.valid).toBe(false);

    // Different keypair must fail
    const otherKeys = crypto.generateKeyPairSync('ed25519');
    const otherPubB64 = toBase64Url(otherKeys.publicKey.export({ type: 'spki', format: 'der' }));
    const wrongKeyRes = await verifySignedOwnerLicense(validToken, otherPubB64);
    expect(wrongKeyRes.valid).toBe(false);
  });
});
