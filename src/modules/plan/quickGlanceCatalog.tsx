// Prompt 2.4: what Quick Glance can show, shared by Quick Glance and its settings page.

import React from 'react';
import { Timer, Play, FileText, CheckSquare, Sparkles, Utensils, Flame, Calendar, Camera } from 'lucide-react';
import type { ClockDesignId, ClockVisualConfig } from '../../core/types';

export const ALL_WIDGETS = [
  { id: 'clock', label: 'Clock & Date' },
  { id: 'weather', label: 'Current Weather' },
  { id: 'next_event', label: 'Next Calendar Event' },
  { id: 'recommended_chore', label: '1 Recommended Chore' },
  { id: 'top_goal', label: 'Top Daily Goal' },
  { id: 'next_task', label: 'Next Important Task' },
  { id: 'active_timer', label: 'Active Timer' },
  { id: 'reminder', label: 'Relevant Reminder' },
  { id: 'smart_home', label: 'Smart Home Controls' },
];

export const ALL_ACTIONS = [
  { id: 'timer', label: 'Start Timer', icon: <Timer size={14} /> },
  { id: 'stopwatch', label: 'Stopwatch', icon: <Play size={14} /> },
  { id: 'note', label: 'Take Note', icon: <FileText size={14} /> },
  { id: 'task', label: 'Add Task', icon: <CheckSquare size={14} /> },
  { id: 'chore', label: 'Add Chore', icon: <Sparkles size={14} /> },
  { id: 'meal', label: 'Record Meal', icon: <Utensils size={14} /> },
  { id: 'diary', label: 'Diary Entry', icon: <Flame size={14} /> },
  { id: 'event', label: 'New Event', icon: <Calendar size={14} /> },
  { id: 'photo', label: 'Add Photo', icon: <Camera size={14} /> },
];

export const DEFAULT_CLOCK_CONFIG: ClockVisualConfig = {
  design: 'analog_traditional' as ClockDesignId,
  showSeconds: true,
  sizePx: 140,
  accentColor: '#a97434',
  bgColor: '#fcf9f2',
  borderStyle: 'solid',
  numberStyle: 'arabic',
};
