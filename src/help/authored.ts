// Build input only. Release packages ship these strings as inert JSON.
import type { Article } from './library';
import { PLANADAY_RELEASE } from '../core/releaseInfo';
import { moreTopics } from './moreTopics';
import { workspaces } from './workspaces';
import { everyday } from './everyday';
import { instructions } from './instructions';
import { modules } from './modules';

export const authored = (): readonly Article[] => [
  { id: 'start', offline: true, title: 'Find your way around', category: 'Getting started', destination: 'module.guide',
    body: ['Search for a task, setting or shortcut. Open a result to see its location and requirements.', 'Use Back to return to your search. Closing Help leaves your work in place.'],
    related: ['article.hidden', 'article.keys', 'article.layout'] },
  { id: 'hidden', offline: true, title: 'Why is a module missing?', category: 'Troubleshooting', destination: 'setting.navigation.modules',
    body: ['Open Settings → Navigation and check Enabled modules. A module can be enabled but hidden from the sidebar.', 'Check the module’s layout in Settings → Module layouts & customization. Simple can show fewer tools.', 'If access is restricted, ask the workspace owner. Changing the layout does not grant access.'],
    translation: { es: { title: '¿Por qué no aparece un módulo?', aliases: ['módulo oculto', 'no encuentro'],
      body: ['En Settings → Navigation, comprueba si el módulo está activado y si aparece en la barra lateral.',
        'Revisa su diseño en Settings → Module layouts & customization. Simple puede ocultar herramientas.',
        'Si no tienes acceso, consulta al propietario del espacio de trabajo. Cambiar el diseño no cambia los permisos.'] } },
    aliases: ['hidden', 'disabled', 'missing feature', 'cannot find'], related: ['article.layout'] },
  { id: 'layout', offline: true, title: 'Compare layouts without changing them', category: 'Presentation modes', destination: 'center.layout_explorer',
    body: ['In Layout Explorer, open Find a feature. Choose a layout and search by name.', 'A module can have a different layout from the rest of Planaday. Review the module before changing its override.'],
    variants: { phone: 'Read one result at a time. Use Back to return to your results.', simple: 'Start with the feature name. Check Navigation if a tool is missing.',
      advanced: 'Compare visibility, placement and secondary paths.', computer: 'Choose a topic beside the reading pane.', game_menu: 'Move between topics with the directional controls and confirm to read.' },
    aliases: ['change phone layout', 'appearance', 'override'], related: ['center.presentation_modes', 'center.module_customization', 'feature.layouts.moduleOverride', 'feature.layouts.featureFinder'] },
  { id: 'delay', offline: true, title: 'Snooze a chore', category: 'Modules', destination: 'feature.chores.snooze',
    body: ['Open Chores and choose Snooze on a due chore. Check the interval before accepting.', 'A custom interval on that chore takes priority over the default. Snoozing leaves the repeat interval intact.',
      'For a one-time change, leave the option to save this as the default unchecked. To pick a specific day, choose Snooze until date and check the temporary due date.',
      'A later snooze moves the effective due date used for room health. It does not record a completion. Clear snooze to use the regular date again.'],
    aliases: ['delay cleaning', 'postpone housework'], related: ['article.chore-cycle','setting.chores.defaults.snoozeValue', 'setting.chores.defaults.snoozeUnit'] },
  { id: 'skip', offline: true, title: 'Skip a single repeating alarm', category: 'Time Suite', destination: 'feature.alarms.skipOccurrence',
    body: ['Open Alarms and check Upcoming. Find the exact date and time, then choose Skip this one.', 'The rest of the schedule stays active. To skip a later occurrence, check its date in Upcoming before choosing the action. Each skip applies to the selected occurrence.',
      'A one-time alarm has no following repeat. Check the skipped list and choose Undo skip before its time passes. Passed occurrences cannot be restored this way.',
      'Check the schedule on each device after syncing. On Android, lock-screen notices can expose the alarm title. Check notification privacy before pinning.'],
    aliases: ["skip tomorrow's alarm", 'miss one alarm'], related: ['article.alarm-check','action.time.upcomingAlarms', 'center.notifications'] },
  { id: 'downloads', offline: true, title: 'Play downloaded music offline', category: 'Offline', destination: 'feature.music.playback.offline',
    body: ['Open Music. When this profile has downloaded songs, choose Shuffle Offline to play saved tracks.', 'If a track is unavailable, reconnect and verify its download. A library listing alone does not store audio.'],
    aliases: ['music without internet', 'airplane mode','shuffle all downloaded'], platforms: { web: 'The browser can reclaim local storage.', android: 'Use the downloads stored by this Android installation.', windows: 'Use the downloads stored in this Windows profile.' }, related: ['article.music-counts','article.music-rules','article.music-stats','setting.music.audio'] },
  { id: 'keys', offline: true, title: 'Read Help with a keyboard, touch or controller', category: 'Shortcuts', destination: 'module.guide',
    body: ['Tab to a result and press Enter, or tap the result. Escape goes back.', 'In Game Menu use the arrow keys or a connected controller’s directional pad to move. Use the primary button to select and the secondary button to go back.'],
    aliases: ['keyboard', 'gamepad', 'touch', 'shortcut'], related:['article.commands'] },
  { id:'commands', offline: true, title:'Find Settings and Quick Capture', category:'Shortcuts', destination:'action.settings.open',
    body:['Close Help first. Press Ctrl + comma to open Settings or Ctrl + K for the command palette. On a Mac use Command in place of Ctrl.',
      'Outside a text field, press N for Quick Capture, T for Today or / for global search.'],
    aliases:['Ctrl K','Ctrl comma','keyboard shortcuts','command palette','capture','global search'], related:['article.keys', 'feature.actions.safeExecution'] },
  { id:'rules',offline: false, title:'When do automation rules run?',category:'Connections',destination:'module.automations',
    body:['In-App rules run while Planaday is open. Background / Docker rules also support scheduled time triggers and alarm or timer completions.'],
    variants:{phone:'Open How rules run to review the execution scope.'},aliases:['background automation','scope'] },
  { id: 'recovery', offline: true, title: 'Before restoring a backup', category: 'Backup and restore', destination: 'center.backups',
    body: ['Check the selected backup and the destination profile before continuing. Keep a separate copy of your current data.', 'If the backup cannot be read, stop and retain the original. Opening Help never starts a restore.'], related: ['center.security'] },
  { id: 'updates', offline: false, title: 'Check the installed release', category: 'Updates', destination: 'center.updates',
    body: ['Open Settings → Software updates to compare the installed version with the verified release. Checking for a newer release needs a connection.', 'Read the bundled release notes offline in Guide & Help.'], related: ['release.' + PLANADAY_RELEASE.version, 'action.guide.open','article.update-options', 'feature.updates.verificationStatus'] },
  ...instructions,
  ...everyday,
  ...workspaces,
  ...moreTopics,
  ...modules(),
];
