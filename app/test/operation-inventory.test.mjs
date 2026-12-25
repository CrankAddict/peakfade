import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createApp } from '../server/worker.js';
import { populated0017, NOW,currentRetention } from './coach-fixtures.mjs';
import { classifyOperation, matchingOperations, OPERATION_INVENTORY, OPERATION_CLASSES, inventorySummary } from '../server/operation-inventory.js';
const implemented=OPERATION_INVENTORY.filter(r=>r.implemented&&r.path.startsWith('/api/'));
// The closed external dispatcher has its own API permission matrix; this
// inventory covers the app's /api surface and shared mutation handlers.
const sources=Object.fromEntries(readdirSync(new URL('../server/',import.meta.url)).filter(n=>n.endsWith('.js')&&!['operation-inventory.js','api-policy.js','api-writes.js'].includes(n)).map(n=>[n,readFileSync(new URL('../server/'+n,import.meta.url),'utf8')]));
const quoted=text=>[...text.matchAll(/['"]([^'"]+)['"]/g)].map(m=>m[1]);
// Derive route families independently from the dispatcher, delegated resource
// handlers, the logs table map and exact auth paths. Unknown additions must be
// paired with an inventory declaration, not just a new inventory-only test.
function sourceFamilies(files){
  const found=new Set();
  for(const source of Object.values(files)){
    const resources=source.match(/COACH_RESOURCES = Object.freeze\(\[([^\]]+)\]/);
    if(resources)quoted(resources[1]).forEach(v=>found.add(v));
    for(const m of source.matchAll(/(?<![.\w])resource\s*===?\s*['"]([^'"]+)['"]/g))found.add(m[1]);
    for(const m of source.matchAll(/\[([^\]]+)\]\.includes\(resource\)/g))quoted(m[1]).forEach(v=>found.add(v));
    for(const m of source.matchAll(/const tables=\{([^}]+)\},table=tables\[resource\]/g))
      for(const entry of m[1].split(','))found.add(entry.split(':')[0].replaceAll("'",''));
    for(const m of source.matchAll(/['"]\/api\/([^/'"]+)(?:\/[^'"]*)?['"]/g))found.add(m[1]);
  }
  return [...found].sort();
}
function sourceCoverage(files,inventory=implemented){
  assert.deepEqual(sourceFamilies(files),[...new Set(inventory.map(r=>r.path.split('/')[2]))].sort());
  const auth=[...files['own-login.js'].matchAll(/['"](\/api\/auth\/[^/'"]+)['"]/g)].map(m=>m[1]);
  assert.deepEqual(auth.sort(),inventory.filter(r=>r.path.startsWith('/api/auth/')).map(r=>r.path).sort());
  const exports=quoted(files['export.js'].match(/if\(!\[([^\]]+)\]\.includes\(id\)/)[1]);
  assert.deepEqual(exports.sort(),inventory.filter(r=>r.path.startsWith('/api/export/')).map(r=>r.path.split('/').at(-1)).sort());
  const actions=[...new Set([...files['planner-api.js'].matchAll(/\[([^\]]+)\]\.includes\(body\??\.action\)/g)].flatMap(m=>quoted(m[1])))].sort();
  actions.push(...[...files['planner-api.js'].matchAll(/body\?\.action==='(note)'/g)].map(m=>m[1]));actions.sort();
  const declared=[...new Set(inventory.filter(r=>r.path==='/api/occurrences/:id'&&r.method==='PUT'&&r.variant!=='due_card').map(r=>r.variant.startsWith('reset')?'reset':r.variant))].sort();
  assert.deepEqual(actions,['keep','link','move','note','reset','skip','unlink']);
  assert.deepEqual(actions,declared);
}
test('inventory covers dispatcher resource families, exact downloads/auth and occurrence actions; new dispatcher routes fail coverage',()=>{
  sourceCoverage(sources);
  for(const action of ['link','unlink','keep'])assert.throws(()=>sourceCoverage(sources,implemented.filter(r=>r.id!=='occurrences.'+action)));
  assert.throws(()=>sourceCoverage({...sources,'worker.js':sources['worker.js']+"\nif(resource==='future-route')return json({ok:true});"}));
  assert.throws(()=>sourceCoverage(sources,implemented.filter(r=>r.path!=='/api/export/appetite.csv')));
  assert.throws(()=>sourceCoverage({...sources,'planner-api.js':sources['planner-api.js'].replace("['move','skip','reset']","['move','skip','reset','log']")}));
});
function context(row){
  const body={},facts={};
  if(row.id==='check-ins.quick')body.mode='quick';
  if(row.id.startsWith('appetite.'))Object.assign(body,row.variant==='delete'?{hunger:null,cravings:null}:{hunger:'some'});
  if(row.variant==='name_only')body.name='New name';
  if(row.variant==='with_settings')Object.assign(body,{name:'New name',position:1});
  if(row.variant==='archive')body.active=0;
  if(row.variant==='edit_or_unarchive')Object.assign(body,{name:'Updated',active:1});
  if(row.id.startsWith('medications.'))facts.medicationKind=row.variant;
  if(row.id.startsWith('occurrences.')&&row.method==='PUT'){
    body.action=row.variant.startsWith('reset')?'reset':row.variant;facts.occurrenceState=row.variant==='reset_other'?'done':'moved';
  }
  if(row.id.startsWith('add-jab.'))facts.jabFlow=row.variant;
  if(row.id==='plans.end')body.action='end';
  if(row.id==='plans.note')body.action='note';
  return {method:row.method,path:row.path.replace(':id','record'),body,facts,...(row.variant==='due_card'?{source:'due-card'}:{})};
}
test('every declared method/path/action matches exactly one class; duplicate and missing declarations are rejected',()=>{
  assert.equal(new Set(OPERATION_INVENTORY.map(r=>r.id)).size,OPERATION_INVENTORY.length);
  for(const row of OPERATION_INVENTORY.filter(r=>r.path!=='/*')){
    assert.ok(Object.hasOwn(OPERATION_CLASSES,row.operationClass));const request=context(row);
    assert.equal(classifyOperation(request).id,row.id);
    assert.throws(()=>classifyOperation(request,[...OPERATION_INVENTORY,{...row,operationClass:'owner_write'}]),/Ambiguous/);
    assert.throws(()=>classifyOperation(request,OPERATION_INVENTORY.filter(r=>r!==row)),/Unclassified/);
  }
  for(const [method,path] of [['PATCH','/api/jabs'],['GET','/api/sites/id'],['DELETE','/api/check-ins'],['HEAD','/api/bootstrap'],['GET','/api/plans/id/extra'],['GET','/api/export/secret.csv']])assert.throws(()=>classifyOperation({method,path}));
  assert.equal(classifyOperation({method:'GET',path:'/sw.js'}).operationClass,'static');
  assert.throws(()=>classifyOperation({method:'POST',path:'/api/auth/sign-out/'}));
  assert.throws(()=>classifyOperation({method:'POST',path:'/api//auth/sign-out'}));
  assert.equal(classifyOperation({method:'GET',path:'/api/jabs/'}).operationClass,'subject_read');
  console.log('Operation inventory counts:',JSON.stringify(inventorySummary()));
});
test('mixed operation classification preserves independent Read, Write, Delete and app-only boundaries',()=>{
  const cls=(method,path,body={},facts={})=>classifyOperation({method,path,body,facts}).operationClass;
  for(const flow of ['log','log_and_plan','plan'])assert.equal(cls('POST','/api/add-jab',{}, {jabFlow:flow}),'owner_write');
  assert.throws(()=>cls('POST','/api/add-jab'));
  assert.equal(cls('POST','/api/occurrences/p:2030-03-13'),'owner_write');
  for(const action of ['link','unlink'])for(const source of [undefined,'due-card'])assert.equal(classifyOperation({method:'PUT',path:'/api/occurrences/not-a-date',body:{action},source}).operationClass,'owner_write');
  for(const state of ['moved','skipped'])assert.equal(cls('PUT','/api/occurrences/p:2030-03-13',{action:'reset'},{occurrenceState:state}),'plan_write');
  assert.equal(cls('PUT','/api/occurrences/p:2030-03-13',{action:'reset'},{occurrenceState:'done'}),'owner_write');
  assert.throws(()=>cls('PUT','/api/occurrences/p:2030-03-13',{action:'reset'}));
  assert.throws(()=>cls('PUT','/api/medications/m',{custom:true}));
  assert.equal(cls('PUT','/api/medications/m',{halfLife:30,tmax:3,F:.7},{medicationKind:'custom'}),'custom_medication_write');
  assert.equal(cls('PUT','/api/medications/m',{}, {medicationKind:'built_in'}),'owner_write');
  assert.equal(cls('PUT','/api/appetite/2030-03-13',{hunger:null,cravings:null}),'single_delete');
  assert.throws(()=>cls('PUT','/api/appetite/2030-03-13',{hunger:null}));
  assert.equal(cls('PUT','/api/appetite/2030-03-13',{hunger:null},{appetite:{hunger:'some',cravings:null}}),'single_delete');
  assert.equal(cls('PUT','/api/appetite/2030-03-13',{hunger:null},{appetite:{cravings:'some'}}),'owner_write');
  for(const resource of ['sites','effects']){
    assert.equal(cls('POST','/api/'+resource,{name:'New'}),'taxonomy_add');
    assert.equal(cls('POST','/api/'+resource,{name:'New',active:0}),'owner_write');
    assert.equal(cls('PUT','/api/'+resource+'/id',{name:'Name',active:0}),'single_delete');
    assert.equal(cls('PUT','/api/'+resource+'/id',{name:'Name',active:1}),'owner_write');
    assert.equal(cls('DELETE','/api/'+resource+'/id'),'single_delete');
  }
  for(const route of implemented.filter(r=>r.id.startsWith('export.')))assert.deepEqual(OPERATION_CLASSES[route.operationClass],{owner:true,watch:false,planning:false,key:['read']});
  for(const name of ['bulk_delete','account','coach_management','session'])assert.deepEqual(OPERATION_CLASSES[name].key,[]);
  assert.deepEqual(OPERATION_CLASSES.single_delete.key,['delete']);assert.deepEqual(OPERATION_CLASSES.owner_write.key,['write']);
});
test('independent HTTP method/path sweep rejects any successful unclassified or ambiguous dispatcher operation; new APIs remain unavailable',async t=>{
  const DB=populated0017(t);DB.sqlite.exec(readFileSync(new URL('../migrations/0018_coach_access.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0019_reminders.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0020_account_email.sql',import.meta.url),'utf8'));
  currentRetention(DB);
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>NOW});
  let accepted=0;
  const paths=sourceFamilies(sources).filter(p=>p!=='auth').flatMap(p=>['/api/'+p,'/api/'+p+'/record']);
  paths.push(...implemented.filter(r=>r.path.startsWith('/api/export/')).map(r=>r.path));
  // Derived from source families, NOT just the declared inventory's methods.
  for(const path of paths)for(const method of ['GET','POST','PUT','DELETE','PATCH','HEAD','OPTIONS']){
    const response=await app.fetch(new Request('https://peakfade.test'+path,{method,headers:{'Content-Type':'application/json'},...(['GET','HEAD'].includes(method)?{}:{body:'{}'})}),{DB});
    if(response.status<400){accepted++;assert.equal(matchingOperations({method,path,body:{}}).filter(r=>r.implemented).length,1,method+' '+path);}
  }
  assert.ok(accepted>=18,'Exercise actual existing dispatch, not only rejection paths');
  for(const row of OPERATION_INVENTORY.filter(r=>!r.implemented)){
    const {path,method}=context(row),response=await app.fetch(new Request('https://peakfade.test'+path,{method,headers:{'Content-Type':'application/json'},...(method==='GET'?{}:{body:'{}'})}),{DB});
    assert.equal(response.status,404,row.id);
  }
});
