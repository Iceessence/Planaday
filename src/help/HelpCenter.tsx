import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, BookOpen, ChevronRight, X } from 'lucide-react';
import { SearchInput, SelectInput } from '../components/Common/Fields';
import { openSettingsTarget } from '../components/Settings/center/settingsNavigation';
import { LAYOUT_MODULES, layoutModule, layoutModuleForView } from '../core/layout/layoutModules';
import { presentationModeDefinition } from '../core/presentationMode';
import { useApp } from '../core/AppContext';
import { useLayout } from '../core/layout/useLayout';
import { useBackLayer } from '../core/backNavigation';
import { detectUpdatePlatform } from '../core/softwareUpdatePlatforms';
import { articles, loadArticles, follow, library, modes, resolve, search, version, type Entry, type Filters, type Host, type Destination } from './library';
import { useGamepadNavigation } from '../components/Shell/useGamepad';
import styles from './help.css?inline';

type Props = { host: Host; topic?: string; language?: string };
const options = (items: string[]) => items.map(value => ({ value, label:value }));
const states = ['Available','Hidden','Disabled','Permission required','Platform restricted','Partial','Planned','Unsupported','Unavailable'];

function move(root: HTMLElement, delta: number) {
  const items = Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, summary'))
    .filter(node => !node.closest('details:not([open])') || node.tagName==='SUMMARY');
  const index = items.indexOf(document.activeElement as HTMLElement);
  items[(Math.max(-1,index) + delta + items.length) % items.length]?.focus();
}

export function HelpCenter(props: Props) {
  const [state, setState] = useState(articles.length ? 'ready' : 'loading');
  // The reader returns focus itself; loading and failure states return it to whatever opened Help.
  const opener = React.useRef(typeof document === 'undefined' ? null : document.activeElement);
  React.useEffect(() => () => {
    const target = opener.current;
    if (target instanceof HTMLElement && target.isConnected && (!document.activeElement || document.activeElement === document.body)) target.focus();
  }, []);
  React.useEffect(() => {
    if (state !== 'loading') return;
    let active = true;
    loadArticles().then(() => { if (active) setState('ready'); }, () => { if (active) setState('failed'); });
    return () => { active = false; };
  }, [state]);
  if (state === 'ready') return <Reader {...props}/>;
  if (state === 'loading') return <p role="status">Opening offline Help…</p>;
  return <div role="alert" className="dp-card">
    This copy of Help is missing or damaged. Try again or reopen Planaday. You can still use the Guide.
    <button className="dp-btn" onClick={() => setState('loading')}>Try again</button>
    <button className="dp-btn" onClick={props.host.close}>Close</button>
  </div>;
}

function Reader({host,topic,language='en'}:Props) {
  const data=useMemo(()=>library(language),[language]);
  const mode=host.mode('guide');
  const [query,setQuery]=useState('');
  const [filters,setFilters]=useState<Filters>({});
  const [limit,setLimit]=useState(24);
  const [history,setHistory]=useState<string[]>(topic?[topic]:[]);
  const [notice,setNotice]=useState('');
  const root=useRef<HTMLDialogElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const last=useRef('');
  const current=history.at(-1);
  const selected=current ? data.entries.get(current) : undefined;
  const results=useMemo(()=>search(data,host,query,filters),[data,host,query,filters]);
  const split=mode==='computer' || mode==='advanced';
  const back=()=>{
    if (!current) { host.close(); return; }
    last.current=current;
    setNotice('');
    setHistory(h=>h.slice(0,-1));
  };
  useBackLayer(true,back);
  useGamepadNavigation(mode==='game_menu' && host.controller===true, {
    ownsInput:()=>!!root.current?.contains(document.activeElement),
    move:direction=>move(root.current!,direction==='up'||direction==='left'?-1:1),
    activate:()=>{ if (document.activeElement instanceof HTMLElement) document.activeElement.click(); },
    back, previousCategory:()=>move(root.current!,-1), nextCategory:()=>move(root.current!,1),
    menu:()=>root.current?.querySelector('input')?.focus(),
  });
  useLayoutEffect(()=>{
    const dialog=root.current!;
    const previous=document.activeElement;
    dialog.showModal();
    return ()=>{
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  },[]);
  useLayoutEffect(()=>{
    const dialog=root.current!;
    if (current) heading.current?.focus();
    else {
      const prior=Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-topic]')).find(el=>el.dataset.topic===last.current);
      (prior ?? dialog.querySelector('input'))?.focus();
    }
  },[current]);
  const select=(id:string,related=false)=>{
    setNotice('');
    setHistory(h=>related?[...h,id]:[id]);
  };
  const open=(id:string)=>{
    const failure=follow(id,host);
    if (failure) setNotice(failure);
    else host.close();
  };
  const change=(next:Filters)=>{
    setFilters(next); setLimit(24);setNotice('');setHistory([]);
  };
  const filter=(key:keyof Filters,label:string,items:{value:string;label:string}[])=>
    <SelectInput label={label} value={filters[key] ?? ''} options={[{value:'',label:key==='mode'||key==='platform'?'Current':'All'},...items]}
      onChange={value=>change({...filters,[key]:value||undefined})}/>;
  const reader=(entry:Entry)=>{
    const state=resolve(entry,host,filters.mode,filters.platform);
    const comparing=state.mode!==host.mode(entry.module) || (filters.platform && filters.platform!==host.platform);
    const platform=filters.platform ?? host.platform;
    const variant=entry.article?.variants?.[state.mode];
    const specific=entry.article?.platforms?.[platform];
    const recovery=state.recovery && data.entries.get(state.recovery);
    return <article className="dp-help-reader" lang={entry.language??'en'}>
      <div className="dp-muted">{entry.category} · {presentationModeDefinition(state.mode).label} · {platform}</div>
      <h2 ref={heading} tabIndex={-1}>{entry.title}</h2>
      <strong>{state.state}</strong>
      {state.reason && <p>{state.reason}</p>}
      {entry.body.map((text,i)=><p key={i}>{text}</p>)}
      {entry.article?.offline === false && <p>Read this guide offline. Completing the task needs a connection.</p>}
      {variant && <p>{variant}</p>}
      {specific && <p>{specific}</p>}
      {entry.feature?.platformNote && <p>{entry.feature.platformNote}</p>}
      {entry.feature?.discovery?.permissions.length && platform==='android' ?
        <p>Android permissions may be required for {entry.feature.title}. Check the app permissions on this device.</p>:null}
      {state.where && <p className="dp-help-location">{state.where}</p>}
      {comparing ? <p>Comparing another configuration. Return to the current layout and device before opening a destination.</p> :
        state.allowed ? <button className="dp-btn dp-btn-primary" onClick={()=>open(entry.id)}>
          Open {entry.target.center ? 'Settings' : layoutModuleForView(entry.target.view).label}</button> :
        recovery && resolve(recovery,host).allowed ?
          <button className="dp-btn" onClick={()=>open(recovery.id)}>Check {recovery.title}</button> : null}
      {notice && <p role="alert">{notice}</p>}
      {!!entry.related?.length && <nav aria-label="Related topics"><h3>Related topics</h3>
        {entry.related.map(id=><button className="dp-btn" key={id} onClick={()=>select(id,true)}>{data.entries.get(id)!.title}</button>)}</nav>}
    </article>;
  };
  return <dialog aria-label="Help and Feature Explorer" className="dp-help" data-mode={mode} ref={root}
    onCancel={event=>{event.preventDefault();back();}}
    onKeyDown={event=>{
      event.stopPropagation();
      if (event.key==='Escape') {event.preventDefault();back();}
      else if (mode==='game_menu' && /^Arrow/.test(event.key) && !(event.target instanceof HTMLSelectElement) &&
        (!(event.target instanceof HTMLInputElement) || ['ArrowUp','ArrowDown'].includes(event.key))) {
        event.preventDefault();move(root.current!,['ArrowUp','ArrowLeft'].includes(event.key)?-1:1);
      }
    }}>
    <style>{styles}</style>
    <header>{current && <button className="dp-btn" onClick={back}><ArrowLeft size={16}/> Back</button>}
      <BookOpen size={19} aria-hidden/><strong>Help</strong><small>Offline · {version}</small>
      <button className="dp-btn" aria-label="Close Help" onClick={host.close}><X size={18}/></button>
    </header>
    <div className="dp-help-body">
      {(!current || split) && <section aria-label="Find a topic">
        <SearchInput label="Search Help" placeholder="Search features, settings or a question" value={query}
          onSubmit={()=>{if(results[0])select(results[0].entry.id);}}
          onChange={text=>{setQuery(text);setLimit(24);setHistory([]);}}/>
        {mode==='simple' && <p>Try “delay cleaning” or “change phone layout”. Select a topic to read the steps.</p>}
        {['simple','phone','game_menu'].includes(mode) && <nav aria-label="Quick topics">
          {['Getting started','Modules','Settings','Shortcuts','Troubleshooting'].map(c=>
            <button key={c} className="dp-btn" aria-pressed={filters.category===c} onClick={()=>change({...filters,category:filters.category===c?undefined:c})}>{c}</button>)}
        </nav>}
        <details open={mode==='advanced'}><summary>Filter and compare</summary>
          <div className="dp-help-filters">
            {filter('module','Module',LAYOUT_MODULES.map(m=>({value:m.id,label:m.label})))}
            {filter('category','Category',options([...new Set(data.rows.map(r=>r.entry.category))]))}
            {filter('directory','Directory',options(['Everyday','Advanced','Customizable','Offline','Integrations','Recent']))}
            {filter('availability','Availability',options(states))}
            {filter('mode','Compare layout',modes.map(m=>({value:m.id,label:m.label})))}
            {filter('platform','Compare device',options(['android','windows','web']))}
            {filter('offline','Task works offline',options(['yes','no']))}
            {filter('permission','Access',options(['ordinary','required']))}
            {filter('version','Introduced',options([...new Set(data.rows.flatMap(r=>r.entry.introduced?[r.entry.introduced]:[]))]))}
          </div>
        </details>
        <div className="dp-help-count"><span role="status">{results.length ? results.length+' results' : 'No results. Try another term.'}</span>
          <button className="dp-btn" onClick={()=>{setQuery('');change({});}}>Clear all</button></div>
        <nav aria-label="Search results" className="dp-help-results">
          {results.slice(0,limit).map(({entry,result})=><button key={entry.id} data-topic={entry.id} aria-current={current===entry.id?'page':undefined}
            onClick={()=>select(entry.id)}><span><strong>{entry.title}</strong><small>{layoutModule(entry.module).label} · {result.state}</small>
            {mode==='game_menu' && <small>{entry.body[0]}</small>}</span><ChevronRight size={18} aria-hidden/></button>)}
        </nav>
        {limit<results.length && <button className="dp-btn" onClick={()=>setLimit(n=>n+24)}>More results</button>}
      </section>}
      {selected ? reader(selected) : current ? <section><h2 tabIndex={-1} ref={heading}>Topic unavailable</h2><p>Use Back to find another topic in this version.</p></section>
        : split && <section><h2>Feature Explorer</h2><p>Choose a topic to see its location, instructions and availability on this device.</p></section>}
    </div>
  </dialog>;
}

export function helpNavigation(canLeave:(target:Destination)=>boolean, openView:(view:Destination['view'])=>void):Host['navigate'] {
  return target=>{
    if (!canLeave(target)) return false;
    if (target.center) openSettingsTarget(target.center, () => openView('settings'));
    else openView(target.view);
    return true;
  };
}

// Composition for the existing shell. The caller supplies its live authorization and dirty-work guards.
// Guide → Help Center is the public launch control (2.4.1A10). A null topic opens search and topics.
export function ContextHelp({topic,close,permits,canLeave,online}:{
  topic?:string|null;close:()=>void;permits:Host['permits'];canLeave:(target:Destination)=>boolean;online:boolean;
}) {
  const app=useApp();
  const layout=useLayout();
  return <HelpCenter language={app.settings.locale} topic={topic===null ? undefined : topic ?? 'module.'+layoutModuleForView(app.activeView).id} host={{
    settings:app.settings,platform:detectUpdatePlatform(),online,preview:!!layout.preview,permits,close,controller:layout.context.gameMenu.controller,
    mode:id=>layout.resolveModule(id).mode,customization:layout.customizationFor,newParts:layout.newComponentPolicy,
    navigate:helpNavigation(canLeave, app.setActiveView)
  }}/>;
}

// Embeddable offline reader. The surrounding application owns the host and its lifecycle.
export function mountHelp(container:HTMLElement, props:Props) {
  const root=createRoot(container);
  root.render(<HelpCenter {...props}/>);
  return ()=>root.unmount();
}
