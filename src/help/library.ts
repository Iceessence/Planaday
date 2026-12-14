// Public strings and registry identities only. No records, preference values, executable links or network sources.
import { moreTopics } from './moreTopics';
import { workspaces } from './workspaces';
import { everyday } from './everyday';
import { instructions } from './instructions';
import { settingReference } from './settingReference';
import { modules } from './modules';
import { PLANADAY_RELEASE } from '../core/releaseInfo';
import { PLANADAY_CHANGELOG } from '../data/changelog';
import { LAYOUT_MODULES, layoutModuleForView, layoutModule, type LayoutModuleId } from '../core/layout/layoutModules';
import { FEATURE_DIGEST } from '../core/layout/featureDigest.generated';
import { featureAccess } from '../core/layout/featureAccess';
import { ACTION_REGISTRY, actionAvailability } from '../core/registry/actionRegistry';
import { SETTINGS_REGISTRY } from '../core/registry/settingsRegistry';
import { CENTER_CATEGORIES, buildCenterHash, parseCenterHash, type CenterTarget } from '../core/registry/settingsCenterCategories';
import { WIDGET_REGISTRY } from '../core/registry/widgetRegistry';
import { selectablePresentationModes, type PresentationModeId } from '../core/presentationMode';
import { PLACEMENTS, type ModuleCustomization, type NewComponentPolicy } from '../core/layout/layoutPrefs';
import { surfaceElement, isElementVisible, elementPlacement } from '../core/registry/moduleSurfaces';
import { capabilityForPresentation } from '../core/presentationMode';
import { ADVANCED_FEATURE_CATALOG, isViewVisibleInInterfaceMode } from '../core/interfaceMode';
import { guideAliases } from '../modules/life/GuideView';
import type { AppSettings, NavView } from '../core/types';

export const version = PLANADAY_RELEASE.version;
export const modes = selectablePresentationModes();
type Platform = 'android' | 'windows' | 'web';
export type Destination = { view: NavView; center?: CenterTarget };
export type State = 'Available' | 'Hidden' | 'Disabled' | 'Permission required' | 'Platform restricted' | 'Planned' | 'Partial' | 'Unsupported' | 'Unavailable';
export interface Environment {
  settings: AppSettings;
  platform: Platform;
  online: boolean;
  preview: boolean;
  mode: (module: LayoutModuleId) => PresentationModeId;
  // The host owns workspace, device and record policy. Navigation is always checked again on activation.
  permits: (target: Destination, id: string, permissions: readonly string[]) => boolean;
  hidden?: (id: string, view: NavView) => boolean;
}
export const categories = [
  'Getting started', 'Overview', 'Modules', 'Feature Explorer', 'Presentation modes', 'Layout customization',
  'Settings', 'Accounts and profiles', 'Workspaces and families', 'Notifications', 'Time Suite', 'Offline',
  'Synchronization', 'Connections', 'Import and export', 'Backup and restore', 'Privacy and security',
  'Accessibility', 'Shortcuts', 'Troubleshooting', 'Updates', 'Release notes', 'FAQ', 'Glossary', 'Diagnostics',
] as const;
type Category = typeof categories[number];
export interface Article {
  /** Whether the described task works locally. Reading the article always works offline. */
  offline: boolean;
  id: string;
  title: string;
  category: Category;
  body: readonly string[];
  destination: string;
  aliases?: readonly string[];
  related?: readonly string[];
  platforms?: Partial<Record<Platform, string>>;
  variants?: Partial<Record<PresentationModeId, string>>;
  translation?: Record<string, { title: string; body: readonly string[]; aliases?: readonly string[] }>;
  // Namespaced metadata only. Never a route or a permission grant.
  facets?: readonly string[];
}
export const articles: readonly Article[] = [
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
    body: ['Open Settings → Software updates to compare the installed version with the verified release. Checking for a newer release needs a connection.', 'Read the bundled release notes offline in Guide & Help.'], related: ['release.' + version, 'action.guide.open','article.update-options', 'feature.updates.verificationStatus'] },
  ...instructions,
  ...everyday,
  ...workspaces,
  ...moreTopics,
  ...modules,
];

function validText(x: unknown): x is string {
  return typeof x === 'string' && !!x.trim() && x.length <= 4000 && !/[<>\u0000-\u0008]|(?:javascript|data|file|https?):/i.test(x);
}
function texts(list: unknown, required = false) {
  return Array.isArray(list) && (!required || list.length > 0) && list.every(validText);
}
export function validateContent(input: readonly Article[], targets: ReadonlySet<string>) {
  const keys = new Set(targets);
  for (const row of input) {
    const id = 'article.' + row?.id;
    if (!row || !/^[a-z][a-z0-9-]*$/.test(row.id) || keys.has(id) || !validText(row.title) ||
        typeof row.offline !== 'boolean' || !categories.includes(row.category) || !texts(row.body, true) || !targets.has(row.destination) ||
        Object.keys(row).some(k => !['id','offline','title','category','body','destination','aliases','related','platforms','variants','translation','facets'].includes(k))) {
      throw new Error('Invalid Help content or destination: ' + id);
    }
    for (const list of [row.aliases, row.related, row.facets]) if (list !== undefined && !texts(list)) throw new Error('Invalid list ' + id);
    for (const [key, text] of Object.entries(row.variants ?? {})) {
      if (!modes.some(m => m.id === key) || !validText(text)) throw new Error('Invalid layout ' + id);
    }
    for (const [key, text] of Object.entries(row.platforms ?? {})) {
      if (!['android','windows','web'].includes(key) || !validText(text)) throw new Error('Invalid platform ' + id);
    }
    for (const [language, translation] of Object.entries(row.translation ?? {})) {
      if (!/^[a-z]{2}(-[a-z]{2})?$/.test(language) || !validText(translation.title) || !texts(translation.body,true) ||
          (translation.aliases && !texts(translation.aliases))) throw new Error('Invalid translation ' + id);
    }
    keys.add(id);
  }
  for (const row of input) for (const id of row.related ?? []) if (!keys.has(id) || id === 'article.' + row.id) throw new Error('Broken Help link ' + id);
}

export type Entry = {
  id: string; title: string; category: Category; body: readonly string[]; module: LayoutModuleId;
  target: Destination; aliases?: readonly string[]; related?: readonly string[];
  introduced?: string; modified?: string; offline?: boolean; restricted?: boolean;
  article?: Article; feature?: typeof FEATURE_DIGEST[number]; setting?: typeof SETTINGS_REGISTRY[number];
  action?: typeof ACTION_REGISTRY[number]; widget?: typeof WIDGET_REGISTRY[number]; language?: string;
};
const settingsFeatures: Readonly<Record<string, CenterTarget['category']>> = {
  'layouts.moduleOverride':'module_customization', 'layouts.profiles':'layout_profiles',
  'layouts.featureFinder':'layout_explorer', 'layouts.migrationProtection':'layout_history',
  'layouts.newComponentPolicy':'module_customization','layouts.responsivePlacement':'module_customization',
  'settings.individualPlacement':'module_customization','actions.safeExecution':'module_customization',
  'updates.verificationStatus':'updates','updates.networkRestriction':'updates','updates.automaticInstall':'updates',
  'sync.outbox':'offline','backup.restore':'backups',
};
export function buildLibrary(locale = 'en', content = articles) {
  if (PLANADAY_CHANGELOG[0].version!==version) throw new Error('Release notes do not match this installation.');
  const entries = new Map<string, Entry>();
  function add(entry: Entry) {
    if (entries.has(entry.id) || !LAYOUT_MODULES.some(m => m.views.includes(entry.target.view))) throw new Error('Invalid Help identity ' + entry.id);
    if (entry.target.center) {
      const center=entry.target.center;
      const roundTrip=parseCenterHash(buildCenterHash(center)).target;
      if (!CENTER_CATEGORIES.some(c=>c.id===center.category) || !roundTrip ||
          center.category!==roundTrip.category || center.module!==roundTrip.module || center.settingId!==roundTrip.settingId)
        throw new Error('Obsolete Settings route '+entry.id);
    }
    entries.set(entry.id,entry);
  }
  for (const m of LAYOUT_MODULES) add({id:'module.'+m.id, title:m.label, category:'Modules', module:m.id, target:{view:m.views[0]},
    body:[m.purpose], aliases:[...(m.aliases ?? []), ...m.views, ...m.views.flatMap(guideAliases)]});
  for (const c of CENTER_CATEGORIES) add({id:'center.'+c.id, title:c.title, category:'Settings', module:'settings', target:{view:'settings',center:{category:c.id}},
    body:[c.description], aliases:c.keywords});
  const describeSetting = settingReference();
  for (const s of SETTINGS_REGISTRY) {
    const module = s.module === 'app' ? 'settings' : s.module;
    const center: CenterTarget = {category:s.category, settingId:s.id, ...(s.category === 'module_settings' && s.module !== 'app' ? {module} : {})};
    add({id:'setting.'+s.id,title:s.label,category:'Settings',module,setting:s,body:describeSetting(s),aliases:s.keywords,
      restricted:!!s.permission,target:{view:'settings',center},related:['center.'+s.category,...(s.dependsOn ?? []).map(id=>'setting.'+id)]});
  }
  for (const a of ACTION_REGISTRY) add({id:'action.'+a.id,title:a.label,category:'Shortcuts',module:a.module,action:a,body:[a.description],
    target:{view:a.view},offline:a.offline,restricted:!!(a.permission || a.requires?.signedIn),aliases:[...(a.keywords ?? []),a.controller?'controller':'']});
  for (const w of WIDGET_REGISTRY) add({id:'widget.'+w.id,title:w.label,category:'Layout customization',module:w.module,widget:w,
    body:[w.description],offline:w.offline,aliases:['widget',...w.hosts],target:{view:layoutModule(w.module).views[0]}});
  for (const f of FEATURE_DIGEST) {
    const meta=f.discovery!;
    const view=meta.views[0];
    if (!view || !meta.views.every(v=>layoutModuleForView(v).views.includes(v))) throw new Error('Missing feature route '+f.id);
    add({id:'feature.'+f.id,title:f.title,category:'Feature Explorer',feature:f,module:layoutModuleForView(view).id,
      body:[f.summary],target:settingsFeatures[f.id] ? {view:'settings',center:{category:settingsFeatures[f.id]}} : {view},introduced:meta.introduced,modified:meta.modified,restricted:!!(meta.permissions.length || meta.signedIn),
      offline:meta.offline==='full',aliases:f.capabilities,related:[...meta.settings.map(s=>'setting.'+s),...meta.actions.map(a=>'action.'+a)]});
  }
  for (const r of PLANADAY_CHANGELOG) add({id:'release.'+r.version,title:r.version+' · '+r.title,category:'Release notes',module:'guide',
    target:{view:'guide'},introduced:r.version,modified:r.version,offline:true,
    body:[r.date,...r.highlights,...r.bugFixes,...r.performanceAndSync,...r.mobileAndUx,...r.storageAndData,...r.knownLimitations]});
  validateContent(content,new Set([...entries].filter(([,e])=>!e.feature || e.feature.delivered).map(([id])=>id)));
  for (const row of content) {
    const base=entries.get(row.destination)!;
    const lang=locale.toLowerCase();
    const translated=row.translation?.[lang] ?? row.translation?.[lang.split('-')[0]];
    add({...base,id:'article.'+row.id,article:row,offline:row.offline,category:row.category,title:translated?.title ?? row.title,
      body:translated?.body ?? row.body,language:translated?lang:'en',aliases:[row.title,...(row.aliases ?? []),...(translated?.aliases ?? [])],
      related:[row.destination,...(row.related ?? [])]});
  }
  for (const entry of entries.values()) for (const id of entry.related ?? []) if (!entries.has(id)) throw new Error('Unknown reference '+id);
  return entries;
}

export type Host = Environment & {
  controller?: boolean;
  customization?: (module: LayoutModuleId, mode: PresentationModeId) => ModuleCustomization;
  newParts?: NewComponentPolicy;
  navigate: (target: Destination) => boolean;
  close: () => void;
};
export interface Resolution {
  state: State;
  reason: string;
  mode: PresentationModeId;
  where: string;
  allowed: boolean;
  recovery?:string;
}
export function resolve(entry: Entry, env: Host, compare?: PresentationModeId, platform = env.platform): Resolution {
  const {target, feature, setting, action, widget} = entry;
  const owner = layoutModule(entry.module);
  const mode = compare ?? env.mode(entry.module);
  const meta = feature?.discovery;
  const settings = env.settings;
  const answer = (state: State, reason: string, allowed = false, where = '', recovery?:string) => ({state, reason, mode, allowed, where, recovery});
  if (!modes.some(m => m.id === mode)) return answer('Unsupported','This layout is not available in this version.');
  const access = feature && featureAccess(feature,mode);
  if (feature?.status === 'planned') return answer('Planned','This feature is planned and cannot be opened.');
  if (feature && !feature.delivered) return answer('Unavailable','This feature is not available in this release.');
  if (setting?.platforms && !setting.platforms.includes(platform) || feature?.platforms[platform] === 'none')
    return answer('Platform restricted','This device does not support this feature.');
  if (env.preview) return answer('Disabled','Finish the layout preview first.');
  const requirements = platform === 'android' ? meta?.permissions ?? [] : [];
  if (!env.permits(target,entry.article?.destination ?? entry.id,requirements) ||
      ((setting?.permission === 'owner' || action?.permission === 'owner') && settings.signedInRole !== 'owner') ||
      ((meta?.signedIn || action?.permission || action?.requires?.signedIn) && !settings.signedInUserId))
    return answer('Permission required','Check device permissions and workspace access. Help cannot grant access.');
  if (owner.moduleId && settings.enabledModules[owner.moduleId] === false)
    return answer('Disabled','This module is turned off. Check Settings → Navigation.',false,'','setting.navigation.modules');
  if (entry.module === 'custom_tab' && !settings.customTabs?.length)
    return answer('Unavailable','Create a custom tab first.');
  if (!env.online && (meta?.online || meta?.offline === 'none' || action?.requires?.online || action?.offline === false || widget?.offline === false))
    return answer('Unavailable','This operation needs a connection. You can still read the offline instructions.');
  if (action) {
    const check=actionAvailability(action,{settings,moduleId:owner.moduleId,online:env.online});
    if (!check.available) return answer('Unavailable',check.reason);
  }
  if (access && !access.exists || setting?.modes && !setting.modes.includes(mode) || action?.modes && !action.modes.includes(mode))
    return answer('Unsupported','This layout does not offer this feature. Compare layouts in Layout Explorer.');
  const effective = capabilityForPresentation(mode);
  if (target.view !== 'guide' && target.view !== 'settings') {
    if (settings.hiddenSidebarViews?.includes(target.view))
      return answer('Hidden','This link is hidden. Review sidebar links in Settings → Navigation.',false,'','center.navigation');
    // The shell shows routes from the global interface mode only. A module presentation override never hides or reveals
    // a sidebar route, so the presentation's capability applies only when comparing a different presentation.
    const shown = (s: AppSettings) => isViewVisibleInInterfaceMode(s,target.view,owner.moduleId);
    const comparing = compare !== undefined && compare !== env.mode(entry.module);
    const scoped = comparing && settings.interfaceMode !== effective ? {...settings,interfaceMode:effective} : settings;
    if (!shown(settings) || !shown(scoped)) {
      const basis = shown(settings) ? scoped : settings;
      if (target.view === 'shared') {
        return answer('Hidden','In Simple, sign in or have at least two family profiles. Review Settings → Accounts & profiles. Showing the link does not grant access to shared records.',false,'','center.accounts');
      }
      if (target.view === 'ai_assistant') {
        const steps = ['Simple needs both the AI Assistant option and an enabled assistant.'];
        if (!basis.simpleModeOverrides?.ai_assistant) steps.push('Turn on Local / BYOK AI Assistant under Presentation modes → Advanced features while using Simple.');
        if (!basis.aiEnabled) steps.push('In Advanced, open AI Assistant → Provider & Privacy and review Enable Optional AI Assistant before returning to Simple.');
        return answer('Hidden',steps.join(' '),false,'','center.presentation_modes');
      }
      const unlock = ADVANCED_FEATURE_CATALOG.find(option =>
        shown({...basis,simpleModeOverrides:{...basis.simpleModeOverrides,[option.key]:true}}));
      return answer('Hidden',unlock
        ? `Simple hides this link. Turn on ${unlock.label} in Advanced features while using Simple under Presentation modes.`
        : 'Simple hides this link. Review Advanced features while using Simple under Presentation modes.',false,'','center.presentation_modes');
    }
    if (env.hidden?.(entry.article?.destination ?? entry.id,target.view))
      return answer('Hidden','Review the customized module layout.',false,'','center.module_customization');
  }
  const custom=env.customization?.(entry.module,mode) ?? {};
  const parts=(feature?.surfaces ?? []).map(surfaceElement).filter((v): v is NonNullable<typeof v> => !!v && v.module===entry.module && v.modes.includes(mode));
  const visible=parts.filter(part=>isElementVisible(part,custom,env.newParts));
  if (parts.length && !visible.length) return answer('Hidden','The relevant controls are hidden in this layout. Check module customization.',false,'','center.module_customization');
  const placement=visible.map(part=>part.label+' · '+PLACEMENTS.find(place=>place.id===elementPlacement(part,custom,env.newParts))!.label).join(', ');
  const where=target.center ? ['Settings',CENTER_CATEGORIES.find(c=>c.id===target.center?.category)?.title,
    target.center.module ? owner.label : '',setting?.label].filter(Boolean).join(' → ') :
    [owner.label, placement || access?.where, access?.condition].filter(Boolean).join(' · ');
  const partial=feature?.status === 'partial' || feature?.platforms[platform] === 'partial' || meta?.offline==='read_only' && !env.online || !!widget?.needs;
  const reason=widget?.needs ? widget.unavailableState || 'This widget requires a configured service.' :
    partial ? 'Only some functions are available here.' : feature?.record || action?.requires?.record ?
      'Select an accessible record in the module first.' : action?.handled ? 'Open the module to use this action.' : '';
  return answer(partial?'Partial':'Available',reason, true,where);
}

const normalize=(value:string)=>value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function makeIndex(entries: ReadonlyMap<string,Entry>) {
  const rows = Array.from(entries.values(),entry=>{
    const title=normalize(entry.title);
    const keywords=normalize([entry.id,entry.category,layoutModule(entry.module).label,...entry.aliases ?? [],...entry.body,
      ...Object.values(entry.article?.variants ?? {}),...Object.values(entry.article?.platforms ?? {}),
      ...Object.values(entry.feature?.presentations ?? {}).map(p=>p.where)].join(' '));
    return {entry,title,keywords};
  });
  return {version,format:1,entries,rows};
}
type Index = ReturnType<typeof makeIndex>;
let cached: {language:string; index:Index} | undefined;
export function library(language='en') {
  if (!cached || cached.language!==language || cached.index.version!==version || cached.index.format!==1)
    cached={language,index:makeIndex(buildLibrary(language))};
  return cached.index;
}
export interface Filters {
  module?:string; category?:string; availability?:string; version?:string; directory?:string;
  mode?:PresentationModeId; platform?:Platform; offline?:string; permission?:string;
}
export function search(index:Index,host:Host,query:string,f:Filters={}) {
  if (index.version!==version || index.format!==1) throw new Error('This Help index belongs to another version.');
  const phrase=normalize(query.slice(0,300));
  const terms=phrase.split(' ').filter(Boolean);
  const matches=[];
  for (const {entry,title,keywords} of index.rows) {
    if ((f.module && f.module!==entry.module) || (f.category && f.category!==entry.category) ||
        (f.version && f.version!==entry.introduced) || (f.offline==='yes' && entry.offline!==true) ||
        (f.offline==='no' && entry.offline!==false) || (f.permission==='required' && !entry.restricted) ||
        (f.permission==='ordinary' && entry.restricted) || !terms.every(term=>title.includes(term)||keywords.includes(term))) continue;
    if (f.directory==='Recent' && entry.modified!==version || f.directory==='Offline' && !entry.offline ||
        f.directory==='Customizable' && !entry.widget && !entry.setting ||
        f.directory==='Integrations' && !entry.widget?.needs && entry.module!=='smart_home' && entry.target.center?.category!=='connections' ||
        f.directory==='Everyday' && !entry.article || f.directory==='Advanced' && !entry.feature && !entry.setting) continue;
    const result=resolve(entry,host,f.mode,f.platform);
    if (f.availability && result.state!==f.availability) continue;
    const score=(phrase && title.includes(phrase)?10:0)+(entry.article?5:0)+(keywords.includes(phrase)?1:0);
    matches.push({entry,result,score});
  }
  return matches.sort((a,b)=>b.score-a.score);
}

// Look up the canonical target again. Never follow a URL, execute actions or accept arbitrary payloads from content.
export function follow(id:string, host:Host):string | null {
  const entry=library(cached?.language).entries.get(id);
  if (!entry) return 'This topic is no longer available. Return to search.';
  try {
    const check=resolve(entry,host);
    if (!check.allowed) return check.reason;
    return host.navigate(entry.target) ? null : 'Navigation was declined. Your current work is still open.';
  } catch { return 'The destination could not open. Return to your search and try again.'; }
}
