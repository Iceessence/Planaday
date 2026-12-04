// Single Authoritative Planaday Release Identity (PD-017 / PF-52)
export const PLANADAY_RELEASE = Object.freeze({
  version: '5.0.25',
  revision: import.meta.env?.VITE_PLANADAY_BUILD_REVISION as string | undefined,
  syncProtocolVersion: 2,
  indexedDbSchemaVersion: 3,
  minSupportedChromeWebView: 74,
  minSupportedAndroidApi: 29,
  appId: 'com.dayplana.planner',
  desktopAppId: 'com.dayplana.desktop',
  indexedDbName: 'dayplana-v2',
} as const);
