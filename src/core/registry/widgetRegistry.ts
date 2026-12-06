// Prompt 2.4 (UX-24-C3): widgets with stable IDs and the metadata the Computer inspector, the Game Menu hub, Quick
// Glance, Home and the future Custom editor (Prompt 2.6) share.
//
// Widget IDs keep the values already stored in settings (quickGlanceWidgets, homeWidgets, todayLeftWidgets…), so no
// stored choice changes meaning.

import type { LayoutModuleId } from '../layout/layoutModules';

export type WidgetHost = 'quick_glance' | 'home' | 'today' | 'computer_inspector' | 'game_menu' | 'custom';

export interface WidgetDefinition {
  id: string;
  module: LayoutModuleId;
  label: string;
  description: string;
  /** Records or services the widget reads. */
  data: readonly string[];
  hosts: readonly WidgetHost[];
  size: { min: [number, number]; max: [number, number]; default: [number, number] };
  resizable: boolean;
  refresh: 'live' | 'minute' | 'on-change' | 'manual';
  offline: boolean;
  /** A service the widget needs; without it the widget shows its unavailable state. */
  needs?: 'weather' | 'home_assistant' | 'music_server';
  emptyState: string;
  unavailableState?: string;
}

const w = (
  id: string, module: LayoutModuleId, label: string, description: string, data: string[], hosts: WidgetHost[],
  refresh: WidgetDefinition['refresh'], emptyState: string, extra: Partial<WidgetDefinition> = {},
): WidgetDefinition => ({
  id, module, label, description, data, hosts, refresh, emptyState, offline: true, resizable: true,
  size: { min: [1, 1], max: [4, 3], default: [2, 1] }, ...extra,
});

export const WIDGET_REGISTRY: readonly WidgetDefinition[] = [
  w('agenda', 'today', 'Today’s agenda', 'Events and tasks scheduled for today, in time order.', ['events', 'tasks'], ['computer_inspector', 'game_menu', 'home', 'custom'], 'minute', 'Nothing scheduled today.'),
  w('next_event', 'calendar', 'Next event', 'The next event on your calendars.', ['events'], ['quick_glance', 'computer_inspector', 'game_menu', 'custom'], 'minute', 'No upcoming events.'),
  w('next_task', 'tasks', 'Next task', 'The most important open task.', ['tasks'], ['quick_glance', 'computer_inspector', 'game_menu', 'custom'], 'on-change', 'No open tasks.'),
  w('due_chores', 'chores', 'Due chores', 'Chores due now, by room.', ['chores'], ['computer_inspector', 'game_menu', 'custom'], 'on-change', 'No chores due.'),
  w('recommended_chore', 'chores', 'Recommended chore', 'The chore that most needs doing.', ['chores'], ['quick_glance', 'custom'], 'on-change', 'No chores due.'),
  w('active_timer', 'time_suite', 'Running timers', 'Timers that are counting down.', ['timers'], ['quick_glance', 'computer_inspector', 'game_menu', 'custom'], 'live', 'No timers running.'),
  w('next_alarm', 'time_suite', 'Next alarm', 'When the next alarm rings.', ['alarms'], ['computer_inspector', 'game_menu', 'custom'], 'minute', 'No alarms set.'),
  w('now_playing', 'music', 'Now playing', 'The current track with play and pause.', ['music queue'], ['computer_inspector', 'game_menu', 'custom'], 'live', 'Nothing playing.', { needs: 'music_server', unavailableState: 'Connect a music server in Settings → Module settings → Music.' }),
  w('clock', 'time_suite', 'Clock', 'The time in your chosen clock face.', [], ['quick_glance', 'custom'], 'live', ''),
  w('weather', 'today', 'Weather', 'Current weather for your location.', ['weather'], ['quick_glance', 'custom'], 'manual', 'Weather is off.', { needs: 'weather', offline: false, unavailableState: 'Turn on weather in Today’s settings.' }),
  w('top_goal', 'goals', 'Top goal', 'Progress on your leading goal.', ['goals'], ['quick_glance', 'custom'], 'on-change', 'No goals yet.'),
  w('reminder', 'tasks', 'Reminder', 'Your next reminder.', ['reminders'], ['quick_glance', 'custom'], 'minute', 'No reminders.'),
  w('kpis', 'home', 'Day summary', 'Tasks done, focus time and streaks.', ['tasks', 'habits', 'focus'], ['home', 'custom'], 'on-change', ''),
  w('upcoming', 'home', 'Upcoming', 'What is coming in the next days.', ['events', 'tasks'], ['home', 'custom'], 'minute', 'Nothing coming up.'),
  w('timers', 'home', 'Timers', 'Running timers.', ['timers'], ['home', 'custom'], 'live', 'No timers running.'),
  w('countdowns', 'countdown', 'Countdowns', 'Days left to your countdowns.', ['countdowns'], ['home', 'custom'], 'minute', 'No countdowns.'),
  w('meals', 'meals', 'Meals', 'Today’s planned meals.', ['meals'], ['home', 'custom'], 'on-change', 'No meals planned.'),
  w('overdue', 'tasks', 'Overdue', 'Tasks past their date.', ['tasks'], ['home', 'custom'], 'on-change', 'Nothing overdue.'),
  w('pantry_alerts', 'pantry', 'Pantry alerts', 'Items running low or expiring.', ['pantry'], ['home', 'custom'], 'on-change', 'Pantry is fine.'),
];

const BY_ID = new Map(WIDGET_REGISTRY.map(widget => [widget.id, widget]));

export function widgetDefinition(id: string): WidgetDefinition | undefined {
  return BY_ID.get(id);
}

export function widgetsForHost(host: WidgetHost): WidgetDefinition[] {
  return WIDGET_REGISTRY.filter(widget => widget.hosts.includes(host));
}
