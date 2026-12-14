import { click, fill, navigate, reload, requireOutcome, rows, until } from '../browser.mjs';

// The separate offline reader is deliberately unlinked from production navigation during A9.
export async function readTopic(cdp, topic, mode, allowed) {
  const settings = (await rows(cdp,'settings')).find(row=>row.id==='app-settings');
  requireOutcome(!!settings,'reachability','missing synthetic settings');
  await cdp.eval(`(async()=>{
    if (location.hostname !== '127.0.0.1') throw Error('Requires disposable fixture');
    const {assets}=await (await fetch('/offline-manifest.json')).json();
    const {mountHelp,helpNavigation}=await import(assets.find(url=>url.startsWith('/assets/helpCenter-')));
    const container=document.body.appendChild(document.createElement('div'));
    const close=mountHelp(container,{topic:${JSON.stringify(topic)},host:{
      settings:${JSON.stringify(settings)},mode:()=>${JSON.stringify(mode)},preview:false,online:false,platform:'web',
      permits:()=>${Boolean(allowed)},close:()=>{close();container.remove();},
      navigate:helpNavigation(()=>true,()=>{throw Error('Expected a Settings target');})
    }});
  })()`);
  await until(()=>cdp.eval('!!document.querySelector(".dp-help article")'),'reachability','the article did not render');
}
export default async function profile(cdp, _fixture, record, _fault, mode) {
  const baseline=await rows(cdp,'records');
  await readTopic(cdp,'feature.layouts.profiles',mode,true);
  await click(cdp,'.dp-help article button','Open Settings','save');
  const panel='[data-testid="layout-profiles-panel"]';
  const name='Quality reader layout';
  await fill(cdp,panel+' input[placeholder="Profile name"]',name,'save');
  await click(cdp,panel+' button','Save profile','save');
  const read=async()=>{
    const row=(await rows(cdp,'settings')).find(r=>r.id==='app-settings');
    const matches=row.layoutProfiles?.filter(item=>item.name===name);
    return matches?.length ? {id:row.id, matches}:null;
  };
  const saved=await until(read,'save','profile was not persisted');
  record('save',{route:await cdp.eval('location.hash'),count:saved.matches.length,mode:saved.matches[0].defaultMode});
  record.identity('save',saved.id);
  await reload(cdp);
  await navigate(cdp,'settings','#settings/layout_profiles');
  const restored=await read();
  const rendered=await until(()=>cdp.eval(`Array.from(document.querySelectorAll('[data-profile]')).some(row=>row.textContent.includes('${name}'))`),'reload','saved profile disappeared');
  record('reload',{same:JSON.stringify(saved)===JSON.stringify(restored),rendered});
  record.identity('reload',restored.id);
  record.isolation(baseline,await rows(cdp,'records'));
}
