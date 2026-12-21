// dose-export-1 (Glemway/CagriSema step 9): made-up accounts and every download of them, for the export tests. Every app
// module is loaded from `root` (this tree's app folder by default), so the same scenario can also run against an earlier
// tree: test/combination-export.test.mjs pins the SHA-256 of each switch-off download as the step 8 tree produced it.
// Fixed ids and clock; seen on Tue 1 Dec 2026 at 13:00 in Copenhagen.
import { createHash } from 'node:crypto';
export const EXPORT_NOW=Date.parse('2026-12-01T12:00:00Z');
export const APP_DOWNLOADS=Object.freeze(['data.json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv','coach-notes.csv']);
export const API_DOWNLOADS=Object.freeze(['json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv']);
const SECRET='test-only-cursor-secret-000000000000000000000';
const LINK='00000000-0000-4000-8000-0000000000c1';
const ZONE='Europe/Copenhagen';
// Accounts: `switcher` Wegovy 2.4 mg on 27 Oct and 3 Nov, then Glemway 2.4 mg/2.4 mg on 10, 17 and 24 Nov, with nausea and a
// Glemway plan; `single` Wegovy only; `iu` an IU medicine with Ozempic; `iucombo` an IU medicine with Glemway.
const DOSES={
  switcher:[['w1','2026-10-27','wegovy',2.4],['w2','2026-11-03','wegovy',2.4],['g1','2026-11-10','glemway',2.4],['g2','2026-11-17','glemway',2.4],['g3','2026-11-24','glemway',2.4]],
  single:[['s1','2026-11-10','wegovy',1.7],['s2','2026-11-17','wegovy',2.4]],
  iu:[['i1','2026-11-17','ozempic',1],['i2','2026-11-18',null,5000]],
  iucombo:[['c1','2026-11-17','glemway',1.7],['c2','2026-11-18',null,5000]],
};
export const ACCOUNTS=Object.freeze(Object.keys(DOSES));
export function seedAccounts(sql){
  const insert=(table,values)=>sql.prepare(`INSERT INTO ${table}(${Object.keys(values).join(',')}) VALUES(${Object.keys(values).map(()=>'?').join(',')})`).run(...Object.values(values));
  for(const uid of [...ACCOUNTS,'coach']){
    insert('users',{user_id:uid,email:uid+'@example.test',created_at:'2026-10-01T08:00:00.000Z'});insert('settings',{user_id:uid,timezone:ZONE});
    if(uid==='coach')continue;
    insert('sites',{user_id:uid,id:'site',name:'Abdomen',position:0});
    insert('effect_types',{user_id:uid,id:'nausea',name:'Nausea',builtin:0});
    if(uid.startsWith('iu'))insert('custom_medications',{user_id:uid,id:'iu-med',name:'Unit medicine',route:'Injection',half_life:20,tmax:4,bioavailability:0.7,dose_unit:'IU'});
    for(const [id,day,brand,dose] of DOSES[uid])insert('jabs',{user_id:uid,id,occurred_at:day+'T08:00:00.000Z',substance_id:brand?'semaglutide':null,brand_id:brand,custom_id:brand?null:'iu-med',dose,site_id:'site',notes:'Dose '+id,timezone:ZONE});
    for(const [id,at] of [['e1','2026-11-04T09:00:00.000Z'],['e2','2026-11-11T09:00:00.000Z'],['e3','2026-11-25T09:00:00.000Z']])
      insert('side_effects',{user_id:uid,id,occurred_at:at,type:'Nausea',severity:1,effect_id:'nausea',notes:'',timezone:ZONE});
    insert('weights',{user_id:uid,id:'weight',occurred_at:'2026-11-20T07:00:00.000Z',kg:84.2,timezone:ZONE});
    insert('vials',{user_id:uid,id:'pen',type:'Pen',name:'Wegovy pen',brand_id:'wegovy',total_mg:9.6,total_ml:3,active:1});
    if(uid==='switcher'){
      insert('plans',{user_id:uid,id:'plan',substance_id:'semaglutide',brand_id:'glemway',rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-12-01',dose:2.4});
      insert('plan_steps',{user_id:uid,plan_id:'plan',from_date:'2026-12-15',dose:1.7});
    }
  }
  sql.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(LINK,'switcher','coach','Shared person','',1,'CD12','EF34',EXPORT_NOW);
  sql.prepare('INSERT INTO coach_api_permissions VALUES(?,?,?)').run(LINK,1,EXPORT_NOW);
}
// Every download of every account, as text: the app's own (exportData), the person's /v1 exports, a coach's shared ones
// (the switcher only) and MCP export_records' compact and CSV pages, each read with the switch as given. Each request's
// own ids and the API key's records (api_access, random) are left out; everything else is the downloaded bytes.
export async function downloadSet(root=new URL('../',import.meta.url),{combinationEnabled=false}={}){
  const load=path=>import(new URL(path,root));
  const [{database},{exportData},{createApiReader},{mutateRecord},{manageKeys},{MCP_SECTIONS},{MCP_PAGE_BYTES}]=await Promise.all(
    ['test/d1.mjs','server/export.js','server/api-reads.js','server/worker.js','server/api-keys.js','server/mcp-compact.js','server/mcp.js'].map(load));
  const db=database(),out={};
  try{
    seedAccounts(db.sqlite);
    for(const uid of ACCOUNTS)for(const id of APP_DOWNLOADS)
      out[`app ${uid} ${id}`]=await (await exportData({request:new Request('https://app.peakfade.com/api/export/'+id),db,uid,id,now:()=>EXPORT_NOW,combinationEnabled})).text();
    const key=async uid=>(await manageKeys({request:new Request('https://app.peakfade.com/api/access-grants',{method:'POST'}),db,uid,at:EXPORT_NOW,
      body:{name:'Export reader',can_read:true,can_write:false,can_delete:false,people:[uid==='coach'?'coach:'+LINK:'self']}})).key;
    // MCP's reader, as server/mcp.js builds it for export_records: compact options for every format, with its page budget.
    const readers={rest:createApiReader({enabled:true,now:()=>EXPORT_NOW,mutate:mutateRecord,combinationEnabled}),
      mcp:createApiReader({enabled:true,now:()=>EXPORT_NOW,mutate:mutateRecord,combinationEnabled,pageBytes:MCP_PAGE_BYTES,compact:{include:[...MCP_SECTIONS].sort()}})};
    const read=async(reader,secret,context,format)=>{
      const response=await readers[reader](new Request(`https://api.peakfade.com/v1/subjects/${encodeURIComponent(context)}/exports/${format}`,{headers:{Authorization:'Bearer '+secret}}),{DB:db,API_CURSOR_SECRET:SECRET});
      const body=await response.json();if(response.status!==200)throw Error(`${reader} ${context} ${format}: ${response.status} ${JSON.stringify(body)}`);
      if(body.next_cursor)throw Error(`${reader} ${context} ${format}: more than one page`);
      const data=structuredClone(body.data);if(data?.content?.api_access)data.content.api_access=null;
      return typeof data?.content==='string'?data.content:JSON.stringify(data);
    };
    for(const uid of ['switcher','single']){const secret=await key(uid);for(const format of API_DOWNLOADS)out[`rest ${uid} ${format}`]=await read('rest',secret,'self',format);
      out[`mcp ${uid} compact`]=await read('mcp',secret,'self','json');for(const format of ['jabs.csv','side-effects.csv'])out[`mcp ${uid} ${format}`]=await read('mcp',secret,'self',format);}
    const coach=await key('coach');
    for(const format of API_DOWNLOADS)out[`rest coach ${format}`]=await read('rest',coach,'coach:'+LINK,format);
    out['mcp coach compact']=await read('mcp',coach,'coach:'+LINK,'json');
  }finally{db.close();}
  return out;
}
export const sha=text=>createHash('sha256').update(text).digest('hex');
