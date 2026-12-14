import type { Article } from './library';

export const moreTopics: readonly Article[] = [
  {
    id:'daily', title:'Choose what to open at the start of the day', category:'Getting started', offline:true, destination:'module.home',
    aliases:['home dashboard','today spread','quick glance','all in one','morning overview'],
    body:[
      'Open Home and check the selected date. Use Open Today Spread to work through the day or All Tasks to look beyond the current checklist. Quick Capture lets you add an item without opening the whole list.',
      'For a shorter view open Quick Glance. Use All, Goals or Timers to narrow the cards. The focus timer shortcut starts a real timer. Choose a planning link instead if you only want to review your schedule.',
      'For several modules on one page, open All-in-One Scroll. Expand just the sections you need. Changes inside an embedded view affect the original records.',
      'To change the first screen, check Start page under Settings → General. If a section is missing, check enabled modules and your layout before recreating any work.',
    ], related:['module.today','module.quick_glance','module.all_in_one','setting.general.startupView','article.widgets', 'setting.today.panel', 'widget.kpis', 'widget.upcoming', 'widget.agenda'],
  },
  {
    id:'periods', title:'Move between the day, week, month and year', category:'Modules', offline:true, destination:'module.planner',
    aliases:['week spread','year overview','period planner','today','month filter'],
    body:[
      'Start at Home → Week / Month / Year. Choose the period, check the date heading, then move forward or back one period. Switch to the agenda for a list of upcoming dates.',
      'Check which day you are in before using Add Task. Use Add Note for text you want to keep with the period. Return to the same dates to verify the entry.',
      'If a date appears empty, check the layer filter and the active profile. Outside a text field, T returns to Today. The configured day boundary can keep Today on the previous date after midnight.',
    ], related:['article.daily','article.event','action.calendar.goToday','setting.general.dayBoundaryHour','setting.general.weekStartsOn'],
  },
  {
    id:'task-calendar', title:'Check a proposed work schedule', category:'Modules', offline:true, destination:'action.task_calendar.scheduleTask',
    aliases:['time blocking','carry forward','recalculate','task calendar','scheduler'],
    body:[
      'Open Task Calendar and choose Today or the date you want to review. Check All Contexts before assuming a task is missing. Compare the planned day in Tasks with the day shown here.',
      'Review the work estimate, priority and context before using Schedule. Use Recalculate Now to refresh the plan. Check the resulting blocks against fixed calendar commitments.',
      'Review unfinished work before choosing Carry Forward Unfinished. Mark a task Done only when the work itself is complete. Recalculating is not a guarantee that every deadline fits.',
    ], related:['setting.task_calendar.endTime','action.tasks.openToday','action.tasks.create','article.tasks', 'setting.task_calendar.panel', 'widget.next_task', 'widget.overdue'],
  },
  {
    id:'paper', title:'Add a page to the digital planner', category:'Modules', offline:true, destination:'module.digital_planner',
    aliases:['physical planner','journal page','bookmark','cover'],
    body:[
      'Open Physical Planner and check the current section using the side tabs. Use the page controls or bookmarks to find the place for a new page.',
      'Use Add Special / Custom Page, check the page type and choose Add Page. Duplicate creates another page from an existing one. Check the page you are editing before adding text or marks.',
      'If the page seems missing, go back to the same section and check adjacent pages. A planner page is separate from a dated Diary entry.',
    ], related:['article.periods','article.diary-save'],
  },
  {
    id:'people', title:'Separate contacts, household members and family access', category:'Modules', offline:true, destination:'action.people.create',
    aliases:['gift planner','contact','household member','fairness formula','birthday'],
    body:[
      'Open People & Gifts and use Add Person to save a contact. Use Caught Up Today after contacting them. Use Add Gift for an idea you want to remember.',
      'When removing a contact, read the choice about linked birthdays. Keep Birthdays unlinks them. The other choice can move linked birthdays to Trash as well.',
      'For shared household work, open Household Fairness and use Add Member. Check the formula assumptions and minutes behind the comparison. Adding a household member does not invite a server user.',
    ], related:['action.household.addMember','article.chore-create','article.occasions','article.sharing'],
  },
  {
    id:'assets', title:'Find stored items and record maintenance', category:'Modules', offline:true, destination:'action.home_assets.create',
    aliases:['home assets','storage bin','vehicle mileage','pet care','plant'],
    body:[
      'In Home, Pets & Bins, use Storage Bin Locator. Give the bin a distinctive name and include a location and recognizable item names. Save, then search for one of those items.',
      'For a vehicle, check the mileage and service note before saving the log. Review the vehicle and date before correcting an entry.',
      'Use a separate care card for a pet or plant. Recording care is separate from scheduling a reminder. Check the next date on any reminder you create.',
    ], related:['article.people','article.event'],
  },
  {
    id:'occasions', title:'Remember a birthday or count down to a date', category:'Modules', offline:true, destination:'action.events.create',
    aliases:['life events','anniversary','occasion','countdown'],
    body:[
      'For a birthday or anniversary, open Life Events → Occasions. Enter the name, month and day. Check that the calendar date exists before choosing Add.',
      'For a single target date, open Countdowns, enter a title and date and choose Add Countdown. Check the days remaining. A countdown to a date is separate from a timer that rings after a duration.',
    ], related:['action.countdown.create','article.event','article.time-tools', 'widget.countdowns'],
  },
  {
    id:'travel', title:'Prepare an itinerary and packing list', category:'Modules', offline:true, destination:'action.travel.createTrip',
    aliases:['travel','trip','party','hosting','packing'],
    body:[
      'Open Travel & Hosting, enter the trip details and check the dates before choosing Plan Trip. Select that trip to review the itinerary and packing list.',
      'Before leaving, check Print Offline Itinerary / Packing List. Review what is included before sharing a copy. Verify that any saved copy opens without a connection.',
      'For a gathering, use Create Party instead. Review the selected event before changing its details.',
    ], related:['article.occasions','article.people'],
  },
  {
    id:'wellness', title:'Review a wellness entry by date', category:'Modules', offline:true, destination:'module.health',
    aliases:['health','medication log','wellness check in','workout'],
    body:[
      'Open Health & Meds and check the profile and date. In Private Wellness Check-In, review the values before choosing Save Wellness Log. Check the saved entry before adding another.',
      'Use Add Med to record an item. Check existing log entries before recording an action. Timing and logs reflect what was entered in Planaday and cannot confirm what actually happened.',
      'Review access to the device and backups before storing sensitive details. Check the original records behind any trend.',
    ], related:['action.health.addMedication','article.profiles','article.backup'],
  },
  {
    id:'review-cards', title:'Study a card and schedule the next review', category:'Modules', offline:true, destination:'action.learning.createCard',
    aliases:['learning','flash cards','spaced repetition','review deck'],
    body:[
      'Open Spaced Review and enter a prompt and an answer. Choose Add Review Card and check that the card appears in the deck.',
      'Try the prompt before choosing Reveal Answer. Choose Again for one day, Good for three days or Easy for seven days. The choice affects the next review date.',
      'If a card leaves the current queue after a rating, check the next review date before adding it again.',
    ], related:['article.notes','article.shelf'],
  },
  {
    id:'shelf', title:'Track reading and hobby projects', category:'Modules', offline:true, destination:'module.media',
    aliases:['media shelf','books','movies','hobby tracker'],
    body:[
      'Open Media & Hobbies. In the shelf section, enter the title, check the media type and use Add. Select the existing entry when updating progress.',
      'For a project, use Add Project in Hobby Project Tracker. Check the project you selected before recording progress. Use Book Studio for writing a manuscript and Music for server playback.',
    ], related:['article.creative','article.music-connect'],
  },
  {
    id:'review', title:'Check a report against the underlying history', category:'Modules', offline:true, destination:'action.reports.open',
    aliases:['reports and analytics','history','insights','heatmap','export CSV','comparison period'],
    body:[
      'Open Reports & Analytics. Select a period and check both date ranges before comparing results. A partial current period can have fewer entries than the previous one.',
      'Open History & Reviews, narrow by type and search for the original entries. Clear the type filter if the result is unexpected. Use Save Review to keep your reflection.',
      'Use Insights & Heatmaps to compare activity across dates. Local results may be incomplete while another device has pending changes. Check the period and records before exporting a CSV or printing a report.',
    ], related:['module.history','module.insights','article.sync','article.music-stats'],
  },
  {
    id:'spaces', title:'Keep a checklist with its context', category:'Modules', offline:true, destination:'module.spaces',
    aliases:['custom space','ritual','context mode','checklist','calm layout'],
    body:[
      'In Custom Spaces, enter a name, review the scope and choose Create Space. Keep notes and checklist items with the space. Mark an item complete to keep its text, or use Remove checklist item to remove it.',
      'For a guided review, open Rituals & Contexts and choose a ritual. Check off its steps as you go.',
      'Context modes can change the theme, paper and energy settings together. Check your existing choices before switching. If the appearance changes unexpectedly, review Appearance and Performance.',
    ], variants:{phone:'Expand Context modes below the rituals to see the choices.'},
    related:['module.rituals','center.appearance','center.performance', 'setting.appearance.theme'],
  },
  {
    id:'tabs', title:'Add a widget to your own tab', category:'Layout customization', offline:true, destination:'center.navigation',
    aliases:['custom tabs','tab settings','new custom tab','launcher'],
    body:[
      'Open the sidebar and use New Custom Tab. Check Settings → Navigation if you need to review existing tabs. Open the intended tab before making changes.',
      'Choose Add Widget, select the kind of content and check its options before adding it. Use Tab Settings to adjust the tab. Check the result in both narrow and wide windows.',
      'Review the tab name before choosing Delete Tab. A custom tab is a page of widgets. The separate Custom and Minimalist presentations are not available in this version.',
    ], related:['module.custom_tab','article.widgets','article.layout-copy', 'setting.navigation.bottomBar'],
  },
  {
    id:'widgets', title:'Find a missing summary or shortcut', category:'Layout customization', offline:true, destination:'setting.quick_glance.panel',
    aliases:['widget','inspector','quick actions','tile','hidden card','layout placement'],
    body:[
      'Open Quick Glance and look for the card you expect, such as Next Important Task, Recommended Chore, Top Priority Goal or Active Timer. A card’s All, Goals or Timers button opens the full module. Then check the cards and actions under Settings → Module settings → Quick Glance. A filtered card and a hidden card have different causes.',
      'In Computer, check the inspector. In Game Menu, check the hub options and live summaries. The available widgets depend on the surface. Use Layout Explorer to compare placements.',
      'If a summary is empty, open its source module and check the date, profile and underlying records. Weather needs a connection for new readings. A narrow layout may move controls into a menu.',
    ], related:['setting.layout.computer','setting.layout.gameMenu','feature.layouts.responsivePlacement','feature.layouts.newComponentPolicy','feature.settings.individualPlacement', 'widget.clock', 'widget.weather', 'widget.reminder'],
  },
  {
    id:'alarm-pins', title:'Keep the next alarm visible', category:'Time Suite', offline:true, destination:'feature.alarms.pins',
    aliases:['time suite bar','alarm pin','upcoming alarm','back button','daylight saving','missed alarms'],
    body:[
      'Open the alarm and review its pin choices. Choose the Time Suite bar for an in-app reminder. Check the bar settings if it does not appear. Pin choices apply on this device.',
      'After a clock change, check the next scheduled local time. A time skipped by the spring change moves forward through the gap. A repeated hour produces a single ring for that occurrence.',
      'When an alarm rings, use Snooze or Dismiss. Back leaves the ringing dialog open. Check Missed alarms if the ring duration expired while you were away.',
    ], platforms:{android:'The separate notification pin needs Android notifications. Review lock-screen privacy before allowing the next ring to appear there.'},
    related:['action.time.pinnedAlarms','setting.time_suite.bar','feature.alarms.schedule.daylightSaving','feature.alarms.ringingRecovery','feature.alarms.ringing.backProtection', 'widget.next_alarm'],
  },
  {
    id:'music-player', title:'Play an album and check the queue', category:'Modules', offline:true, destination:'feature.music.transport',
    aliases:['now playing','play pause','next song','previous track','background playback','download album','shuffle'],
    body:[
      'In Music, select an album and choose Play Album for the album order or Shuffle for mixed order. Check the current track before using previous or next. Use pause to stop the current playback temporarily.',
      'To prepare for travel, connect to the music server and choose Download Album. Wait for the files to finish and check Offline. To use saved tracks without streaming, start from Offline and choose Play All Offline or Shuffle Offline.',
      'If playback stalls, try a known playable download. Check the active profile, queue and audio output before retrying. Do not remove working downloads to troubleshoot a server connection.',
    ], platforms:{android:'Check the system media controls and current output device if the app is in the background.',windows:'Check the current player and Windows mixer if the track advances without sound.',web:'Background tabs can be suspended. Return to the player to check its position.'},
    related:['action.music.playPause','action.music.next','action.music.previous','action.music.shuffle','action.music.search','article.music-counts', 'widget.now_playing'],
  },
];
