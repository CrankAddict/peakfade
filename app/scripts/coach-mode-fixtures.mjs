import { listsFixture, LISTS_NOW } from './lists-fixtures.mjs';
import { coachFixture, coachPlanningFixture } from './coach-fixtures.mjs';
import { shell, renderHome, renderJabs, settingsPage } from '../public/lib/render.js';
import { renderWeight, renderVials, renderAllLogs, renderLogForm } from '../public/lib/logs-ui.js';
import { renderPlan, renderTextSettings } from '../public/lib/planner-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { followedShell } from '../public/lib/coach-view.js';
import { modeBar, selector } from '../public/lib/view-mode.js';
import { renderIncoming } from '../public/lib/coach-ui.js';
import { toggleText } from '../public/lib/list-disclosure.js';
export const MODE_PAGES=['home','jabs','weight','vials','recap','all-entries','plan','settings'];
const extras=['selector-short','selector-long','landing','pending','effect-picker','jabs-open','plan-open','weight-open','settings-open-self','settings-open-watch','settings-open-planning','empty-home'];
const frames=(kind,role)=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,role,width,theme,name:`mode-${role}-${kind}-${width}-${theme}`})));
export const MODE_VARIANTS=[...MODE_PAGES.flatMap(kind=>['self','watch','planning'].flatMap(role=>frames(kind,role))),...['invitation-bar','invitation-selector','settings-closed'].flatMap(kind=>['self','watch','planning'].flatMap(role=>frames(kind,role))),...['settings-invitation','invitation-accepted','invitation-declined','invitation-accepted-pending','invitations-accepted'].flatMap(kind=>frames(kind,'self')),...extras.flatMap(kind=>frames(kind,kind.startsWith('settings-open-')?kind.slice(14):['selector-short','empty-home'].includes(kind)?'watch':['selector-long','jabs-open','plan-open','weight-open'].includes(kind)?'planning':'self'))];
export function modeFixture(role='self',{empty=false,long=false,pending=false}={}) {
  const data=listsFixture(),med=coachPlanningFixture(true).substances.find(s=>s.id==='custom-preview');
  data.substances.push(med);data.choices.push({id:med.id,substance_id:med.id,name:med.name,route:med.route,custom:true});
  data.auth_mode='own';data.account_email='preview@example.test';data.coaching=coachFixture();
  data.coaching.invitations=pending?data.coaching.invitations:[];
  const first=data.coaching.following.find(r=>r.picker_code==='K4P8');
  first.coach_rename='Alexandra, long private name for running group';first.can_plan=role==='planning';
  if(long)data.coaching.following.push(...Array.from({length:9},(_,i)=>({id:`00000000-0000-4000-8000-${String(i+30).padStart(12,'0')}`,shared_name:'Person '+(i+1),coach_rename:null,picker_code:'P'+String(i+1).padStart(3,'0'),can_plan:i%2===0})));
  if(empty){for(const key of ['jabs','weights','check_ins','side_effects','vials','plans','occurrence_overrides','feelings','daily_appetite'])data[key]=[];data.substances=data.substances.filter(s=>!s.custom);data.choices=data.choices.filter(s=>!s.custom);data.settings.height_cm=null;}
  if(role!=='self'){data.view_context={...first,id:'coach:'+first.id,role,link_version:1,subject_revision:1,checked_at:LISTS_NOW};delete data.settings.theme;}
  return data;
}
// The list controls' words are their own (list-disclosure.js toggleText); the Plan list keeps its English until it is converted.
export function openModeLists(html){
  return html.replace(/(<div class="list-remainder" id="[^"]+") hidden>/g,'$1>')
    .replace(/(data-list-toggle="(\d+)" aria-controls="[^"]+" aria-expanded=")false">([^<]*)/g,(all,start,total,text)=>text===toggleText(false,Number(total))?`${start}true">${toggleText(true,Number(total))}`:all)
    .replace(/(data-plans-all="\d+" aria-controls="plans-list" aria-expanded=")false">Show all \d+/g,'$1true">Show fewer');
}
export function selectorPreview(html,dialog){
  return html.replace('<div class="app-shell">','<div class="app-shell mode-selector-preview">')
    .replace('data-mode-open aria-haspopup="dialog" aria-expanded="false"','data-mode-open aria-haspopup="dialog" aria-expanded="true"')
    .replace('</main></div>',`</main><div class="mode-selector-layer">${dialog}</div></div>`);
}
export function renderModePreview({kind,role,width}){
  const data=modeFixture(role,{empty:['landing','empty-home'].includes(kind),long:kind==='selector-long',pending:kind==='pending'||kind==='settings-invitation'||['invitation-bar','invitation-selector','invitation-accepted-pending'].includes(kind)});
  if(kind==='pending')data.coaching.following=[];
  if(['invitation-accepted','invitation-accepted-pending','invitations-accepted'].includes(kind)){data.coaching.accepted=data.coaching.following[0];data.coaching.notice='Invitation accepted.';data.coaching.incomingFeedback=true;}
  if(kind==='invitation-declined'){data.coaching.notice='Invitation declined.';data.coaching.incomingFeedback=true;}
  const opts={now:LISTS_NOW,month:'2026-11',chartWidth:width<=760?width-40:1136,choosePerson:kind==='landing',extra:renderTextSettings(data),sitesOpen:kind.startsWith('settings-open'),effectsOpen:kind.startsWith('settings-open')};
  const page=kind==='invitations-accepted'?'invitations':kind.startsWith('settings')?'settings':kind==='empty-home'?'home':kind.endsWith('-open')?kind.slice(0,-5):MODE_PAGES.includes(kind)?kind:'home';
  const render={home:renderHome,jabs:renderJabs,weight:renderWeight,vials:renderVials,recap:renderRecap,'all-entries':renderAllLogs,plan:renderPlan,invitations:data=>renderIncoming(data.coaching,data.settings)}[page];
  // Settings opens the tab with the reviewed section: lists on Medicines, an
  // invitation beside Coaching on Connections. Coach view has Medicines only.
  let html=page==='settings'?settingsPage(data,{...opts,tab:kind==='settings-invitation'?'connections':kind==='settings'?'general':'medicines'}):shell(render(data,opts),page==='invitations'?'settings':page);
  if(role==='self')html=html.replace('<div class="app-shell">','<div class="app-shell">'+modeBar({links:data.coaching.following,invitations:data.coaching.invitations}));
  else html=followedShell(html,data.view_context,data.coaching.following,false,null,data.coaching.invitations);
  if(kind.endsWith('-open'))html=openModeLists(html);
  if(kind.startsWith('settings-open'))html=html.replace(/<details(?![^>]* open)([^>]*)>/g,'<details$1 open>');
  if(kind==='settings-closed')html=html.replace(/(<details[^>]*?) open(?=[ >])/g,'$1');
  if(['selector-short','selector-long','landing','pending','invitation-selector','invitation-accepted','invitation-declined','invitation-accepted-pending'].includes(kind)){
    html=html.replace('data-mode-open aria-haspopup="dialog" aria-expanded="false"','data-mode-open aria-haspopup="dialog" aria-expanded="true"');
    html=selectorPreview(html,selector({links:data.coaching.following,coaching:data.coaching,settings:data.settings,selected:data.view_context?.id??'self',staticOpen:true}));
  }
  if(kind==='effect-picker')html=`<div class="preview-scene">${html}<div class="static-overlay">${renderLogForm('effect',data,{...opts,staticOpen:true})}</div></div>`;
  return {html,title:data.view_context?`${page==='jabs'?'Doses':page} · ${data.view_context.coach_rename} · ${data.view_context.picker_code}`:null};
}

