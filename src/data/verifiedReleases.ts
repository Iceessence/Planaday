// Releases the signed Verified channel has named, from its public history on the `update-channel` branch
// (channels/history/verified-<sequence>-<version>.json). Read-only facts for the release history in Software Updates;
// the live channel document stays authoritative for what is offered now. Sequence 14 was the weekly refresh of 5.1.7.
// Since owner policy amendment GOV-2026-12-07 the channel is shown as AI Verified; 5.1.8 is the first release whose
// signed manifest carries a verification report.

export interface VerifiedChannelEntry {
  sequence: number;
  version: string;
  issued: string;
}

export const VERIFIED_CHANNEL_HISTORY: readonly VerifiedChannelEntry[] = Object.freeze([
  { sequence: 1, version: '5.0.23', issued: '2026-12-04T02:49:08Z' },
  { sequence: 2, version: '5.0.24', issued: '2026-12-04T05:01:15Z' },
  { sequence: 3, version: '5.0.26', issued: '2026-12-04T14:24:30Z' },
  { sequence: 4, version: '5.0.32', issued: '2026-12-05T00:43:01Z' },
  { sequence: 5, version: '5.0.33', issued: '2026-12-05T02:04:24Z' },
  { sequence: 6, version: '5.1.0', issued: '2026-12-05T05:52:09Z' },
  { sequence: 7, version: '5.1.1', issued: '2026-12-05T15:33:37Z' },
  { sequence: 8, version: '5.1.2', issued: '2026-12-05T23:57:44Z' },
  { sequence: 9, version: '5.1.3', issued: '2026-12-06T04:59:10Z' },
  { sequence: 10, version: '5.1.4', issued: '2026-12-06T06:30:43Z' },
  { sequence: 11, version: '5.1.5', issued: '2026-12-06T19:55:49Z' },
  { sequence: 12, version: '5.1.6', issued: '2026-12-06T22:24:14Z' },
  { sequence: 13, version: '5.1.7', issued: '2026-12-07T01:18:21Z' },
  { sequence: 14, version: '5.1.7', issued: '2026-12-07T20:52:53Z' },
  { sequence: 15, version: '5.1.8', issued: '2026-12-08T01:26:50Z' },
  { sequence: 16, version: '5.1.9', issued: '2026-12-08T06:38:25Z' },
  { sequence: 17, version: '5.1.10', issued: '2026-12-08T20:04:39Z' },
  { sequence: 18, version: '5.1.11', issued: '2026-12-09T05:50:40Z' },
]);

/** The first sequence that named each version. */
/** The newest release this build knows to be on the channel. Later promotions are not recorded in this build. */
export const NEWEST_RECORDED_VERIFIED = VERIFIED_CHANNEL_HISTORY[VERIFIED_CHANNEL_HISTORY.length - 1].version;

export function verifiedSequenceOf(version: string): number | null {
  return VERIFIED_CHANNEL_HISTORY.find((entry) => entry.version === version)?.sequence ?? null;
}
