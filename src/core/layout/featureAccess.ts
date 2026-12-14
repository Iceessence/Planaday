// Prompt 2.4.1A4 (Checkpoint P): where each feature is in each layout, derived from the registries.
//
// The Layout Explorer's "Find a feature" tab answers, for a feature and a presentation: does it exist there, how do I
// reach it, is it visible by default, can I switch it on or move it, does it need a secondary workflow (a record's
// editor, a nested screen, Settings), and is it limited to some platforms. Every answer comes from the feature registry
// (the dispositions tests check against the screens) and the module surface registry (moduleSurfaces.ts, what each
// screen shows by default and where a part may go); nothing is written here by hand, so the explorer cannot drift from
// what the app renders. The feature registry itself stays build-time only: the application reads a digest of it,
// featureDigest.generated.ts, which `npm run features -- doc --write` writes (scripts/features/feature-digest.ts) and
// the features check refuses when it is stale. The digest is loaded only when the tab opens. Since 2.4.1A10 the Help fact
// names the public Help Center, where every delivered feature has a topic (tests/helpCoverage241A10.test.ts).

import { isElementVisible, surfaceElement, type SurfaceElement } from '../registry/moduleSurfaces';
import type { PresentationModeId } from '../presentationMode';

/** The registry's dispositions; scripts/features/feature-digest.ts checks at compile time that the lists are equal. */
export type AccessDisposition =
  | 'primary_action' | 'secondary_action' | 'contextual_action' | 'nested_destination' | 'dropdown_item' | 'record_control'
  | 'optional_widget' | 'optional_panel' | 'central_setting' | 'user_configurable' | 'layout_editor_component'
  | 'platform_specific' | 'unavailable' | 'future_dependency';

type Support = 'full' | 'partial' | 'none';

/** What the explorer needs from one feature registry entry. */
export interface FeatureDigest {
  discovery?: {
    views: readonly import('../types').NavView[];
    introduced: string;
    modified: string;
    settings: readonly string[];
    actions: readonly string[];
    permissions: readonly string[];
    offline: 'full' | 'read_only' | 'none';
    signedIn: boolean;
    online: boolean;
  };
  id: string;
  title: string;
  summary: string;
  owner: string;
  status: string;
  statusLabel: string;
  delivered: boolean;
  statusNote?: string;
  visibility: 'default' | 'optional' | 'advanced' | 'hidden';
  platforms: Readonly<Record<'android' | 'windows' | 'web', Support>>;
  platformNote?: string;
  /** Used on a selected record (the registry's context.record). */
  record: boolean;
  surfaces: readonly string[];
  capabilities: readonly string[];
  presentations: Readonly<Record<PresentationModeId, { kind: AccessDisposition; where: string; condition?: string; justification?: string; dependsOn?: string }>>;
}

/** Every presentation, delivered and reserved, in the registry's order (checked by the digest builder). */
export const ACCESS_PRESENTATIONS: readonly PresentationModeId[] = ['simple', 'advanced', 'phone', 'game_menu', 'computer', 'minimalist', 'custom'];

export const DISPOSITION_LABELS: Readonly<Record<AccessDisposition, string>> = {
  primary_action: 'Visible main action',
  secondary_action: 'Secondary action (overflow menu or secondary toolbar)',
  contextual_action: 'On a selected item or its menu',
  nested_destination: 'A screen, tab or sheet inside the module',
  dropdown_item: 'An item in a menu',
  record_control: 'A field or switch in an item’s editor',
  optional_widget: 'A widget you can add',
  optional_panel: 'A panel you can show',
  central_setting: 'In Settings only',
  user_configurable: 'You choose where it appears',
  layout_editor_component: 'A Custom Layout Editor component',
  platform_specific: 'Only on some platforms',
  unavailable: 'Not in this layout',
  future_dependency: 'Arrives with a later layout',
};

const SECONDARY: ReadonlySet<AccessDisposition> = new Set(['nested_destination', 'record_control', 'contextual_action', 'dropdown_item', 'central_setting']);
const OPTIONAL: ReadonlySet<AccessDisposition> = new Set(['optional_widget', 'optional_panel', 'user_configurable']);
const ABSENT: ReadonlySet<AccessDisposition> = new Set(['unavailable', 'future_dependency']);

export interface FeatureAccess {
  feature: string;
  title: string;
  summary: string;
  mode: PresentationModeId;
  status: string;
  exists: boolean;
  kind: AccessDisposition;
  kindLabel: string;
  where: string;
  condition?: string;
  /** Why it is absent, limited or arrives later; the module-specific design explanation. */
  explanation?: string;
  visibleByDefault: boolean;
  canEnable: boolean;
  canMove: boolean;
  secondaryWorkflow: boolean;
  platformRestricted: boolean;
  platforms: string;
  /** The screen parts that carry it in this layout, and whether each is shown by default. */
  parts: { id: string; label: string; visibleByDefault: boolean; movable: boolean; essential: boolean }[];
  help: { status: 'available' | 'unavailable'; note: string };
}

const PLATFORM_NAMES = { android: 'Android', windows: 'Windows', web: 'web' } as const;

function platformsText(feature: FeatureDigest): { restricted: boolean; text: string } {
  const entries = Object.entries(feature.platforms) as Array<[keyof typeof PLATFORM_NAMES, Support]>;
  const restricted = entries.some(([, support]) => support !== 'full');
  if (!restricted) return { restricted, text: 'Android, Windows and web' };
  const text = entries.map(([platform, support]) => `${PLATFORM_NAMES[platform]}: ${support === 'full' ? 'yes' : support === 'partial' ? 'partly' : 'no'}`).join(' · ');
  return { restricted, text: feature.platformNote ? `${text}. ${feature.platformNote}` : text };
}

function partsIn(feature: FeatureDigest, mode: PresentationModeId): SurfaceElement[] {
  return feature.surfaces.map(id => surfaceElement(id)).filter((element): element is SurfaceElement => Boolean(element && element.modes.includes(mode)));
}

/** How one feature appears in one presentation. */
export function featureAccess(feature: FeatureDigest, mode: PresentationModeId): FeatureAccess {
  const integration = feature.presentations[mode];
  const kind = integration.kind;
  const delivered = feature.delivered;
  const exists = delivered && !ABSENT.has(kind);
  const parts = exists ? partsIn(feature, mode).map(element => ({
    id: element.id, label: element.label, visibleByDefault: isElementVisible(element, {}), movable: element.placements.length > 1, essential: element.essential === true,
  })) : [];
  const visibleByDefault = !exists ? false
    : parts.length ? parts.some(part => part.visibleByDefault)
    : kind === 'optional_widget' || kind === 'optional_panel' || kind === 'central_setting' ? false
    : feature.visibility === 'default';
  const platform = platformsText(feature);
  const explanation = !delivered
    ? `${feature.statusLabel}.${feature.statusNote ? ` ${feature.statusNote}` : ''}`
    : integration.justification ?? (integration.dependsOn ? `Depends on ${integration.dependsOn}.` : undefined);
  return {
    feature: feature.id, title: feature.title, summary: feature.summary, mode,
    status: feature.statusLabel,
    exists, kind, kindLabel: DISPOSITION_LABELS[kind], where: integration.where,
    ...(integration.condition ? { condition: integration.condition } : {}),
    ...(explanation ? { explanation } : {}),
    visibleByDefault,
    canEnable: exists && (OPTIONAL.has(kind) || parts.some(part => !part.essential && !part.visibleByDefault) || feature.visibility === 'optional' || feature.visibility === 'advanced'),
    canMove: exists && (kind === 'user_configurable' || parts.some(part => part.movable)),
    secondaryWorkflow: exists && (SECONDARY.has(kind) || feature.record),
    platformRestricted: platform.restricted || kind === 'platform_specific',
    platforms: platform.text,
    parts,
    help: delivered
      ? { status: 'available', note: `Guide & Help → Help Center: search for “${feature.title}”.` }
      : { status: 'unavailable', note: 'This version has no Help topic for it, because the feature is not part of this version.' },
  };
}

/** Features matching a search (title, summary, ID, capabilities and where to find it), in registry order. */
export function findFeatures(query: string, mode: PresentationModeId, digest: readonly FeatureDigest[]): FeatureAccess[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return digest
    .filter(feature => !words.length || words.every(word => [
      feature.id, feature.title, feature.summary, feature.owner, ...feature.capabilities, feature.presentations[mode].where,
    ].join(' ').toLowerCase().includes(word)))
    .map(feature => featureAccess(feature, mode));
}
