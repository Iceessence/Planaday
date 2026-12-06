// Prompt 2.4: registries name their icons; this resolves a name to its icon so data files stay free of components.
//
// The map is built on first use, not when the module loads. In the production bundle this file sits in the
// `studioShared` chunk while the icons are emitted into `appCore`, and the two chunks import each other: building the
// map at load time read the icons before `appCore` had initialised them and stopped the app from starting (the same
// circular-chunk TDZ class as 5.0.14). `npm run verify:bundle` guards it.

import React from 'react';
import {
  Accessibility, Activity, AlarmClock, Archive, Award, BarChart3, Bell, Book, BookOpen, Bookmark, Bot, Briefcase, Cake,
  Calculator, Calendar, CalendarDays, CalendarPlus, Camera, CheckSquare, ChefHat, Circle, Clock, Code, Columns3, Compass,
  Download, FilePlus, FileSpreadsheet, FileText, Film, Flame, FlaskConical, Folder, FolderKanban, FolderPlus, Gamepad2,
  Gauge, Gift, GraduationCap, Grid3x3, HardDrive, Heart, HeartHandshake, HelpCircle, Home, Hourglass, Info, Layers,
  LayoutDashboard, Lightbulb, Music, Navigation, Notebook, NotebookPen, Package, Palette, PenTool, PieChart, Plane, Play,
  Plug, Plus, Presentation, Receipt, RefreshCw, ScanLine, Search, Settings, Shield, ShoppingCart, Shuffle, SkipBack,
  SkipForward, SlidersHorizontal, Sparkles, Sun, Table, Target, Timer, Trash2, UserPlus, Users, Utensils, Wallet, Wrench, Zap,
  type LucideIcon,
} from 'lucide-react';

let icons: Record<string, LucideIcon> | null = null;

function iconMap(): Record<string, LucideIcon> {
  icons ??= {
    accessibility: Accessibility, activity: Activity, alarm: AlarmClock, archive: Archive, award: Award, 'bar-chart': BarChart3,
    bell: Bell, book: Book, 'book-open': BookOpen, bookmark: Bookmark, bot: Bot, briefcase: Briefcase, cake: Cake,
    calculator: Calculator, calendar: Calendar, 'calendar-days': CalendarDays, 'calendar-plus': CalendarPlus, camera: Camera,
    'check-square': CheckSquare, 'chef-hat': ChefHat, clock: Clock, code: Code, columns: Columns3, compass: Compass,
    download: Download, 'file-plus': FilePlus, 'file-spreadsheet': FileSpreadsheet, 'file-text': FileText, film: Film,
    flame: Flame, flask: FlaskConical, folder: Folder, 'folder-kanban': FolderKanban, 'folder-plus': FolderPlus,
    gamepad: Gamepad2, gauge: Gauge, gift: Gift, 'graduation-cap': GraduationCap, grid: Grid3x3, 'hard-drive': HardDrive,
    heart: Heart, 'heart-handshake': HeartHandshake, help: HelpCircle, 'help-circle': HelpCircle, home: Home,
    hourglass: Hourglass, info: Info, layers: Layers, 'layout-dashboard': LayoutDashboard, lightbulb: Lightbulb, music: Music,
    navigation: Navigation, notebook: Notebook, 'notebook-pen': NotebookPen, package: Package, palette: Palette, pen: PenTool,
    'pie-chart': PieChart, plane: Plane, play: Play, plug: Plug, plus: Plus, presentation: Presentation, receipt: Receipt,
    refresh: RefreshCw, scan: ScanLine, search: Search, settings: Settings, shield: Shield, 'shopping-cart': ShoppingCart,
    shuffle: Shuffle, 'skip-back': SkipBack, 'skip-forward': SkipForward, sliders: SlidersHorizontal, sparkles: Sparkles,
    sun: Sun, table: Table, target: Target, timer: Timer, trash: Trash2, 'user-plus': UserPlus, users: Users,
    utensils: Utensils, wallet: Wallet, wrench: Wrench, zap: Zap,
  };
  return icons;
}

export function hasRegistryIcon(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(iconMap(), name);
}

export const RegistryIcon: React.FC<{ name: string; size?: number; className?: string }> = ({ name, size = 18, className }) => {
  const Icon = (hasRegistryIcon(name) ? iconMap()[name] : undefined) ?? Circle;
  return <Icon size={size} className={className} aria-hidden="true" />;
};
