import React, { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, db, getOrInitSettings } from '../src/core/db';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp } from '../src/core/AppContext';
import { handleBack, __resetBackNavigationForTests } from '../src/core/backNavigation';
import { FEATURE_DIGEST } from '../src/core/layout/featureDigest.generated';
import { LAYOUT_MODULES } from '../src/core/layout/layoutModules';
import { ACTION_REGISTRY } from '../src/core/registry/actionRegistry';
import { SETTINGS_REGISTRY } from '../src/core/registry/settingsRegistry';
import { WIDGET_REGISTRY } from '../src/core/registry/widgetRegistry';
import { openSettingsTarget } from '../src/components/Settings/center/settingsNavigation';
import { PLANADAY_CHANGELOG } from '../src/data/changelog';
import { ContextHelp, mountHelp } from '../src/help/HelpCenter';
import { articles, buildLibrary, follow, library, makeIndex, modes, resolve, search, version, type Host } from '../src/help/library';

HTMLDialogElement.prototype.showModal ??= function () { this.open=true; };
HTMLDialogElement.prototype.close ??= function () { this.open=false; };
const index=library();
const entry=(id:string)=>index.entries.get(id)!;
const env=(overrides:Partial<Host>={}):Host=>({
  settings:createDefaultSettings(), online:false, preview:false, platform:'windows', mode:()=> 'advanced',
  permits:()=>true, navigate:vi.fn(()=>true),close:vi.fn(), ...overrides,
});
let unmount:(()=>void)|undefined;
afterEach(()=>{
  act(()=>unmount?.());unmount=undefined;
  document.body.replaceChildren();
  __resetBackNavigationForTests();
  vi.restoreAllMocks();
  window.history.replaceState(null,'','#');
});
const button=(selector:string)=>document.querySelector<HTMLButtonElement>(selector)!;
const click=(selector:string)=>act(()=>button(selector).click());
const topic=(id:string)=>'[data-topic="'+id+'"]';
function show(host:Host,initial?:string) {
  const node=document.createElement('div');
  document.body.append(node);
  act(()=>{unmount=mountHelp(node,{host,topic:initial});});
}
function type(text:string) {
  const node=document.querySelector('dialog input')!;
  act(()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(node,text);
    node.dispatchEvent(new Event('input',{bubbles:true}));
  });
}
describe('Installed documentation',()=>{
  it('resolves all live registry identities and every release without a network, private records or an eager reindex',()=>{
    const fetch=vi.spyOn(globalThis,'fetch');
    const host=env();
    host.settings.signedInUserId='private-marker-729';
    expect(library()).toBe(index);
    expect(index.entries).toEqual(buildLibrary());
    const ids=[...LAYOUT_MODULES.map(m=>'module.'+m.id),...FEATURE_DIGEST.map(f=>'feature.'+f.id),
      ...SETTINGS_REGISTRY.map(s=>'setting.'+s.id),...ACTION_REGISTRY.map(a=>'action.'+a.id),
      ...WIDGET_REGISTRY.map(w=>'widget.'+w.id),...PLANADAY_CHANGELOG.map(r=>'release.'+r.version)];
    for (const id of ids) expect(entry(id)?.id).toBe(id);
    expect(entry('release.'+version).body).toContain(PLANADAY_CHANGELOG[0].date);
    expect(search(index,host,'private-marker-729')).toHaveLength(0);
    expect(search(index,host,'Ctrl K')[0].entry.id).toBe('article.commands');
    expect(search(index,host,'change phone layout')[0].entry.id).toBe('article.layout');
    expect(search(index,host,'music without internet')[0].entry.id).toBe('article.downloads');
    expect(search(index,host,'Skip tomorrow’s alarm')[0].entry.id).toBe('article.skip');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects malformed, stale, executable, unavailable and dangling references and recovers without a storage migration',()=>{
    for (const bad of [{destination:'feature.deleted'},{destination:'feature.presentations.minimalist'},{body:[]},
      {body:['<script>bad()</script>']},{related:['action.removed']},{destination:'javascript:foo'},{url:'file:///bad'},
      {variants:{custom:'Wrong layout'}},{translation:{es:{title:'',body:[]}}}])
      expect(()=>buildLibrary('en',[{...articles[0],...bad}])).toThrow();
    expect(()=>buildLibrary('en',[...articles,articles[0]])).toThrow();
    for (const stale of [{version:'5.1.17'},{format:2},{version:'6.0.0'}]) {
      expect(()=>search({...index,...stale} as typeof index,env(),'')).toThrow(/version/);
    }
    expect(buildLibrary('de').get('article.start')!.language).toBe('en');
    const local=buildLibrary('es-MX',[...articles,{...articles[1],id:'loc',translation:{es:{title:'Módulo',body:['Buscar'],aliases:['encontrar']}}}]);
    expect(search(makeIndex(local),env(),'encontrar')[0].entry.title).toBe('Módulo');
    expect(library().entries.get('article.start')!.title).toBe(articles[0].title);
  });
  it('filters by capability, owner, version and layout and fails closed on unavailable destinations',()=>{
    const h=env();
    expect(search(index,h,'',{module:'chores',offline:'yes',version:'5.1.6',mode:'phone'}).map(x=>x.entry.id)).toContain('feature.chores.snooze');
    expect(search(index,h,'',{permission:'required',availability:'Permission required'}).map(x=>x.entry.id)).toContain('setting.security.pairing');
    expect(resolve(entry('setting.accessibility.hapticsEnabled'),h).state).toBe('Platform restricted');
    expect(resolve(entry('feature.presentations.minimalist'),h).state).toBe('Planned');
    expect(resolve(entry('article.skip'),h,'custom').state).toBe('Unsupported');
    expect(resolve(entry('article.skip'),{...h,preview:true}).state).toBe('Disabled');
    h.settings.hiddenSidebarViews=['chores'];
    expect(resolve(entry('article.delay'),h).state).toBe('Hidden');
    h.settings.enabledModules.chores=false;
    expect(resolve(entry('article.delay'),h).state).toBe('Disabled');
    for (const id of ['article.delay','setting.security.pairing','setting.accessibility.hapticsEnabled','feature.presentations.minimalist','file:///foo','article.absent'])
      expect(follow(id,h)).toBeTruthy();
    expect(h.navigate).not.toHaveBeenCalled();
  });
  it('keeps the target module override, rechecks workspace access, and sends no mutation or record payload',()=>{
    let permit=true;
    const h=env({mode:m=>m==='time_suite'?'phone':'computer',permits:()=>permit});
    expect(resolve(entry('article.skip'),h).mode).toBe('phone');
    expect(follow('action.time.upcomingAlarms',h)).toBeNull();
    expect(h.navigate).toHaveBeenCalledWith({view:'alarms'});
    permit=false;
    expect(follow('article.skip',h)).toMatch(/access/);
    expect(h.navigate).toHaveBeenCalledTimes(1);
    expect(follow('module.notes',{...h,permits:()=>true,navigate:()=>false})).toMatch(/declined/);
  });
  it('cannot use a different module layout to bypass a hidden Simple shell route',()=>{
    const h=env({mode:()=> 'computer'});
    h.settings.interfaceMode='simple';
    h.settings.simpleModeOverrides={};
    expect(resolve(entry('article.skip'),h).state).toBe('Hidden');
    expect(follow('article.skip',h)).toMatch(/Additional Enabled Modules/);
    expect(h.navigate).not.toHaveBeenCalled();
  });
  it('keeps a Simple module override reachable when the shell shows its route and names the right Simple option',()=>{
    // Global Advanced shows every enabled route. Overriding one module to Simple must not report it hidden.
    const h=env({mode:m=>m==='time_suite'?'simple':'advanced'});
    h.settings.interfaceMode='advanced';
    h.settings.simpleModeOverrides={};
    const own=resolve(entry('article.skip'),h);
    expect(own.mode).toBe('simple');
    expect(own.state).not.toBe('Hidden');
    expect(follow('article.skip',h)).toBeNull();
    expect(h.navigate).toHaveBeenCalledTimes(1);
    // Explicitly comparing the Simple presentation still explains what the Simple shell would hide.
    const compared=resolve(entry('article.skip'),env({mode:()=> 'advanced'}),'simple');
    expect(compared.state).toBe('Hidden');
    expect(compared.reason).toMatch(/Additional Enabled Modules/);
    // The recovery names the option that reveals the route, not an unrelated module hint.
    const simple=env({mode:()=> 'simple'});
    simple.settings.interfaceMode='simple';
    simple.settings.simpleModeOverrides={};
    simple.settings.enabledModules={...simple.settings.enabledModules,calculator:true};
    const studio=resolve(entry('module.calculator'),simple);
    expect(studio.state).toBe('Hidden');
    expect(studio.reason).toMatch(/Creative Studios, PDF Studio & Laboratory/);
    expect(studio.reason).not.toMatch(/Clock & Alarms|Additional Enabled Modules/);
    expect(studio.recovery).toBe('center.presentation_modes');
  });
  it('can search a large index and retain only public content',()=>{
    const large=new Map(index.entries);
    for(let i=0;i<5000;i++) large.set('item.'+i,{...entry('module.notes'),id:'item.'+i,title:'Sample '+i});
    const data=makeIndex(large);
    const t=performance.now();
    expect(search(data,env(),'sample 4999').map(row=>row.entry.title)).toEqual(['Sample 4999']);
    console.info('Help query, 5000 additional items, ms',performance.now()-t);
  });
  it('uses current category names, placement labels and controls from the correct module',()=>{
    const h=env({customization:()=>({placement:{'tasks.action.create':'header'}})});
    const answer=resolve(entry('feature.tasks.create'),h,'phone');
    expect(answer.where).toContain('New task · Header');
    expect(answer.where).not.toContain('Today');
    for (const m of modes) {
      expect(resolve(entry('feature.layouts.profiles'),h,m.id).where).toContain('Settings → Layout profiles');
      expect(resolve(entry('feature.layouts.moduleOverride'),h,m.id).where).toContain('Settings → Module layouts & customization');
      expect(entry('feature.music.playback.offline').feature!.presentations[m.id].where).not.toContain('Library → Downloaded');
    }
    h.settings.simpleModeOverrides={};
    expect(resolve(entry('article.skip'),h,'simple').recovery).toBe('center.presentation_modes');
    expect(resolve(entry('article.skip'),{...h,hidden:()=>true}).recovery).toBe('center.module_customization');
    h.settings.enabledModules.time=false;
    expect(resolve(entry('article.skip'),h).recovery).toBe('setting.navigation.modules');
  });
});
describe('Rendered discovery and recovery',()=>{
  it('uses the app context and cannot discard protected work to change views',async()=>{
    await db.settings.put({...(await getOrInitSettings()),onboardingCompleted:true});
    let allow=false;
    function Fixture() {
      const app=useApp();
      const [shown,setShown]=React.useState(true);
      return <><output id="destination">{app.activeView}</output>
        {shown && <ContextHelp topic="module.notes" permits={()=>true} canLeave={()=>allow} online={false} close={()=>setShown(false)}/>}</>;
    }
    const root=createRoot(document.body.appendChild(document.createElement('div')));
    unmount=()=>root.unmount();
    await act(async()=>root.render(<AppProvider><Fixture/></AppProvider>));
    for(let n=0;n<50 && !button('article .dp-btn-primary');n++) await act(async()=>{await new Promise(done=>setTimeout(done,30));});
    click('article .dp-btn-primary');
    expect(document.querySelector('[role=alert]')?.textContent).toContain('declined');
    allow=true;
    click('article .dp-btn-primary');
    expect(document.querySelector('#destination')?.textContent).toBe('notes');
    expect(document.querySelector('dialog.dp-help')).toBeNull();
  });
  it('respects controller opt-out, ignores held activation and uses D-pad, select and Back in the focused reader',()=>{
    let key=0;
    let frame:FrameRequestCallback=()=>{};
    const pads=vi.fn(()=>[{connected:true,buttons:Array.from({length:16},(_,i)=>({pressed:i===key})),axes:[]}]);
    const descriptor=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:pads});
    try {
      vi.spyOn(document,'hasFocus').mockReturnValue(true);
      vi.spyOn(window,'requestAnimationFrame').mockImplementation(cb=>{frame=cb;return 2;});
      const h=env({mode:()=> 'game_menu',controller:false});
      show(h);
      expect(pads).not.toHaveBeenCalled();
      act(()=>unmount?.());
      show({...h,controller:true});
      const step=(buttonIndex:number)=>act(()=>{key=buttonIndex;frame(performance.now());});
      button(topic('article.start')).focus();
      step(0);
      expect(document.querySelector('article')).toBeNull();
      step(-1);
      // The browser may suspend animation frames for the entire blur/focus interval.
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
      step(2); // even an unmapped button must be released
      step(0);
      expect(document.querySelector('article')).toBeNull();
      step(-1);step(13);
      expect(document.activeElement).not.toBe(button(topic('article.start')));
      step(-1);step(0);
      expect(document.querySelector('article')).toBeTruthy();
      step(-1);step(1);
      expect(document.querySelector('article')).toBeNull();
    } finally {
      if(descriptor) Object.defineProperty(navigator,'getGamepads',descriptor);
      else Reflect.deleteProperty(navigator,'getGamepads');
    }
  });
  for(const {id:mode} of modes) it(mode+' opens, reads, returns, restores focus and follows the exact destination',()=>{
    const host=env({mode:()=>mode});
    host.settings.interfaceMode=mode==='simple'?'simple':'advanced';
    host.settings.simpleModeOverrides={extra_modules:true};
    const draft=document.createElement('textarea');
    draft.value='draft'; document.body.append(draft);draft.focus();
    show(host);
    expect(document.activeElement?.tagName).toBe('INPUT');
    type('skip tomorrow’s alarm');
    if(mode==='game_menu') {
      act(()=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})));
      expect(document.activeElement?.tagName).toBe('BUTTON');
    }
    click(topic('article.skip'));
    expect(document.querySelector('article')!.textContent).toContain('Skip this one');
    expect(document.activeElement?.tagName).toBe('H2');
    expect(!!document.querySelector('dialog input')).toBe(['advanced','computer'].includes(mode));
    act(()=>{expect(handleBack()).toBe(true);});
    expect(document.activeElement).toBe(button(topic('article.skip')));
    expect(document.querySelector<HTMLInputElement>('dialog input')!.value).toContain('alarm');
    click(topic('article.skip'));
    click('article .dp-btn-primary');
    expect(host.navigate).toHaveBeenCalledWith({view:'alarms'});
    expect(host.close).toHaveBeenCalledOnce();
    act(()=>unmount?.());unmount=undefined;
    expect(document.activeElement).toBe(draft);
    expect(draft.value).toBe('draft');
  });
  it('exposes configuration for a hidden module without changing it or jumping to its content',()=>{
    const h=env({navigate:target=>{openSettingsTarget(target.center!);return true;}});
    h.settings.hiddenSidebarViews=['chores'];
    show(h,'article.delay');
    expect(document.querySelector('article')!.textContent).toContain('Hidden');
    expect(document.querySelector('article .dp-btn-primary')).toBeNull();
    click('article > button');
    expect(location.hash).toBe('#settings/navigation');
    expect(h.settings.hiddenSidebarViews).toEqual(['chores']);
  });
  it('denies revoked permission at activation, keeps context, and recovers after a missing article',()=>{
    let permit=true;
    const h=env({permits:()=>permit});
    show(h,'article.obsolete');
    expect(document.body.textContent).toContain('Topic unavailable');
    act(()=>{handleBack();});
    type('zzzzemptyresult');
    expect(document.body.textContent).toContain('No results');
    type('delay cleaning');
    click(topic('article.delay'));
    permit=false;
    click('article .dp-btn-primary');
    expect(document.querySelector('[role=alert]')?.textContent).toContain('access');
    expect(h.navigate).not.toHaveBeenCalled();
  });
});
