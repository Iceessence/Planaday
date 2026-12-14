import type { Article } from './library';

export const everyday: readonly Article[] = [
  {
    id: 'capture', title: 'Turn a quick thought into a task or event', category: 'Getting started', offline: true,
    destination: 'action.today.quickAdd', aliases: ['quick add','quick capture','inbox','natural language'],
    body: [
      'Close any dialog and press N outside a text field, or open Quick Capture. Try a short reminder such as Call Sam tomorrow at 9am.',
      'Read Parsed Preview before saving. Check the type and date. For an undated task, choose the Tasks Inbox if you want to schedule it later.',
      'Use Save Capture once. When Save & open is available, it takes you to the destination as well. If the item seems missing, check the type and the planned date before adding it again.',
    ], related: ['article.tasks','article.event','article.thoughts'],
  },
  {
    id: 'tasks', title: 'Plan, finish and find a task', category: 'Modules', offline: true,
    destination: 'feature.tasks.create', aliases: ['to do','new task','completed tasks disappeared','hard due','schedule task'],
    body: [
      'Open Tasks and enter a title in New task title. Choose a Do Date for the day you intend to work. If More options is available, set a separate hard due date for the deadline and check the time estimate.',
      'Choose Add Task and look for Task added. Check the planned day or the Inbox. To change the name, use Rename task and confirm the new title.',
      'Use the checkbox to mark work complete. If the row leaves the active list, check Completed. Use Undo immediately after an accidental change when it is offered.',
      'Use Find time on a task to review available time. Check the date and duration before accepting. Moving a planned date and completing a task have different effects.',
    ], variants: { phone: 'Tap New task to open the sheet. The Done segment lists completed tasks.',
      simple: 'Start with the title and planned day. Extra scheduling fields depend on which advanced tools you have enabled.' },
    related: ['action.task_calendar.scheduleTask','setting.tasks.defaults.estimate','setting.tasks.titleClick','article.recover-item'],
  },
  {
    id: 'event', title: 'Schedule a repeating event', category: 'Modules', offline: true,
    destination: 'action.calendar.createEvent', aliases: ['appointment','meeting','recurrence','move event','all day','repeat calendar'],
    body: [
      'Open Calendar on the starting day. Choose New Event and enter a title. Set the start and end, or choose an all-day event. For timed events the end must follow the start.',
      'Expand More options to set recurrence. Choose the frequency and interval and check the upcoming dates in the preview. Review the time zone before saving an event that crosses a clock change.',
      'Choose Save Event. Check the first date and a later occurrence. If one seems missing, clear search and category filters and check which calendars are visible.',
      'When changing a repeated event, read the scope of the change before confirming. After moving several events to Trash, verify each one individually. Do not assume a single Undo restores a whole selection.',
    ], variants: { phone: 'Switch between Timeline, Month and Agenda using Calendar view. The compact header hides some filters and controls.',
      computer: 'On a calendar day, use the context menu to start an event on that date. Check the date in the editor.' },
    related: ['setting.calendar.defaults.eventDuration','setting.calendar.grid.interval','article.recover-item','article.tasks', 'setting.calendar.panel', 'setting.appearance.eventCategories', 'widget.next_event'],
  },
  {
    id: 'projects', title: 'Keep project work and milestones together', category: 'Modules', offline: true,
    destination: 'action.projects.create', aliases: ['project overview','project planning','objectives','milestones'],
    body: [
      'In Projects, enter a short, distinctive name and choose Create Project. Select the project before writing an overview or adding supporting information.',
      'Record the objective and scope in the overview. Return to the project list and open it again to check that the text belongs to the right project.',
      'Use Goals for a target date and milestones. Give related tasks a planned day in Tasks. Describing a deadline in an overview does not schedule the work.',
    ], related: ['article.goals','article.tasks','module.kanban'],
  },
  {
    id: 'goals', title: 'Track a goal and build a habit', category: 'Modules', offline: true,
    destination: 'action.goals.create', aliases: ['streak','routine','milestone','daily check in'],
    body: [
      'In Goals, enter the outcome as the title, check the target date and choose Add Goal. Add milestones for the smaller steps you can finish separately.',
      'Check off milestones as you finish. Sort goals by Target Date or Completion % to find one that needs attention. Clear the search if it disappears.',
      'For a recurring practice, open Habits & Routines. Enter a habit name, choose its schedule and select Add Habit. Check in for the intended day and review the streak. A routine groups steps in order.',
    ], variants: {phone: 'Open New goal or New habit first to see the form.'}, related: ['action.habits.create','article.projects', 'widget.top_goal'],
  },
  {
    id: 'chore-create', title: 'Add a chore to a room and record the work', category: 'Modules', offline: true,
    destination: 'action.chores.create', aliases: ['new room','housework','room freshness','supplies','completion history','assignee'],
    body: [
      'Open Chores. Enter a Chore name and check Room or area. Use the existing room name to keep work together or enter a new name for a separate area.',
      'Set Repeat every and Repeat unit. Check First due date and the snooze preference, then choose Add chore. If saving is unavailable, check the name, repeat amount and custom snooze amount.',
      'When the work is done, check the completion date and minutes. Review any supply deduction before confirming. Check the history and next due date afterwards.',
      'Household Fairness summarizes recorded work. A completion without an assignee can count toward the first household member. Check the underlying entries before treating totals as an assignment list.',
    ], variants: {phone: 'Use New chore to open the form. Check Rooms or All if the chore is missing from Due.'},
    related: ['article.chore-cycle','article.delay','module.household','setting.chores.defaults.autoDeduct', 'widget.due_chores', 'widget.recommended_chore'],
  },
  {
    id: 'groceries', title: 'Move checked groceries into the pantry', category: 'Modules', offline: true,
    destination: 'action.shopping.add', aliases: ['finish shopping','add a lot','expiration','stock','inventory','storage zone'],
    body: [
      'Open Groceries, enter the item, quantity, unit and store, then add it to the list. While shopping, check the items you actually bought.',
      'Review the count on Finish Checked before using it. This step creates pantry lots and can also log spending. Check the confirmation for the number of lots added and use Undo if needed.',
      'In Pantry Lots, check the quantity, location and expiry of the new stock. For stock you already have, use Add Lot. Clear the zone and search filters before adding an apparently missing item again.',
    ], related: ['action.pantry.add','article.recipes','module.receipts','module.finance', 'widget.pantry_alerts'],
  },
  {
    id: 'recipes', title: 'Shop for missing ingredients and reconcile a meal', category: 'Modules', offline: true,
    destination: 'module.recipes', aliases: ['net groceries','food history','meal planning','leftovers','pantry deduction'],
    body: [
      'Open Recipes and check the serving count and ingredient units. Review What Can I Make? against your pantry. The cost estimate depends on recorded prices.',
      'Use Add Missing or Net Groceries to send shortfalls to Groceries. Check the new quantities before shopping. Ingredients with different names or units may need manual review.',
      'After cooking, open Finish & Reconcile Pantry. Review the deduction choice and leftovers before confirming. Check the resulting stock before deducting anything manually.',
      'Saved recipes are available locally. Importing from a website needs a connection and may require corrections.',
    ], related: ['article.groceries','action.meals.log','action.recipes.create', 'widget.meals'],
  },
  {
    id: 'alarm-create', title: 'Set an alarm and verify its next ring', category: 'Time Suite', offline: true,
    destination: 'feature.alarms.schedule', aliases: ['wake me up','new alarm','repeat weekdays','alarm time','ring duration'],
    body: [
      'Open Clock & Alarms → Alarms and choose Add Alarm. Set Alarm time. Check the date for a one-time alarm or choose the days for a repeating alarm.',
      'Review sound, volume and any dismissal challenge before choosing Create Alarm. Reopen the alarm to make changes and use Save Alarm to keep them.',
      'Check that the alarm is enabled and the next ring is correct. Upcoming is limited to the selected window, so a later ring can be missing there even when the alarm is scheduled.',
      'Review the ring duration and any automatic snooze choice in Settings. After restoring or making a large time zone change, check the next ring again on the intended device.',
    ], related: ['article.alarm-check','article.skip','setting.time_suite.alarm.ringingLimit','setting.time_suite.alarm.autoSnoozeOnExpiry', 'action.time.createAlarm', 'setting.time_suite.clock'],
  },
  {
    id: 'focus', title: 'Time a focus session', category: 'Time Suite', offline: true,
    destination: 'module.time_suite', aliases: ['pomodoro studio','focus minutes','work break'],
    body: [
      'Open Focus in Clock & Alarms. In Pomodoro Studio check the focus and break lengths. Use Start Focus when you are ready for the countdown.',
      'Check the active interval before pausing or stopping it. A configured playlist can start with focus. Streaming needs a reachable music server, even when local timing is available.',
    ], related: ['article.time-tools','article.music-connect', 'widget.active_timer', 'widget.timers'],
  },
  {
    id: 'notes', title: 'Write a note and keep an earlier version', category: 'Modules', offline: true,
    destination: 'action.notes.create', aliases: ['notebook','markdown','version history','checkpoint','remove attachment','file preview'],
    body: [
      'Open Notes and choose a notebook. Use New Note, enter a title and write the body. Return to the notebook to check the note. If it is missing, clear the search and look across notebooks.',
      'Use Attach and choose a file. Wait for the local attachment confirmation and open the preview to check it. A device needs a local copy of the file to open it offline.',
      'Use Remove attachment on the intended file to detach it from this note. Check the other attachments before leaving. Use the offered Undo if you removed the wrong one.',
      'Before a large rewrite, open Version History and use Save Checkpoint. Compare the dated versions before restoring an earlier revision. If the entire note was deleted, check Trash.',
    ], variants: {simple:'In Simple the creation button reads Add Note.'},
    related: ['feature.notes.detachAttachment','setting.notes.editor.defaultView','article.recover-item','article.thoughts'],
  },
  {
    id: 'thoughts', title: 'Capture an idea without interrupting a note', category: 'Modules', offline: true,
    destination: 'action.thoughts.capture', aliases: ['thought inbox','brain dump','writing prompt'],
    body: [
      'Open Thought Inbox and type in New thought. Choose Capture Entry and check that the new text appears in the inbox.',
      'Sort by Date Captured to return to recent ideas. Save Prompt stores a writing prompt for reuse. Use Capture Entry for the thought itself.',
      'If you remove a thought by mistake, use Undo on the message or look for the entry in Trash.',
    ], related: ['article.notes','article.diary-save','article.capture'],
  },
  {
    id: 'profiles', title: 'Choose the right account, profile and workspace', category: 'Accounts and profiles', offline: true,
    destination: 'center.accounts', aliases: ['family profiles','wrong workspace','missing data','account switch','shared hub'],
    body: [
      'Check the account before changing any records. A server sign-in establishes access. Choosing a family profile changes the context for records and sharing within the app. It cannot grant server permissions.',
      'Use Settings → Accounts & profiles to review family members. Check the profile selector when shared items or personal tasks seem to be missing.',
      'Open Settings → Workspaces & families to check the active workspace and any automatic schedule. A workspace change can alter the items you see. Return to the original workspace before creating replacements.',
      'Device layout choices, update preferences and downloaded music have their own local state. Changing a profile does not move all of that state to another device.',
    ], related: ['center.workspaces','module.shared','article.sync','article.layout-copy'],
  },
  {
    id: 'sync', title: 'Resolve pending changes without losing local work', category: 'Synchronization', offline: true,
    destination: 'center.offline', aliases: ['3-mode sync','outbox','server offline','sync stuck','connection failed','failover','pair device'],
    body: [
      'With no network, keep the current installation and its local data. Check Settings → Sync & offline for the operating mode and pending changes. Local-only work does not require a server.',
      'For server sync, confirm the intended Planaday server in Settings → Connections & integrations. Check the primary and fallback connections. If the identity differs, stop and verify the server before changing any address.',
      'Once connected, check that the expected account is signed in. Use Sync Now and review pending changes again. Authentication and network errors need different fixes. Reconnecting alone cannot restore a revoked grant.',
      'Review conflicts before choosing which copy to keep. Preserve a backup before replacing data. Clearing site storage, deleting the app or resetting an account can lose work waiting to sync.',
    ], related: ['center.connections','feature.sync.outbox','article.profiles','article.backup', 'setting.sync.policy', 'setting.security.pairing', 'setting.diagnostics.storage'],
  },
  {
    id: 'backup', title: 'Make a backup and check the restore preview', category: 'Backup and restore', offline: true,
    destination: 'center.backups', aliases: ['ZIP backup','JSON export','restore checkpoint','merge','missing attachment'],
    body: [
      'Open Settings → Backups & recovery. Choose the full ZIP backup with blobs when you need attached files. Save a separate copy and confirm the export finished. Downloaded music needs to be downloaded again on a new device.',
      'Before restoring, make a current backup. Select the intended file, inspect its preview and review What to restore. Check the destination account and compare merge and replacement effects.',
      'Only use Restore selected after checking the scope. Verify a sample record and its attachment afterwards. If the restore produced the wrong result, look for Undo restore using checkpoint before making more changes.',
    ], related: ['article.recovery','article.sync','article.music-counts', 'feature.backup.restore'],
  },
  {
    id: 'layout-copy', title: 'Save your layout before changing it', category: 'Layout customization', offline: true,
    destination: 'center.layout_profiles', aliases: ['layout profile','restore layout','lost customization','module override'],
    body: [
      'In Settings → Layout profiles, enter a profile name and choose Save profile. Check the saved name and layout before experimenting.',
      'Use Apply on a saved profile and review the scope before confirming. A module override can make a screen look different from the rest of the app.',
      'If the result is unexpected, return to the last saved profile or review Layout history & recovery. Check enabled modules and hidden sidebar links separately.',
    ], related: ['article.layout','article.hidden','center.layout_history','center.module_customization', 'feature.layouts.profiles', 'feature.layouts.migrationProtection'],
  },
];
