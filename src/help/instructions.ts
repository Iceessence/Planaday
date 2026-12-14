import type { Article } from './library';

export const instructions: readonly Article[] = [
  {
    id: 'chore-cycle', offline: true, title: 'Keep a chore on schedule', category: 'Modules', destination: 'feature.chores.recurrence.calendarUnits',
    aliases: ['repeat housework', 'month end', 'leap year', 'wrong due date', 'room health'],
    body: [
      'In Chores, start a chore, give it a name and check the room and due date. Choose a repeat count and days, weeks, months or years. Older day intervals still count calendar days.',
      'Choose a fixed schedule for a job that belongs on a particular date. A late completion keeps the schedule anchored. Choose the completion-based schedule to count from the day you actually finish.',
      'A week adds seven days. A monthly job anchored to January 31 falls on the last day of February and can return to March 31 on a fixed schedule. A year from February 29 lands on February 28 in a non-leap year.',
      'After completing the job, check its next date and completion history. If the date looks wrong, compare the last completion with the scheduled date and look for a temporary snooze before changing the series.',
    ],
    related: ['article.delay','action.chores.roomHealth','setting.chores.defaults.recurrence'],
  },
  {
    id: 'alarm-check', offline: true, title: 'An alarm did not ring or the upcoming notice is missing', category: 'Troubleshooting',
    destination: 'module.time_suite', aliases: ['alarm silent','no sound','missed alarm','lock screen','pin notification'],
    body: [
      'In Clock & Alarms, open Alarms. Check the alarm is enabled, the time and repeat days match, and the next occurrence has not been skipped or snoozed. Upcoming only lists a rolling window.',
      'In Settings → Notifications, review alarm delivery and the upcoming window. A silent advance notice and the alarm sound are separate. Check the device volume and whether a private title would be visible on a locked screen.',
      'Local timing can work offline. Another device cannot receive a change until it syncs. Check the schedule on the device you expect to hear.',
    ],
    platforms: {
      android: 'Check notification access and Alarms & reminders on this device. Review battery restrictions if delivery is late. A silent pinned notice can show the next ring and actions.',
      windows: 'Check the running app and the Windows volume mixer. Keep Planaday running for local alerts. Android notification controls do not apply.',
      web: 'Keep the page active. A browser can suspend a background tab, and a closed page cannot run its local timer.',
    },
    related: ['article.skip','action.time.missedAlarms','setting.time_suite.alarm.upcomingOverview','center.notifications', 'setting.time_suite.notifications'],
  },
  {
    id: 'time-tools', offline: true, title: 'Count down a timer or record laps', category: 'Time Suite', destination: 'feature.time.timers',
    aliases: ['pomodoro','kitchen timer','elapsed time','lap ledger','stopwatch splits'],
    body: [
      'For a countdown, open Timers, enter a label and a positive duration, check the repeat and sound choices and select Start. A preset starts its countdown directly.',
      'Find the running timer by label. Pause it to hold the remaining time. Resume to continue, or use Restart to begin the interval again. Check the label before acting if several timers are active.',
      'For elapsed time, open Stopwatch and select Start. Use Lap at each checkpoint. The split measures time from the start and the lap measures time since the previous split. Pause before reviewing the ledger.',
      'Use Log & Reset when you want to record the session and clear the current run. A running display does not guarantee background sound. Check notification access before relying on an alert.',
    ], related: ['action.time.stopwatch','setting.time_suite.timer.autoRepeat','setting.time_suite.stopwatch.precision','article.alarm-check', 'action.time.startTimer'],
  },
  {
    id: 'music-connect', offline: false, title: 'Connect a music library and find a song', category: 'Connections', destination: 'module.music',
    aliases: ['Navidrome','missing albums','artist','empty library','server unavailable','streaming'],
    body: [
      'In Music → Servers & Audio, enter the address and credentials for a Navidrome account you can access. Use Test & Save Navidrome Server while connected. Keep credentials out of screenshots and support messages.',
      'Select the intended server and check Songs. Search by title or browse artists and albums to narrow the list. Start a song, check the current title and use the queue to see what will play next.',
      'If the library looks empty, check the profile and server, clear filters and refresh the library while connected. The Planaday sync server and the music server have different jobs. Signing into one does not connect the other.',
      'Use play or pause, previous and next on the player. If two songs overlap, pause playback, check other open players and resume one source. Intermittent overlap remains possible.',
    ], related: ['article.downloads','article.music-rules','article.music-stats','setting.music.audio'],
  },
  {
    id: 'music-counts', offline: true, title: 'Why fewer downloads may play than appear in the list', category: 'Offline', destination: 'feature.music.playback.offline',
    aliases: ['failed track','incomplete downloads','playable count','download missing','offline storage'],
    body: [
      'Open Music → Offline for the current profile. Compare the counts under Offline Music Downloads before starting a long queue.',
      'Verified counts downloads checked after writing with a positive size. Playable counts verified items with a stored file location and no recorded playback failure. This count cannot guarantee the next start.',
      'Failed to play means a verified download failed to start. Incomplete counts records that did not pass verification or have no positive size. These counts can differ from the number shown beside Offline.',
      'Check available space and the download limit. Reconnect to the right music server, finish or retry the affected download, then test that song offline. Downloaded audio stays on this device and is excluded from sync and Planaday backups.',
    ], related: ['article.downloads','article.music-connect'],
  },
  {
    id: 'music-rules', offline: true, title: 'Rate songs and build a smart playlist', category: 'Modules', destination: 'module.music',
    aliases: ['stars','unrated','rating queue','automatic playlist','filters','AND OR'],
    body: [
      'Open Rating Queue and rate a song on the ten-star scale in half-star steps. Once rated it leaves Unrated results. To review earlier changes, open Stats & Wrapped and look for rating history.',
      'Use a regular playlist for a hand-picked list. To select songs by conditions, open Playlists & Smart → Build Smart Playlist. Name it and choose how the group matches.',
      'With All, a song must pass every rule. With Any, one rule is enough. For example, put two alternative artists in an Any group inside an All group with a rating condition.',
      'Check Live Preview before using Save Smart Playlist. Max Songs and Max Minutes can each restrict results. If nothing matches, remove one restriction at a time and check which songs are indexed. Check the refresh choice before expecting changes to appear.',
    ], related: ['article.music-stats','article.music-connect'],
  },
  {
    id: 'music-stats', offline: true, title: 'Read listening history and play counts', category: 'Modules', destination: 'module.music',
    aliases: ['stats and wrapped','listening calendar','play count','unique coverage','diversity','history missing'],
    body: [
      'Open Music → Stats & Wrapped. Match the date range and device filter before comparing totals. Choose a day on the Listening History Calendar to inspect its listening events.',
      'At the default thresholds, 30 seconds listened or 50% unique coverage qualifies a play. A completed play always qualifies. By default, completion requires 80% unique coverage, or a natural finish with at least 50% unique coverage. Jumping straight to the end does not count. Check Metric Definitions for your thresholds.',
      'Playing the same minute twice adds two minutes of listening time but covers only one minute of the song. Unique coverage combines the parts you heard and stops at 100%. Automatic advances are not skips.',
      'Diversity measures how evenly listening is spread, on a 0–100% scale. If history is missing, check the active profile, filters and history sync before importing anything.',
    ], related: ['article.music-rules','article.music-counts'],
  },
  {
    id: 'diary-save', offline: true, title: 'Protect a Diary entry while editing', category: 'Privacy and security', destination: 'module.diary',
    aliases: ['journal autosave','lost changes','cannot undo','reflection prompts','mood'],
    body: [
      'Check the date and profile before writing. Enter text in Narrative Journal. Use a reflection prompt or add a mood if you want to record more than text.',
      'Wait for Saved locally before switching dates. A waiting sync message means changes still need to reach the server. If the app shows unsaved changes, keep the entry open and preserve a copy of important text.',
      'Diary creation and edits through autosave bypass the app’s Undo history. Correct mistakes directly while the text is available. Moving the entry to Trash is a separate operation. Restoring it cannot recreate an earlier draft.',
    ], related: ['article.recover-item','setting.diary.panel', 'action.diary.write'],
  },
  {
    id: 'recover-item', offline: true, title: 'Find a missing record or undo a change', category: 'Troubleshooting', destination: 'module.trash',
    aliases: ['deleted task','restore note','recycle bin','redo','Ctrl Z','completed items'],
    body: [
      'Check the date, workspace, profile and filters first. A completed task may be hidden by a list filter. Check the list before creating a replacement.',
      'For a recent supported change, close the dialog, move focus out of text fields and press Ctrl+Z or Command+Z. Add Shift to redo. In an editor, the same keys can affect only the text.',
      'For a deleted record, open Trash, locate the exact item and restore it. Check the original module again with the same profile. Restore Visible affects the filtered list, so review it before using a bulk action.',
      'Permanent deletion and expired Trash entries cannot be recovered through Trash. Keep existing backups intact and check their dates before considering a restore.',
    ], related: ['article.diary-save','article.recovery','article.commands', 'action.trash.open'],
  },
  {
    id: 'update-options', offline: true, title: 'Control when this device checks and downloads', category: 'Updates', destination: 'center.updates',
    aliases: ['automatic updates','battery level','Wi-Fi only','metered','check interval','download ready','prereleases','verification report'],
    body: [
      'Open Settings → Software updates on each device. Preferences stay on this device. The AI Verified channel is fixed. Turning on prerelease history changes which releases you can read, not which updates are offered.',
      'Automatic checks and checking on open start on. The usual interval is 24 hours. Choose 6, 12, 24, 72 or 168 hours. Turn off automatic checks to disable the schedule and the check on open.',
      'New-release notifications start on and are separate from alarms. Showing the report before installation, showing prereleases and preferring your own verification start off. Preferring your own verification blocks automatic download and installation.',
      'In the native apps, automatic downloads start off. When enabled, Wi-Fi or Ethernet is required by default, metered access starts off and the battery cutoff starts at 30%. Choose any battery level, 15%, 30% or 50%. Check storage if a download waits. Ready notifications start on.',
      'A skipped version or a reminder can defer a prompt. Neither is set on a fresh install. Check the installed and offered versions before retrying. If verification fails, keep the installed copy and check again online.',
    ],
    platforms: {
      windows: 'Automatic installation on the next start is off by default and requires automatic downloads. Save your work before allowing a restart.',
      android: 'Confirm each installation in Android. Downloading a package does not authorize installation.',
      web: 'Native package download and install preferences are unavailable in the browser.',
    }, related: ['article.updates','article.edition', 'feature.updates.networkRestriction', 'feature.updates.automaticInstall'],
  },
  {
    id: 'edition', offline: true, title: 'Check your Planaday edition', category: 'Settings', destination: 'center.advanced',
    aliases: ['plan','Free Edition','Pro Active','restore purchases','upgrade license'],
    body: [
      'Open Settings → Advanced administration and check whether the plan shows Free Edition or Pro Active. The edition and the installed software version answer different questions.',
      'If you previously purchased access, check the account and distribution before using the purchase recovery option where available. If a purchase cannot be verified, retain the receipt and avoid purchasing again while you investigate.',
    ], related: ['article.update-options','center.about'],
  },
];
