import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AppProvider, useApp } from './core/AppContext';
import { parseSettingsHash } from './core/settingsCategories';
import { AppRecoveryBoundary, ModuleBoundary, ShellPartBoundary, type ModuleRecoveryActions } from './components/Common/ErrorBoundaries';
import type { NavView } from './core/types';
import { needsReauthentication } from './core/credentialStore';
import { db } from './core/db';
import { Sidebar } from './components/Shell/Sidebar';
import { TopBar } from './components/Shell/TopBar';
import { MiniBar } from './components/Shell/MiniBar';
import { MusicMiniPlayer, NowPlayingPortal } from './components/Shell/MusicMiniPlayer';
import { MobileNav } from './components/Shell/MobileNav';
import { ToastStack } from './components/Common/ToastStack';
import { GlobalAlarmRingModal } from './components/Common/GlobalAlarmRingModal';
import { QuickCaptureDialog } from './components/Common/QuickCaptureDialog';
import { GlobalSearchDialog } from './components/Common/GlobalSearchDialog';
import { CommandPalette } from './components/Common/CommandPalette';
import { OnboardingModal } from './components/Settings/OnboardingModal';
import { RecordInspector } from './components/Common/RecordInspector';
import { ModuleStage } from './components/Common/PhoneLayout';
import { parseViewHash } from './core/phoneModeMatrix';
const TodaySpread = lazy(() => import('./modules/plan/TodaySpread').then((m) => ({ default: m.TodaySpread })));
import { ZenSheetOverlay } from './modules/time/ZenSheetOverlay';
const DecorCanvasOverlay = lazy(() => import('./components/Decor/DecorCanvas').then((m) => ({ default: m.DecorCanvasOverlay })));

// On-demand lazy chunks for ALL non-initial views & studios (v4.2.0 §2 cold-start optimization)
const SettingsCenter = lazy(() => import('./components/Settings/center/SettingsCenter').then((m) => ({ default: m.SettingsCenter })));
const TrashView = lazy(() => import('./components/Settings/TrashView').then((m) => ({ default: m.TrashView })));
const HomeDashboard = lazy(() => import('./modules/plan/HomeDashboard').then((m) => ({ default: m.HomeDashboard })));
const QuickGlanceView = lazy(() => import('./modules/plan/QuickGlanceView').then((m) => ({ default: m.QuickGlanceView })));
const FlowCalendarView = lazy(() => import('./modules/plan/FlowCalendarView').then((m) => ({ default: m.FlowCalendarView })));
const TaskCalendarView = lazy(() => import('./modules/plan/TaskCalendarView').then((m) => ({ default: m.TaskCalendarView })));
const PeriodPlannerView = lazy(() => import('./modules/plan/PeriodPlannerView').then((m) => ({ default: m.PeriodPlannerView })));
const TasksView = lazy(() => import('./modules/plan/TasksView').then((m) => ({ default: m.TasksView })));
const ChoresView = lazy(() => import('./modules/plan/ChoresView').then((m) => ({ default: m.ChoresView })));
const GoalsHabitsView = lazy(() => import('./modules/plan/GoalsHabitsView').then((m) => ({ default: m.GoalsHabitsView })));
const NotesView = lazy(() => import('./modules/mind/NotesView').then((m) => ({ default: m.NotesView })));
const ThoughtInboxView = lazy(() => import('./modules/mind/ThoughtInboxView').then((m) => ({ default: m.ThoughtInboxView })));
const DiaryView = lazy(() => import('./modules/mind/DiaryView').then((m) => ({ default: m.DiaryView })));
const LifeEventsView = lazy(() => import('./modules/mind/LifeEventsView').then((m) => ({ default: m.LifeEventsView })));
const TimeSuiteView = lazy(() => import('./modules/time/TimeSuiteView').then((m) => ({ default: m.TimeSuiteView })));
const RecipesView = lazy(() => import('./modules/kitchen/RecipesView').then((m) => ({ default: m.RecipesView })));
const PantryView = lazy(() => import('./modules/kitchen/PantryView').then((m) => ({ default: m.PantryView })));
const MealsView = lazy(() => import('./modules/kitchen/MealsView').then((m) => ({ default: m.MealsView })));
const GroceryView = lazy(() => import('./modules/kitchen/GroceryView').then((m) => ({ default: m.GroceryView })));
const ReceiptsView = lazy(() => import('./modules/kitchen/ReceiptsView').then((m) => ({ default: m.ReceiptsView })));
const HouseholdHealthView = lazy(() => import('./modules/life/HouseholdHealthView').then((m) => ({ default: m.HouseholdHealthView })));
const FinanceView = lazy(() => import('./modules/life/FinanceView').then((m) => ({ default: m.FinanceView })));
const LearningMediaView = lazy(() => import('./modules/life/LearningMediaView').then((m) => ({ default: m.LearningMediaView })));
const TravelPeopleHomeView = lazy(() => import('./modules/life/TravelPeopleHomeView').then((m) => ({ default: m.TravelPeopleHomeView })));
const StudioExtrasView = lazy(() => import('./modules/life/StudioExtrasView').then((m) => ({ default: m.StudioExtrasView })));
const HistoryView = lazy(() => import('./modules/life/HistoryView').then((m) => ({ default: m.HistoryView })));
const AllInOneView = lazy(() => import('./modules/life/AllInOneView').then((m) => ({ default: m.AllInOneView })));
const GuideView = lazy(() => import('./modules/life/GuideView').then((m) => ({ default: m.GuideView })));
const CustomTabView = lazy(() => import('./modules/life/CustomTabView').then((m) => ({ default: m.CustomTabView })));
const DigitalPlannerView = lazy(() => import('./modules/planner/DigitalPlannerView').then((m) => ({ default: m.DigitalPlannerView })));
const LabWorkspaceView = lazy(() => import('./modules/lab/LabWorkspaceView').then((m) => ({ default: m.LabWorkspaceView })));
const ReportsView = lazy(() => import('./modules/life/ReportsView').then((m) => ({ default: m.ReportsView })));
const CalculatorView = lazy(() => import('./modules/studio/CalculatorView').then((m) => ({ default: m.CalculatorView })));
const SpreadsheetView = lazy(() => import('./modules/studio/SpreadsheetView').then((m) => ({ default: m.SpreadsheetView })));
const PresentationView = lazy(() => import('./modules/studio/PresentationView').then((m) => ({ default: m.PresentationView })));
const ProjectsView = lazy(() => import('./modules/creative/ProjectsView').then((m) => ({ default: m.ProjectsView })));
const GameDevView = lazy(() => import('./modules/creative/GameDevView').then((m) => ({ default: m.GameDevView })));
const BookStudioView = lazy(() => import('./modules/creative/BookStudioView').then((m) => ({ default: m.BookStudioView })));
const KanbanView = lazy(() => import('./modules/studio/KanbanView').then((m) => ({ default: m.KanbanView })));
const WhiteboardView = lazy(() => import('./modules/studio/WhiteboardView').then((m) => ({ default: m.WhiteboardView })));
const CodeStudioView = lazy(() => import('./modules/studio/CodeStudioView').then((m) => ({ default: m.CodeStudioView })));
const PhotoStudioView = lazy(() => import('./modules/studio/PhotoStudioView').then((m) => ({ default: m.PhotoStudioView })));
const DocumentScannerView = lazy(() => import('./modules/studio/DocumentScannerView').then((m) => ({ default: m.DocumentScannerView })));
const PdfStudioView = lazy(() => import('./modules/studio/PdfStudioView').then((m) => ({ default: m.PdfStudioView })));
const FileManagerView = lazy(() => import('./modules/studio/FileManagerView').then((m) => ({ default: m.FileManagerView })));
const SharedHubView = lazy(() => import('./modules/plan/SharedHubView').then((m) => ({ default: m.SharedHubView })));
const SmartHomeView = lazy(() => import('./modules/smarthome/SmartHomeView').then((m) => ({ default: m.SmartHomeView })));
const AutomationsView = lazy(() => import('./modules/automations/AutomationsView').then((m) => ({ default: m.AutomationsView })));
const AiAssistantView = lazy(() => import('./modules/ai/AiAssistantView').then((m) => ({ default: m.AiAssistantView })));
const MusicView = lazy(() => import('./modules/music/MusicView').then((m) => ({ default: m.MusicView })));
const SoftwareUpdateBootstrap = lazy(() => import('./components/Settings/SoftwareUpdateBootstrap'));

// Prompt 2.0 (KI-114-2): Settings tabs reachable from recovery notices, even when the failing view is Settings itself.
type RecoverySettingsTab = 'sync' | 'export' | 'updates';
function openSettingsTab(activeView: NavView, setActiveView: (view: NavView) => void, tab: RecoverySettingsTab) {
  if (activeView === 'settings') {
    window.dispatchEvent(new CustomEvent('planaday:open-settings-tab', { detail: tab }));
    return;
  }
  try { window.sessionStorage?.setItem('planaday.pending-settings-tab', tab); } catch { /* session storage is optional */ }
  setActiveView('settings');
}

const moduleLabel = (view: NavView) => {
  const text = String(view).replace(/_/g, ' ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
};

/** Shown in place of the sidebar or mobile navigation if either fails, so moving around is still possible. */
const RecoveryNav: React.FC = () => {
  const { activeView, setActiveView } = useApp();
  return (
    <nav className="dp-card dp-row" aria-label="Recovery navigation" data-testid="recovery-nav" style={{ gap: 6, flexWrap: 'wrap', margin: 8, alignSelf: 'start' }}>
      <span className="dp-muted">The menu could not be shown.</span>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('home')}>Home</button>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('today')}>Today</button>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>Settings</button>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => window.location.reload()}>Reload app</button>
    </nav>
  );
};

const Part: React.FC<React.PropsWithChildren<{ area: string; fallback?: React.ReactNode }>> = ({ area, fallback = null, children }) => (
  <ShellPartBoundary area={area} fallback={fallback}>{children}</ShellPartBoundary>
);
const ActiveWorkspaceStage: React.FC = () => {
  const { activeView, activeCustomTabId } = useApp();

  if (activeView === 'all_in_one') return <AllInOneView />;
  if (activeView === 'guide') return <GuideView />;
  if (activeView === 'custom_tab') return <CustomTabView tabId={activeCustomTabId} />;
  if (activeView === 'settings') return <SettingsCenter />;
  if (activeView === 'trash') return <TrashView />;
  if (activeView === 'home') return <HomeDashboard />;
  if (activeView === 'quick_glance') return <QuickGlanceView />;
  if (activeView === 'today') return <TodaySpread renderDecorOverlay={(k) => <Suspense fallback={null}><DecorCanvasOverlay spreadKey={k} /></Suspense>} />;
  if (activeView === 'digital_planner') return <DigitalPlannerView />;
  if (activeView === 'calendar') return <FlowCalendarView />;
  if (activeView === 'task_calendar') return <TaskCalendarView />;
  if (activeView === 'planner') return <PeriodPlannerView />;
  if (activeView === 'tasks') return <TasksView />;
  if (activeView === 'chores') return <ChoresView />;
  if (activeView === 'history') return <HistoryView />;
  if (activeView === 'reports') return <ReportsView />;
  if (activeView === 'lab') return <LabWorkspaceView />;
  if (activeView === 'calculator') return <CalculatorView />;
  if (activeView === 'spreadsheets') return <SpreadsheetView />;
  if (activeView === 'presentations') return <PresentationView />;
  if (activeView === 'projects') return <ProjectsView />;
  if (activeView === 'game_dev') return <GameDevView />;
  if (activeView === 'book_writing') return <BookStudioView />;
  if (activeView === 'kanban') return <KanbanView />;
  if (activeView === 'whiteboard') return <WhiteboardView />;
  if (activeView === 'code_studio') return <CodeStudioView />;
  if (activeView === 'photo_studio') return <PhotoStudioView />;
  if (activeView === 'scanner') return <DocumentScannerView />;
  if (activeView === 'pdf_studio') return <PdfStudioView />;
  if (activeView === 'files') return <FileManagerView />;
  if (activeView === 'goals') return <GoalsHabitsView mode="goals" />;
  if (activeView === 'habits') return <GoalsHabitsView mode="habits" />;
  if (activeView === 'notes') return <NotesView />;
  if (activeView === 'thoughts') return <ThoughtInboxView />;
  if (activeView === 'diary') return <DiaryView />;
  if (activeView === 'events') return <LifeEventsView initialTab="occasions" />;
  if (activeView === 'countdown') return <LifeEventsView initialTab="countdowns" />;
  if (activeView === 'clock') return <TimeSuiteView initialTab="clock" />;
  if (activeView === 'alarms') return <TimeSuiteView initialTab="alarms" />;
  if (activeView === 'timers') return <TimeSuiteView initialTab="timers" />;
  if (activeView === 'stopwatch') return <TimeSuiteView initialTab="stopwatch" />;
  if (activeView === 'recipes') return <RecipesView />;
  if (activeView === 'pantry') return <PantryView />;
  if (activeView === 'meals') return <MealsView />;
  if (activeView === 'shopping') return <GroceryView />;
  if (activeView === 'receipts') return <ReceiptsView />;
  if (activeView === 'household') return <HouseholdHealthView mode="household" />;
  if (activeView === 'health') return <HouseholdHealthView mode="health" />;
  if (activeView === 'finance') return <FinanceView />;
  if (activeView === 'learning') return <LearningMediaView mode="learning" />;
  if (activeView === 'media') return <LearningMediaView mode="media" />;
  if (activeView === 'travel') return <TravelPeopleHomeView mode="travel" />;
  if (activeView === 'people') return <TravelPeopleHomeView mode="people" />;
  if (activeView === 'home_assets') return <TravelPeopleHomeView mode="home_assets" />;
  if (activeView === 'spaces') return <StudioExtrasView mode="spaces" />;
  if (activeView === 'rituals') return <StudioExtrasView mode="rituals" />;
  if (activeView === 'insights') return <StudioExtrasView mode="insights" />;
  if (activeView === 'automations') return <AutomationsView />;
  if (activeView === 'shared') return <SharedHubView />;
  if (activeView === 'smart_home') return <SmartHomeView />;
  if (activeView === 'ai_assistant') return <AiAssistantView />;
  if (activeView === 'music') return <MusicView />;

  return <TodaySpread renderDecorOverlay={(k) => <Suspense fallback={null}><DecorCanvasOverlay spreadKey={k} /></Suspense>} />;
};

const ShellFrame: React.FC = () => {
  const { ready, storageHealth, openConflicts, setActiveView, activeView, activeCustomTabId, devicePrefs, patchDevicePrefs, settings, recordsNeedingRepair } = useApp();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(Boolean(devicePrefs.sidebarCollapsed));
  const sidebarWidthPx = Math.max(210, Math.min(340, devicePrefs.sidebarWidthPx ?? 248));
  const heldAlarmChanges = useLiveQuery(() => db.outbox.filter(op => Boolean(op.alarmRecovery)).count(), [], 0);
  useEffect(() => {
    const syncSettingsHash = () => {
      if (parseSettingsHash(window.location.hash).isSettings) {
        setActiveView('settings');
        return;
      }
      // Prompt 2.2 (NAV-02): `#view/<id>` opens any registered destination directly (deep links and Phone Mode checks).
      const view = parseViewHash(window.location.hash);
      if (view) setActiveView(view);
    };
    syncSettingsHash();
    window.addEventListener('hashchange', syncSettingsHash);
    return () => window.removeEventListener('hashchange', syncSettingsHash);
  }, [setActiveView]);
  const moduleActions: ModuleRecoveryActions = {
    goHome: () => setActiveView(activeView === 'home' ? 'today' : 'home'),
    homeLabel: activeView === 'home' ? 'Go to Today' : 'Go to Home',
    openSettingsTab: (tab) => openSettingsTab(activeView, setActiveView, tab),
    recordsNeedingRepair: recordsNeedingRepair.length,
  };

  if (!ready) {
    return (
      <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
        <div className="dp-card">Opening Planaday workspace…</div>
      </div>
    );
  }

  return (
    <div
      className={`dp-app ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}
      style={{ ['--dp-sidebar-width' as string]: `${sidebarWidthPx}px` }}
    >
      <a href="#dp-main-content" className="dp-skip-link visually-hidden">
        Skip to main content
      </a>
      <Part area="Sidebar" fallback={<RecoveryNav />}>
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => {
            const next = !sidebarCollapsed;
            setSidebarCollapsed(next);
            void patchDevicePrefs({ sidebarCollapsed: next });
          }}
        />
      </Part>
      <div className="dp-main-col">
        <Part area="Top bar"><TopBar /></Part>
        <Part area="Music player"><MusicMiniPlayer slot="topbar" /></Part>
        <Part area="Mini bar"><MiniBar /></Part>

        {recordsNeedingRepair.length > 0 && (
          <div className="dp-banner" role="alert" data-testid="damaged-items-banner">
            <span>
              {recordsNeedingRepair.length} item(s) could not be shown because their stored data is damaged. They are kept safely apart and were not deleted.
            </span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>
              Review
            </button>
          </div>
        )}

        {heldAlarmChanges > 0 && (
          <div className="dp-banner" role="alert" data-testid="held-alarms-banner">
            <span>
              {heldAlarmChanges} restored alarm change(s) are held for your decision. Nothing was switched on or sent.
            </span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>
              Review
            </button>
          </div>
        )}

        {storageHealth?.isNearFull && (
          <div className="dp-banner danger" role="alert">
            <span>
              Storage space is nearly full ({storageHealth.percentUsed.toFixed(1)}% used). Export a ZIP backup or empty Trash to free space.
            </span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('settings')}>
              Manage Storage
            </button>
          </div>
        )}

        {settings?.signedInUserId && needsReauthentication(db.name) && !settings.syncAuthToken && (
          <div className="dp-banner" role="alert">
            <span>
              Sign in again to resume sync. This device could not read its saved sign-in (for example after moving to a new phone). Your planner data and settings are safe here.
            </span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('settings')}>
              Sign in
            </button>
          </div>
        )}

        {openConflicts.length > 0 && (
          <div className="dp-banner" role="alert">
            <span>
              {openConflicts.length} offline sync conflict(s) preserved safely — review side-by-side merge.
            </span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>
              Resolve Conflicts
            </button>
          </div>
        )}

        <main id="dp-main-content" tabIndex={-1} className="dp-content">
          <ModuleBoundary key={`${activeView}:${activeCustomTabId ?? ''}`} area={`View: ${activeView}`} moduleLabel={moduleLabel(activeView)} actions={moduleActions}>
            <Suspense fallback={<div className="dp-card" role="status" style={{ padding: '1.5rem' }}>Loading Planaday studio…</div>}>
              <ModuleStage view={activeView}><ActiveWorkspaceStage /></ModuleStage>
            </Suspense>
          </ModuleBoundary>
        </main>
        <Part area="Music player"><MusicMiniPlayer slot="bottom" /></Part>
      </div>

      <Part area="Mobile navigation" fallback={<RecoveryNav />}><MobileNav /></Part>
      <Part area="Now playing"><NowPlayingPortal /></Part>
      <Part area="Quick capture"><QuickCaptureDialog /></Part>
      <Part area="Search"><GlobalSearchDialog /></Part>
      <Part area="Command palette"><CommandPalette /></Part>
      <Part area="Software updates"><Suspense fallback={null}><SoftwareUpdateBootstrap /></Suspense></Part>
      <Part area="Item inspector"><RecordInspector /></Part>
      <Part area="Onboarding"><OnboardingModal /></Part>
      <Part area="Notifications"><ToastStack /></Part>
      <Part area="Alarm ringing"><GlobalAlarmRingModal /></Part>
      <Part area="Zen sheet"><ZenSheetOverlay /></Part>
    </div>
  );
};

// Prompt 2.0 (KI-114-2): the recovery boundary sits above the app state provider, so even a failure while the planner
// state loads leaves a screen with a backup download and a damaged-item check instead of a blank window.
export const App: React.FC = () => (
  <AppRecoveryBoundary>
    <AppProvider>
      <ShellFrame />
    </AppProvider>
  </AppRecoveryBoundary>
);

export default App;
