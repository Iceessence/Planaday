import { click, fill, navigate, reload, requireOutcome, rows, until } from '../browser.mjs';

// A synthetic host for a revoked workspace grant, which the live application cannot produce on demand.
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
// The public entry (2.4.1A10): Guide → Help Center, then search and open a topic with the live host.
export async function openFromGuide(cdp, query, topic) {
  await navigate(cdp,'guide');
  await click(cdp,'button','Help Center','reachability');
  await fill(cdp,'dialog.dp-help input',query,'reachability');
  await click(cdp,`[data-topic="${topic}"]`,null,'reachability');
  await until(()=>cdp.eval('!!document.querySelector(".dp-help article")'),'reachability','the article did not render');
}
export default async function profile(cdp, _fixture, record, fault) {
  const baseline=await rows(cdp,'records');
  const wrong=fault === 'help-wrong-settings-page';
  await openFromGuide(cdp,wrong ? 'navigation' : 'layout profiles',wrong ? 'center.navigation' : 'feature.layouts.profiles');
  await click(cdp,'.dp-help article button','Open Settings','save');
  requireOutcome(await cdp.eval('location.hash') === '#settings/layout_profiles','save','Help opened the wrong Settings page');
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
