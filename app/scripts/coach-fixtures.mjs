import { newCoachState } from '../public/lib/coach-ui.js';
import { FIXTURE_NOW, appetiteFixture } from './fixtures.mjs';
import { occurrences } from '../public/lib/planner.js';

export function coachFixture(kind='rows') {
  const state={...newCoachState(),loaded:true,last_shared_name:'Alex'};
  const invite=(n,email_state='sent')=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,email:`coach${n}@example.test`,shared_name:'Alex',private_label:'Trainer',can_plan:false,state:'pending',version:1,created_at:FIXTURE_NOW,expires_at:FIXTURE_NOW+14*86400000,email_state,attempt_count:1,last_attempt_at:FIXTURE_NOW});
  if(kind==='empty')return {...state,last_shared_name:''};
  if(kind==='expired'){state.invites=[{...invite(4),state:'expired',expires_at:FIXTURE_NOW-1}];return state;}
  if(kind==='error'){state.error='Name must be plain, single-line text without links or email addresses.';state.draft={email:'morgan@example.test',shared_name:'https://example.test',private_label:'',can_plan:false};return state;}
  state.invites=[invite(1),invite(2,'failed'),invite(3,'unknown')];
  state.links=[{...invite(5),can_plan:false},{...invite(6),can_plan:true}];
  state.invitations=[{id:invite(7).id,shared_name:'Alex',can_plan:false,version:1,expires_at:FIXTURE_NOW+14*86400000}];
  state.following=[{id:invite(8).id,shared_name:'Sam',coach_rename:null,picker_code:'A2F6',can_plan:true,version:1},
    {id:invite(9).id,shared_name:'Sam',coach_rename:null,picker_code:'R9M3',can_plan:false,version:1},
    {id:invite(10).id,shared_name:'Alex',coach_rename:'Alex, running group',picker_code:'K4P8',can_plan:false,version:1}];
  return state;
}
export function coachPlanningFixture(owner=false){
  const data=appetiteFixture(),link=coachFixture().following.find(r=>r.picker_code==='K4P8');
  const custom={id:'custom-preview',name:'My medication',custom:true,route:'Injection',halfLife:30,tmax:3,F:.7,source:'User-entered'};
  data.effect_types.unshift({id:'effect-preview',name:'Skin tenderness',active:1,builtin:0});
  data.sites.unshift({id:'site-preview',name:'Upper left arm',position:30,active:1});
  data.substances.push(custom);data.choices.push({id:custom.id,substance_id:custom.id,name:custom.name,route:custom.route,custom:true});
  const upcoming=occurrences(data,FIXTURE_NOW,FIXTURE_NOW+60*86400000).filter(o=>o.status==='planned');
  for(const [index,item] of upcoming.slice(0,2).entries()){
    data.occurrence_overrides=data.occurrence_overrides.filter(o=>o.plan_id!==item.plan_id||o.original_date!==item.original_date);
    data.occurrence_overrides.push({plan_id:item.plan_id,original_date:item.original_date,scheduled_at:new Date(item.at+86400000).toISOString(),status:index?'skipped':'planned',logged_jab_id:null});
  }
  const event=(kind,id,action,n,after)=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,request_id:`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`,actor_kind:'coach',actor_ref:'C7Q2',occurred_at:FIXTURE_NOW-n*3600000,entity_kind:kind,entity_id:id,action,attribution:owner?'Anna, dietitian (anna@example.test)':'you (planning coach)',...(owner?{actor_email:'anna@example.test',actor_label:'Anna, dietitian'}:{}),before_json:'null',after_json:JSON.stringify(after)});
  data.change_attribution=[event('plan',data.plans[0].id,'edited',1,{start_date:data.plans[0].start_date,local_time:data.plans[0].local_time,timezone:data.plans[0].timezone}),event('custom_medication',custom.id,'edited',2,{name:custom.name,half_life:30,tmax:3,bioavailability:.7}),event('site',data.sites[0].id,'added',3,{name:data.sites[0].name}),event('effect',data.effect_types[0].id,'added',4,{name:data.effect_types[0].name}),event('occurrence',upcoming[0].id,'moved',5,{scheduled_at:new Date(upcoming[0].at+86400000).toISOString(),timezone:upcoming[0].timezone})];
  data.change_history={events:[...data.change_attribution,{...event('plan','earlier-plan','created',6,{start_date:'2030-03-10'}),actor_kind:'deleted_coach',actor_ref:'D4L8',attribution:'Deleted coach D4L8'}],next_cursor:null};
  if(!owner)data.view_context={id:'coach:'+link.id,shared_name:link.shared_name,coach_rename:link.coach_rename,picker_code:link.picker_code,role:'planning',link_version:1,subject_revision:5,checked_at:FIXTURE_NOW};
  return data;
}
