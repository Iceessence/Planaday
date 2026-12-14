import { click, navigate, reload, rows, select, until } from '../browser.mjs';
import { readTopic } from './layouts.discover-profile.mjs';

export default async function placement(cdp, _fixture, record, _fault, mode) {
  const baseline=await rows(cdp,'records');
  const before=await cdp.eval('location.hash');
  await readTopic(cdp,'feature.actions.safeExecution',mode,false);
  record('denied',{
    blocked:await cdp.eval(`document.querySelector('.dp-help article').textContent.includes('Permission required') && !document.querySelector('.dp-help article .dp-btn-primary')`),
    unchanged:before===await cdp.eval('location.hash')
  });
  await click(cdp,'.dp-help button','Close Help','denied');
  await readTopic(cdp,'feature.actions.safeExecution',mode,true);
  await click(cdp,'.dp-help article button','Open Settings','placement');
  const module='[data-testid="module-layouts-panel"] [data-module="tasks"][role="listitem"]';
  const control=module+' [data-element-id="tasks.action.create"] select';
  await click(cdp,module+' button','Customize','placement');
  await select(cdp,control,'header','placement');
  const prefs=await until(async()=>{
    const row=(await rows(cdp,'settings')).find(r=>r.id==='device-prefs');
    return Object.values(row?.layout?.contexts??{}).some(c=>c.customizations?.['tasks::phone']?.placement?.['tasks.action.create']==='header') && row;
  },'placement','placement not persisted');
  const route=await cdp.eval('location.hash');
  await reload(cdp);
  await navigate(cdp,'settings','#settings/module_customization');
  await click(cdp,module+' button','Customize','placement');
  const actual=await until(()=>cdp.eval(`document.querySelector('${control}')?.value`),'placement','missing placement');
  record('placement',{route,placement:actual,restored:actual==='header'});
  record.identity('placement',prefs.id);
  record.isolation(baseline,await rows(cdp,'records'));
}
