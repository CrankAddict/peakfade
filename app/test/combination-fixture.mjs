// dose-text-1 (Glemway/CagriSema step 4): one made-up account with the combination switch on, as CP3 and CP4's tests
// turn it on (createApp combinationEnabled), seen on Tue 1 Dec 2026 at 13:00 in Copenhagen. Doses of Glemway (1.7),
// CagriSema (1) and Wegovy (2.4), a Glemway plan (1.7, then 2.4 from 15 Dec) and a Wegovy plan, both due at 12:30
// and 12:45 today. `data` is the app's bootstrap, so every renderer draws what the server sends.
import assert from 'node:assert/strict';
import { createApp } from '../server/worker.js';
import { APP_CAPABILITIES } from '../public/lib/session.js';
import { database } from './d1.mjs';

export const COMBO_NOW=Date.parse('2026-12-01T12:00:00Z'),COMBO_ZONE='Europe/Copenhagen',NBSP=' ';
export const COMBO_DOSES=[['glemway','2026-11-30T08:00:00.000Z',1.7],['cagrisema','2026-11-23T08:00:00.000Z',1],['wegovy','2026-11-16T08:00:00.000Z',2.4]];
const plan=(medication_id,local_time,dose,steps=[])=>({medication_id,rule:'interval',interval_days:7,local_time,timezone:COMBO_ZONE,start_date:'2026-12-01',end_date:null,max_count:null,dose,fold:'earlier',weekdays:[],dates:[],steps});
export const COMBO_PLANS=[plan('glemway','12:30',1.7,[{from_date:'2026-12-15',dose:2.4}]),plan('wegovy','12:45',2.4)];

export async function combinationAccount(t,{now=COMBO_NOW,doses=COMBO_DOSES,plans=COMBO_PLANS,enabled=true}={}) {
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'dose-text@example.test',verified:true}),now:()=>now,combinationEnabled:enabled});
  // dose-enable-1: as the app does (session.js), every call says what this app can show.
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),'X-Peakfade-Capabilities':APP_CAPABILITIES},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  await call('settings','PUT',{timezone:COMBO_ZONE,time_format:'24'});
  const ids={};
  for(const [medication_id,occurred_at,dose] of doses){const made=await call('jabs','POST',{medication_id,occurred_at,timezone:COMBO_ZONE,dose,site_id:'site-1',notes:''});assert.equal(made.status,201,JSON.stringify(made.data));ids[medication_id]=made.data.id;}
  for(const p of plans){const made=await call('plans','POST',p);assert.equal(made.status,201,JSON.stringify(made.data));ids['plan:'+p.medication_id]=made.data.id;}
  const data=(await call('bootstrap')).data;
  return {DB,call,ids,data,now,jab:id=>data.jabs.find(j=>j.id===ids[id]),plan:id=>data.plans.find(p=>p.id===ids['plan:'+id])};
}

// dose-plans-1 (Glemway/CagriSema step 6): a weekly Glemway plan on Tuesdays at 09:00 from 10 Nov to 29 Dec 2026 (1.7,
// then 2.4 from 15 Dec), seen on Wed 2 Dec 2026 at 13:00 in Copenhagen. Its doses of 10 Nov to 1 Dec are logged from the
// plan (linked), 8 Dec is moved to Wed 9 Dec at 18:00 and 15 Dec is skipped; 22 and 29 Dec are planned. Nausea is logged
// the day after each of the first three doses and this morning. `wegovy` adds three earlier Wegovy doses, a switch.
export const PLAN_NOW=Date.parse('2026-12-02T12:00:00Z');
export const GLEMWAY_PLAN=Object.freeze({...plan('glemway','09:00',1.7,[{from_date:'2026-12-15',dose:2.4}]),start_date:'2026-11-10',end_date:'2026-12-29'});
export const LINKED_DATES=Object.freeze(['2026-11-10','2026-11-17','2026-11-24','2026-12-01']);
export const WEGOVY_BEFORE=Object.freeze([['wegovy','2026-10-20T08:00:00.000Z',2.4],['wegovy','2026-10-27T08:00:00.000Z',2.4],['wegovy','2026-11-03T08:00:00.000Z',2.4]]);
export async function glemwayPlanAccount(t,{now=PLAN_NOW,wegovy=false,enabled=true}={}) {
  const account=await combinationAccount(t,{now,doses:wegovy?WEGOVY_BEFORE:[],plans:[GLEMWAY_PLAN],enabled}),planId=account.ids['plan:glemway'];
  const ok=async(path,method,body,status=200)=>{const made=await account.call(path,method,body);assert.equal(made.status,status,`${path}: ${JSON.stringify(made.data)}`);return made.data;};
  for(const date of LINKED_DATES)await ok(`occurrences/${planId}:${date}`,'POST',{jab:{medication_id:'glemway',occurred_at:`${date}T08:05:00.000Z`,timezone:COMBO_ZONE,dose:1.7,site_id:'site-1',notes:''}},201);
  await ok(`occurrences/${planId}:2026-12-08`,'PUT',{action:'move',date:'2026-12-09',time:'18:00'});
  await ok(`occurrences/${planId}:2026-12-15`,'PUT',{action:'skip'});
  const nausea=(await ok('bootstrap','GET')).effect_types.find(type=>type.name==='Nausea').id;
  for(const at of ['2026-11-11T09:00:00.000Z','2026-11-18T09:00:00.000Z','2026-11-25T09:00:00.000Z','2026-12-02T07:00:00.000Z'])
    await ok('side-effects','POST',{occurred_at:at,effect_id:nausea,severity:1,notes:'',timezone:COMBO_ZONE},201);
  const data=await ok('bootstrap','GET');
  return {...account,data,planId,plan:data.plans.find(p=>p.id===planId)};
}

// dose-reports-1 (Glemway/CagriSema step 7): made-up dose histories for the report, Recap and symptom context, seen at
// PLAN_NOW (Wed 2 Dec 2026, 13:00 in Copenhagen). Doses on Tuesdays at 08:00 UTC. GLEMWAY_ONLY: Glemway 1.7 from 27 Oct,
// then 2.4 from 24 Nov. SWITCHER: Wegovy 2.4 from 13 Oct to 3 Nov, then Glemway 2.4 from 10 Nov, the same number.
// BOTH_ENTRIES: CagriSema 1.7 on 10 and 17 Nov, then Glemway 1.7 on 24 Nov and 1 Dec, one product.
const tuesdays=(medication_id,days,dose)=>days.map(day=>[medication_id,`2026-${day}T08:00:00.000Z`,dose]);
export const GLEMWAY_ONLY=Object.freeze([...tuesdays('glemway',['10-27','11-03','11-10','11-17'],1.7),...tuesdays('glemway',['11-24','12-01'],2.4)]);
export const SWITCHER=Object.freeze([...tuesdays('wegovy',['10-13','10-20','10-27','11-03'],2.4),...tuesdays('glemway',['11-10','11-17','11-24','12-01'],2.4)]);
export const BOTH_ENTRIES=Object.freeze([...tuesdays('cagrisema',['11-10','11-17'],1.7),...tuesdays('glemway',['11-24','12-01'],1.7)]);
// Nausea the given number of days after each listed medicine's doses (at 09:00 UTC), and this morning when `today`.
export const nauseaAfter=(doses,days,{today=true}={})=>[...Object.entries(days).flatMap(([id,after])=>doses.filter(d=>d[0]===id).map(d=>new Date(Date.parse(d[1])+after*86400000+3600000).toISOString())),
  ...(today?['2026-12-02T07:00:00.000Z']:[])].filter(at=>Date.parse(at)<=PLAN_NOW);
export async function historyAccount(t,{doses,nausea=[],now=PLAN_NOW,enabled=true}={}) {
  const account=await combinationAccount(t,{now,doses,plans:[],enabled});
  const ok=async(path,method,body,status=200)=>{const made=await account.call(path,method,body);assert.equal(made.status,status,`${path}: ${JSON.stringify(made.data)}`);return made.data;};
  const effect=(await ok('bootstrap','GET')).effect_types.find(type=>type.name==='Nausea').id;
  for(const at of nausea)await ok('side-effects','POST',{occurred_at:at,effect_id:effect,severity:1,notes:'',timezone:COMBO_ZONE},201);
  return {...account,data:await ok('bootstrap','GET')};
}
