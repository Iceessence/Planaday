# Alarm pins and the Time Suite bar

Introduced in Planaday 5.1.8 (Prompt 2.4.1A1, requirements OWNER-FIX-04 to OWNER-FIX-07). This record explains the
behavior, where each preference is stored, and how the Android side works. Read it before changing pins, the Time
Suite bar, the pinned notifications or the native alarm ledger.

Code:

- Model: [src/core/alarmPins.ts](../../src/core/alarmPins.ts)
- Storage and hook: [src/core/alarmPinStore.ts](../../src/core/alarmPinStore.ts)
- Bar: [src/components/Shell/MiniBar.tsx](../../src/components/Shell/MiniBar.tsx)
- Switches: [src/modules/time/AlarmPinControls.tsx](../../src/modules/time/AlarmPinControls.tsx)
- Bar settings: [src/modules/time/TimeBarSettings.tsx](../../src/modules/time/TimeBarSettings.tsx)
- Android: `android-native/PlanadayAlarmLedger.java` (Format 4) and `android-native/PlanadayUpcomingAlarmNotifier.java`

Tests:

- [tests/alarmPins241A1.test.tsx](../../tests/alarmPins241A1.test.tsx)
- The pin cases in [tests/native/AlarmLedgerTest.java](../../tests/native/AlarmLedgerTest.java)

## Two independent pins

Every alarm has two switches. They can be used in any of the four combinations:

| Switch | Stable action ID | Effect |
|---|---|---|
| Pin to notifications | `time_suite.alarm.pin.notification` | A silent Android notification for the next ring |
| Pin to app top bar | `time_suite.alarm.pin.top_bar` | A chip in the Time Suite bar |

The switches appear in the alarm editor ("Pinning on this device"), in each alarm's menu, and in the bar's full list.
Each switch changes only itself. Neither one changes the alarm, its schedule, its advance reminders, its snooze or the
automatic upcoming alarm overview.

A pin belongs to the alarm definition (its record ID), not to one occurrence. A repeating alarm stays pinned while its
next ring moves on after it rings, after Skip this one, and back again after undoing the skip.

### What a pinned alarm shows

| Alarm state | Shown in the shade or the bar | Saved pin |
|---|---|---|
| On, with a ring ahead | Yes: the next ring, or the snooze when it rings first | Kept |
| Repeating, switched off | No ("Alarm is off" in the full list) | Kept, shown again when switched on |
| One-time, finished or switched off | No ("One-time alarm finished") | Kept |
| In Trash | No | Kept, so a restore brings it back. Restore switches the alarm off, as before 5.1.8 |
| Deleted permanently or purged | Never | Removed |

Several pinned alarms are sorted by their next ring. The bar shows a set number before the rest move to a "+N" list.
That list (the Time Suite sheet) always lists every pinned alarm with both switches. On the Alarms screen, a
**Pinned (N)** button beside All alarms and Upcoming, and the **Pinned** filter, show the same alarms. The registered
action `time.pinnedAlarms` opens that list from any placement (quick actions, the command palette, a toolbar).

## Where each preference lives (OWNER-FIX-07)

| Preference | Scope | Stored in | Synced | In backups |
|---|---|---|---|---|
| Notification and top-bar pins (`device.alarmPins`) | This device, this workspace | Device-local preferences row of the workspace database | No | No |
| Time Suite bar settings (`device.timeBar`) | This device, this workspace | Same row | No | No |
| The alarm itself | Workspace | Alarm record | Yes | Yes |

Each workspace has its own database, so pins never cross workspaces or users. Each switch records when it last
changed. When the app and a notification disagree, the later change wins.

Pins are stored apart from the alarm record. A record written by sync, by an older client or by a restored backup
therefore cannot erase or invent a pin. A pin for an alarm the workspace no longer has is never sent to Android. It is
removed when the alarm is deleted permanently, and again at start-up.

### Migration from 5.1.7

The new fields are optional additions to the existing device preferences row. There is no database schema change and
nothing to convert. After the update:

- No alarm is pinned. Nothing is pinned silently.
- The bar keeps its 5.1.7 behavior. It still shows running timers and stopwatches, and the next alarm is still shown
  automatically.
- The new switch **Settings › Clock & Alarms › Time Suite bar › Next alarm, automatically** turns the automatic next
  alarm off.

An older version that opens the same data ignores both fields and leaves them in place.

## The Time Suite bar (OWNER-FIX-06)

The bar exists only while something is eligible:

- a ringing alarm
- a running timer, or a paused one with time left
- a running stopwatch, or a paused one with elapsed time
- an active alarm pinned to the top bar
- the automatic next alarm, when that setting is on

With nothing eligible the component renders nothing. No height, divider or empty button is left, and the shell inset
`--dp-shell-timebar-height` is `0` with `html[data-shell-timebar="none"]`.

Settings, all per device, under `time_suite.bar`:

- show or hide timers, stopwatches, pinned alarms and the automatic next alarm
- layout: automatic (compact on a phone), compact or expanded
- items before More (1–8, default 3)
- labels and time left
- "Show all again" for timers and stopwatches hidden with "Hide from bar"

A ringing alarm is always shown first with Snooze (and Dismiss when it has no wake-up challenge). It never moves to
the overflow, and no setting hides it. If the next alarm is already pinned to the top bar, it is shown only once.
Timers and stopwatches send the same commands as their own screens, and the bar keeps no timing state of its own.

## Pinned notifications on Android (OWNER-FIX-05)

### Notification contents

Each pinned notification shows:

- the title and ring time, with the date when it is not today
- the recurrence
- a live countdown within 24 hours of the ring, otherwise "Rings in …"
- the "Pinned" subtext
- the actions **View alarm**, **Skip this one** (when upcoming actions are on in notification settings) and **Unpin**

The notifications are silent and low priority. They use the existing `planaday_status` channel, category status, and
are ongoing so that "Clear all" keeps them.

### IDs and grouping

| Item | Value |
|---|---|
| Individual notifications | IDs `939911`–`939914`, at most 4 |
| Group summary | ID `939910`, shown with two or more. It lists them, says "+N more" beyond four, and opens the Pinned filter |
| Group | `com.dayplana.planner.PINNED_ALARMS` |
| Upcoming overview | `931000`, `931100`–`939899`, unchanged |
| Advance reminders | `930100`–`930999`, unchanged |

The automatic upcoming overview leaves out a ring that is already shown as pinned, so it never appears twice. A pinned
alarm whose next ring is outside the overview window still has its pinned notification.

### What each action does

These five actions are deliberately different:

| Action | Alarm | Notification pin | Top-bar pin |
|---|---|---|---|
| **Unpin** | Unchanged | Off | Unchanged |
| Switch the alarm off | Off | Kept, hidden | Kept, hidden |
| **Skip this one** | Next ring skipped | Kept; moves to the following ring | Kept |
| Swipe the notification away | Unchanged | Kept; hidden for that ring only, back for the following ring | Unchanged |
| Dismiss a ringing alarm | Stops ringing | Unchanged | Unchanged |

**Unpin** works with the app closed. It is recorded in the ledger as a pending unpin and sent to the planner in an
`unpin_notification` event. The next reconcile also returns it in `pendingUnpins`. Once the planner has recorded the
switch, it sends a pin list without that alarm, which clears the pending unpin. A pending unpin always keeps the
notification hidden: a stale request from the planner cannot bring it back. A pin switched on again later than the tap
clears it.

### Ledger Format 4

`PlanadayAlarmLedger` writes Format 4. It still reads Formats 1–3, and a Format 3 file upgrades in place. The Format 4
tail stores three bounded maps:

- pinned alarms, with when each was pinned
- pending unpins
- rings swiped away

That lets the notifications return unchanged after process death, a reboot (`BOOT_COMPLETED`) or an in-place update
(`MY_PACKAGE_REPLACED`). Time and time-zone changes refresh them too.

### Refresh without polling

Refreshes come only from events: a reconcile, an alarm ringing, a skip, a snooze, an unpin, a swipe, a boot, an update
or a time change. Between events, one inexact AlarmManager trigger is set for the next moment a notification must
change: its ring passes, or it enters the 24-hour countdown. There is no polling loop, no wakelock and no foreground
service.

### Permission denied

When Android notifications are blocked for Planaday, or Planaday's own notifications or alarm notifications are off:

- the preference stays saved
- nothing is posted
- the reconcile result reports `pinnedNotifications.allowed = false`
- the switch says the notification is not shown, gives the reason and says the pin is kept
- when Android itself blocks the notifications, a **Turn on notifications** button asks for permission, or opens
  Android's notification settings

The planner never claims a notification is shown unless Android confirmed it. The diagnostics
`pinnedNotificationsAllowed` and `pinnedNotificationIds` carry what Android reported. Reconciling after a permission
change shows them again.

### Lock-screen privacy

The lock-screen copy is always a public version reading "Pinned alarm · time" and the day, with no alarm title. When
the alarm category is private ("Hide sensitive content on lock screen" or the private detail level), the full
notification also omits the title and recurrence.

### Opening the planner

**View alarm** opens the planner at that alarm's editor (route `alarms:open:<id>`). The summary opens the Alarms screen
with the Pinned filter (route `alarms:pinned`).

The native side validates each alarm ID (letters, digits and `_:.-`, at most 200 characters) before it builds a route.
If the alarm no longer exists, the planner says so instead of opening an empty editor.

## Limits

- Android may still let the user swipe an ongoing notification away. Planaday records the swipe and keeps the pin.
- At most four pinned alarms get their own notification. The rest appear in the summary and the full list.
- Windows and the web have no pinned notifications. There the switch says that pinned notifications appear in the
  Android app, and this device keeps the choice. The top-bar pin works on every platform.
- Physical-device verification on Android 17 is the owner's step after publication, as for every release.
