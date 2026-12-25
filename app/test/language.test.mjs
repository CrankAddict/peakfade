// i18n-4-3: the language saved on the account (42a) and how a language is chosen; email and push by the stored language;
// the language a consent was shown in; and the pseudo-language chosen through that same path for emails, push and the
// reminder preview (the screens: test/i18n.test.mjs). Decision 99's session decisions are in test/session.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createContext, runInContext } from 'node:vm';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { OPERATION_CLASSES, classifyOperation } from '../server/operation-inventory.js';
import { CONSENT_VERSIONS, bindConsent } from '../public/lib/consent.js';
import { LANGUAGES, LANGUAGE_KEY, languageCode, headerLanguages, browserLanguages, chooseLanguage, deviceLanguage, rememberedLanguage, rememberLanguage, textsFor, fillText } from '../public/lib/language.js';
import { CATALOGS, translatorFor, viewerTranslator, i18nOf } from '../public/lib/i18n/labels.js';
import { english } from '../public/lib/i18n/translator.js';
import { EN } from '../public/lib/i18n/en/index.js';
import { leftoverEnglish, pseudoCatalog, pseudoText } from './i18n-check.mjs';
import { EMAIL_TEXT, HELP_LINE, REMINDER_SETTINGS_LINE, inactiveEmail, accountEmail, loginEmail, reminderEmail, coachInviteEmail, supportEmail, supportCopyEmail } from '../server/email.js';
import { REMINDER_WORDS, REMINDER_TEXTS, REMINDER_DEFAULTS, pushName, neutralReminder } from '../public/lib/reminders.js';
import { pushMessage } from '../server/reminders.js';
import { reminderPreview } from '../public/lib/reminders-ui.js';
import { SUPPORT_TOPICS } from '../public/lib/support.js';
import { reminderFixture } from '../scripts/reminders-fixtures.mjs';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const NOW=Date.parse('2030-03-14T12:00:00Z');
// A test language registered beside English: the pseudo-language (every English letter replaced, about 35% longer).
const XX=['en','xx'],PSEUDO_CATALOGS={...CATALOGS,xx:{catalog:pseudoCatalog(),locale:'el'}};
const storage=(value,{fail=false}={})=>{const items=new Map(value===undefined?[]:[[LANGUAGE_KEY,value]]);return {items,
  getItem:key=>{if(fail)throw new Error('blocked');return items.get(key)??null;},setItem:(key,v)=>{if(fail)throw new Error('blocked');items.set(key,String(v));},removeItem:key=>{if(fail)throw new Error('blocked');items.delete(key);}};};

test('42a: the language is chosen from the saved preference, then this device, then the browser, then English; unknown or unsupported values are passed over',()=>{
  assert.deepEqual(LANGUAGES,['en']);assert.deepEqual(Object.keys(CATALOGS),LANGUAGES,'one catalog per shipped language');
  // [case, saved, device, browser, result with English only, result with a second language xx]
  const CASES=[
    ['none (first visit, nothing known)',null,null,[],'en','en'],
    ['browser only',null,null,['xx-YY','en-GB'],'en','xx'],
    ['browser, English first',null,null,['en-US','xx'],'en','en'],
    ['device before browser',null,'xx',['en-GB'],'en','xx'],
    ['device English before browser',null,'en',['xx'],'en','en'],
    ['saved before device and browser (after sign-in)','xx','en',['en'],'en','xx'],
    ['saved English (an existing account) keeps English','en','xx',['xx'],'en','en'],
    ['saved nothing yet (a new account) follows the device','' ,'xx',[],'en','xx'],
    ['unknown saved value','zz','xx',[],'en','xx'],
    ['unsupported saved value (a language not shipped)','es',null,['es-AR','es'],'en','en'],
    ['malformed values',42,{lang:'xx'},[null,'',' ','x'.repeat(40),'*'],'en','en'],
    ['case and region',null,'XX_yy',[],'en','xx'],
  ];
  for(const [name,saved,device,browser,en,xx] of CASES){
    assert.equal(chooseLanguage({saved,device,browser}),en,name);
    assert.equal(chooseLanguage({saved,device,browser},XX),xx,name+' (with xx)');
  }
  assert.equal(chooseLanguage(),'en');assert.equal(languageCode('en-GB'),'en');assert.equal(languageCode('fr'),null);assert.equal(languageCode(undefined),null);
  // Before sign-in (sign-in and undo pages): this device, then the browser, then English. Storage may fail.
  assert.equal(deviceLanguage({storage:storage('xx'),navigator:{languages:['en']}},XX),'xx');
  assert.equal(deviceLanguage({storage:storage(),navigator:{languages:['xx-YY'],language:'en'}},XX),'xx');
  assert.equal(deviceLanguage({storage:storage('xx',{fail:true}),navigator:{language:'xx'}},XX),'xx','a blocked storage is passed over');
  assert.equal(deviceLanguage({storage:storage('xx')}),'en','only shipped languages');assert.equal(deviceLanguage(),'en');
  assert.deepEqual(browserLanguages({languages:['es-AR','en'],language:'es-AR'}),['es-AR','en','es-AR']);assert.deepEqual(browserLanguages(null),[]);
  // The Worker reads the browser's languages from Accept-Language, most preferred first; q=0 and * are not languages.
  assert.deepEqual(headerLanguages('es-AR,es;q=0.9,en;q=0.8,*;q=0.5,fr;q=0'),['es-AR','es','en']);
  assert.deepEqual(headerLanguages('en;q=0.2, xx'),['xx','en']);assert.deepEqual(headerLanguages(null),[]);assert.deepEqual(headerLanguages(''),[]);
  // This device remembers a choice like the theme, and forgets it; a blocked storage never throws.
  const s=storage();rememberLanguage(s,'xx');assert.equal(rememberedLanguage(s),'xx');assert.equal(s.items.get('peakfade.language'),'xx');
  rememberLanguage(s,null);assert.equal(rememberedLanguage(s),null);rememberLanguage(storage(undefined,{fail:true}),'xx');assert.equal(rememberedLanguage(null),null);
  // The translator: English is the one shared translator; a language without a catalog is English.
  assert.equal(translatorFor('en'),english);assert.equal(translatorFor('zz'),english);assert.equal(translatorFor('xx'),english,'xx is not shipped');
  const xx=translatorFor('xx',PSEUDO_CATALOGS);assert.equal(xx.lang,'xx');assert.equal(xx.locale,'el');assert.equal(xx.t('common.save'),pseudoText('Save'));
  assert.equal(viewerTranslator(),english);assert.equal(viewerTranslator({saved:'xx',storage:storage('en'),browser:['en']},PSEUDO_CATALOGS).lang,'xx');
  assert.equal(viewerTranslator({saved:null,storage:storage('xx')},PSEUDO_CATALOGS).lang,'xx');assert.equal(viewerTranslator({saved:'en',storage:storage('xx')},PSEUDO_CATALOGS),english);
  // Before data the app passes the viewer's translator as i18nOf's fallback; loaded data carries its own.
  assert.equal(i18nOf(null),english);assert.equal(i18nOf(null,xx),xx);assert.equal(i18nOf({i18n:english},xx),english);
  // Texts kept by language: a language's own, else English.
  assert.equal(textsFor({en:'E',xx:'X'},'xx'),'X');assert.equal(textsFor({en:'E'},'xx'),'E');assert.equal(textsFor({en:'E'},null),'E');assert.equal(textsFor({en:'E'},'toString'),'E');
  assert.equal(fillText('{a} and {b} {c}',{a:1,b:undefined}),'1 and undefined {c}','as a template literal writes values');
});

// A fresh app on the test database; existing:true makes an account as it was before migration 0039 (no language given).
function app(t,{existing=false,DB=database()}={}) {
  t.after(()=>DB.close());
  if(existing)DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('owner','owner@example.test'); INSERT INTO settings(user_id) VALUES('owner')");
  const worker=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>NOW});
  const call=async(path,method='GET',body,headers={})=>{const r=await worker.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB,AUTH_MODE:'access'});return {status:r.status,body:await r.json()};};
  return {DB,call,saved:()=>DB.sqlite.prepare("SELECT language FROM settings WHERE user_id=(SELECT user_id FROM users WHERE email='owner@example.test')").get()?.language};
}
test('the saved language: a new account has none, an existing account reads English; /api/language reads and writes it, refusing anything the app does not ship',async t=>{
  const fresh=app(t);
  assert.deepEqual(await fresh.call('language'),{status:200,body:{language:null,languages:['en']}},'a new account has chosen nothing');
  assert.equal(fresh.saved(),null);
  const old=app(t,{existing:true});
  assert.deepEqual((await old.call('language')).body,{language:'en',languages:['en']},'an account from before 0039 stays English');
  assert.deepEqual(await fresh.call('language','PUT',{language:'en'}),{status:200,body:{language:'en',languages:['en']}});assert.equal(fresh.saved(),'en');
  for(const value of ['es','EN','en-GB','',null,7,{},['en']]){
    assert.deepEqual(await old.call('language','PUT',{language:value}),{status:400,body:{error:'Choose a language Peakfade offers.',code:'language_unsupported'}},JSON.stringify(value));
  }
  assert.deepEqual(await old.call('language','PUT',{}),{status:400,body:{error:'Choose a language Peakfade offers.',code:'language_unsupported'}});
  assert.deepEqual(await old.call('language','PUT',{language:'en',theme:'dark'}),{status:400,body:{error:'Unknown or invalid fields.',code:'unknown_fields'}});
  assert.equal((await old.call('language','DELETE',{})).status,405);assert.equal((await old.call('language/en')).status,404);
  assert.equal(old.saved(),'en','refusals change nothing');
  // Owner only: the inventory keeps coaches out (their roles have no planning right on these classes).
  for(const [method,cls] of [['GET','self_read'],['PUT','account']]){const row=classifyOperation({method,path:'/api/language'});assert.equal(row.operationClass,cls);assert.equal(OPERATION_CLASSES[cls].planning,false);assert.equal(OPERATION_CLASSES[cls].watch,false);}
  // The bootstrap and the consent read carry it; the settings the public API reads and writes do not.
  const boot=(await old.call('bootstrap')).body;assert.equal(boot.language,'en');assert.ok(!Object.hasOwn(boot.settings,'language'));
  assert.equal((await fresh.call('bootstrap')).body.language,'en');assert.equal((await app(t).call('bootstrap')).body.language,null);
  assert.equal((await old.call('consent')).body.language,'en');
  const settings=(await old.call('settings')).body;assert.ok(!Object.hasOwn(settings,'language'));
  assert.ok(!Object.hasOwn((await old.call('settings','PUT',{timezone:'UTC',time_format:'24'})).body,'language'));
  assert.equal((await old.call('settings','PUT',{timezone:'UTC',time_format:'24',language:'en'})).status,400,'Settings saves never carry the language');
  // The app's own download carries it with the other settings; entry deletion keeps it, account deletion removes it.
  const backup=(await old.call('export/data.json')).body;assert.equal(backup.tables.settings[0].language,'en');
  assert.equal((await old.call('delete-entries','POST',{confirmation:'DELETE'})).status,200);assert.equal(old.saved(),'en');
  assert.equal((await old.call('delete-account','POST',{confirmation:'DELETE'})).status,200);assert.equal(old.DB.sqlite.prepare('SELECT count(*) n FROM settings').get().n,0);
});
test('migration 0039 is additive on the baseline schema: two columns, no row rewritten, old rows read English and NULL; the new Worker needs it first',async t=>{
  const files=readdirSync(new URL('../migrations/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort();
  // 0040 (composition-2) follows; it only inserts catalog rows. 0041 (dose-pens-1) adds the pen columns of supplies, 0042 (early-dose-1) a new table.
  assert.deepEqual(files.slice(-5),['0038_optional_site.sql','0039_language.sql','0040_combination_products.sql','0041_combination_supplies.sql','0042_kept_doses.sql']);assert.equal(files.length,42);
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  for(const file of files.slice(0,files.indexOf('0039_language.sql'))){const text=read('../migrations/'+file);if(['0012_oral_usage.sql','0014_supplies_other.sql'].includes(file))sql.exec('BEGIN');sql.exec(text);if(['0012_oral_usage.sql','0014_supplies_other.sql'].includes(file))sql.exec('COMMIT');}
  sql.exec(`INSERT INTO users(user_id,email) VALUES('old','old@example.test');INSERT INTO settings(user_id,theme) VALUES('old','dark');
    INSERT INTO account_consent(user_id,policy_version,terms_version,accepted_at) VALUES('old','2026-11-18','2026-11-18','2026-11-20T10:00:00.000Z');`);
  const schema=()=>Object.fromEntries(sql.prepare("SELECT type||' '||name k,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY k").all().map(r=>[r.k,r.sql]));
  const columns=table=>sql.prepare(`SELECT name,type,"notnull",dflt_value FROM pragma_table_info('${table}')`).all().map(c=>({...c}));
  const rows=()=>Object.fromEntries(sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({name})=>[name,sql.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all().map(r=>({...r}))]));
  const before={schema:schema(),settings:columns('settings'),consent:columns('account_consent'),rows:rows()};
  sql.exec(read('../migrations/0039_language.sql'));
  const after={schema:schema(),settings:columns('settings'),consent:columns('account_consent'),rows:rows()};
  const changed=Object.keys(after.schema).filter(k=>after.schema[k]!==before.schema[k]);
  assert.deepEqual(changed,['table account_consent','table settings'],'only the two tables gain a column');
  assert.deepEqual(after.settings,[...before.settings,{name:'language',type:'TEXT',notnull:0,dflt_value:"'en'"}]);
  assert.deepEqual(after.consent,[...before.consent,{name:'language',type:'TEXT',notnull:0,dflt_value:null}]);
  for(const [table,list] of Object.entries(before.rows))assert.deepEqual(after.rows[table].map(({language,...rest})=>rest),list,table);
  assert.equal(after.rows.settings[0].language,'en','an old account reads English');assert.equal(after.rows.account_consent[0].language,null,'an older consent reads NULL');
  // The previous Worker inserts settings without a language (English); the new Worker inserts NULL for a new account.
  sql.exec("INSERT INTO users(user_id,email) VALUES('a','a@example.test'),('b','b@example.test');INSERT INTO settings(user_id) VALUES('a');INSERT INTO settings(user_id,language) VALUES('b',NULL)");
  assert.deepEqual(sql.prepare("SELECT user_id,language FROM settings WHERE user_id IN ('a','b') ORDER BY user_id").all().map(r=>({...r})),[{user_id:'a',language:'en'},{user_id:'b',language:null}]);
  assert.match(read('../migrations/0039_language.sql'),/^ALTER TABLE settings ADD COLUMN language TEXT DEFAULT 'en';$/m);
  assert.doesNotMatch(read('../migrations/0039_language.sql'),/UPDATE|DELETE|DROP|INSERT|CREATE TABLE|—/);
  // The new Worker without 0039: the bootstrap and the language read fail (500), so the migration goes first.
  const early=app(t,{DB:database({language:false}),existing:true});
  for(const path of ['bootstrap','language'])assert.deepEqual(await early.call(path),{status:500,body:{error:'Request could not be completed.'}},path);
});
test('consent records keep the language the screen was shown in; an older record reads NULL and a language never refuses a consent',async t=>{
  const consent=CONSENT_VERSIONS,record=h=>h.DB.sqlite.prepare("SELECT policy_version,terms_version,accepted_at,language FROM account_consent WHERE user_id='owner'").get();
  for(const [body,stored] of [[{language:'en'},'en'],[{},null],[{language:'xx'},null],[{language:7},null]]){
    const h=app(t,{DB:database({consented:false}),existing:true});
    const r=await h.call('consent','POST',{...consent,terms_accepted:true,health_consent:true,...body});
    assert.equal(r.status,200,JSON.stringify(body));assert.equal(record(h).language,stored,JSON.stringify(body));
    assert.deepEqual(r.body.consent,{...consent,accepted_at:new Date(NOW).toISOString()},'the consent read is unchanged');
    if(stored==='en'){
      // A repeat submit of the same versions keeps the first acceptance, its time and language.
      await h.call('consent','POST',{...consent,terms_accepted:true,health_consent:true});assert.equal(record(h).language,'en');
      assert.deepEqual((await h.call('export/data.json')).body.tables.account_consent,[{...consent,accepted_at:new Date(NOW).toISOString(),language:'en'}]);
    }
  }
  // The consent screen sends the language of the translator it was drawn with.
  const sent=[],listeners={},form={elements:{terms:{checked:true},health:{checked:true}},querySelector:s=>s==='[type="submit"]'?{}:{textContent:''},addEventListener:(k,fn)=>{listeners[k]=fn;}};
  bindConsent({querySelector:s=>s==='#consent-form'?form:{addEventListener(){}}},{versions:consent,api:async(...args)=>{sent.push(args);},accepted(){},signOut(){},deleteAccount(){},language:'en'});
  await listeners.submit({preventDefault(){}});assert.deepEqual(sent,[['consent','POST',{...consent,terms_accepted:true,health_consent:true,language:'en'}]]);
});

// Every string of a text table in the pseudo-language (placeholders kept), as round 5 will add Spanish.
const pseudoTable=value=>typeof value==='string'?pseudoText(value):Array.isArray(value)?Object.freeze(value.map(pseudoTable)):Object.freeze(Object.fromEntries(Object.entries(value).map(([k,v])=>[k,k==='locale'?'el':pseudoTable(v)])));
const XX_EMAIL={...EMAIL_TEXT,xx:pseudoTable(EMAIL_TEXT.en)},XX_REMINDER={...REMINDER_WORDS,xx:pseudoTable(REMINDER_WORDS.en)};
const ROOT='https://app.peakfade.com/',SETTINGS={timezone:'Europe/Copenhagen',time_format:'24'};
const row={id:'11111111-1111-4111-8111-111111111111',topic:'bug',message:'Ψ χ ω ψ φ υ τ σ ρ π ο ξ ν μ',app_details:JSON.stringify({app_version:'dose-readout-1',browser:'Unknown browser',browser_version:'',os:'Unknown OS',screen_width:390,screen_height:844,display_mode:'browser tab',theme:'dark',timezone:'Europe/Copenhagen'})};
// Every email and push text, each kind, for one language (with the texts tables to choose from).
function messages(language,{email=EMAIL_TEXT,reminder=REMINDER_WORDS}={}) {
  const job={kind:'reminder',event_key:'k',dose:2.5,scheduled_at:Date.parse('2030-03-14T16:00:00Z')},prefs={...REMINDER_DEFAULTS,text_index:1,full_details:1,language};
  const out={};
  for(const days of [30,7])out['inactive '+days]=inactiveEmail('a@example.test',{days,deletionAt:NOW,settings:{...SETTINGS,language}},ROOT,email);
  for(const kind of ['change_code','backup_code','changed','backup_added','backup_changed','backup_removed','backup_login'])out['account '+kind]=accountEmail('a@example.test',{kind,code:'123456',address:'b@example.test',at:NOW,settings:SETTINGS,language},email);
  out['account changed with undo']=accountEmail('a@example.test',{kind:'changed',address:'b@example.test',at:NOW,settings:SETTINGS,undoURL:ROOT+'account-undo#t',language},email);
  out.login=loginEmail('a@example.test','123456',language,email);
  for(const kind of ['reminder','again','coach','supply'])out['reminder email '+kind]=reminderEmail('a@example.test',kind,prefs,ROOT,email,reminder);
  out.invite=coachInviteEmail('a@example.test',{shared_name:'Κάπα',expires_at:'2030-03-21T12:00:00.000Z'},ROOT,language,email,reminder);
  out['support copy']=supportCopyEmail('a@example.test',row,language,email);
  for(const [kind,details] of [['reminder',{medicine:'Ozempic',dose_unit:'mg',time_format:'24',timezone:'Europe/Copenhagen'}],['again',{medicine:'Ζέτα',dose_unit:'IU',time_format:'12',timezone:'UTC'}],['coach',{}],['supply',{item:'Ozempic 2 mg'}]])
    for(const full_details of [0,1])out[`push ${kind} ${full_details}`]=pushMessage({...job,kind},{...prefs,full_details},{...details,language,texts:reminder});
  return out;
}
const text=mail=>[mail.subject,mail.text_body,mail.html_body,mail.body].filter(value=>typeof value==='string').join('\n');
test('email and push are worded by the stored language: English is unchanged for English, none and any unknown language; the support team\'s email stays English',()=>{
  const plain=messages(undefined),english=messages('en');
  for(const language of [null,'zz','es','toString'])assert.deepEqual(messages(language),english,String(language));
  assert.deepEqual(plain,english);
  // English pins (the differential in CHECKS compares every text with the baseline's on the same inputs).
  assert.equal(HELP_LINE,'Need help? Reply to this email or write to support@peakfade.com.');assert.equal(REMINDER_SETTINGS_LINE,'Change or turn off these emails in Settings > Reminders and notifications.');
  assert.equal(english.login.html_body,'<p>Your Peakfade sign-in code is <strong>123456</strong></p><p>Enter it in Peakfade within 10 minutes. This code can be used once.</p><p>If you did not request this code, you can ignore this email. Do not share the code with anyone.</p><p>Need help? Reply to this email or write to support@peakfade.com.</p>');
  assert.equal(english['push reminder 1'].body,'Ozempic 2.5 mg at 17:00. Did you take it?');assert.equal(english['push supply 1'].body,"You've started your last one: Ozempic 2 mg");
  assert.equal(english['push reminder 0'].body,'Reminder from Peakfade');assert.deepEqual(REMINDER_TEXTS,['Something you planned is due','Reminder from Peakfade','Time to check Peakfade']);
  assert.equal(english['support copy'].subject,'Peakfade support · Bug report · Ψ χ ω ψ φ υ τ σ ρ π ο ξ');
  assert.match(english['support copy'].text_body,/^This is a copy of the message you sent to Peakfade support\.\n\nTopic: Bug report\nAccount email: a@example\.test\nReference: 1{8}-[\s\S]*App details:\nPeakfade dose-readout-1, Unknown browser on Unknown OS, 390 × 844, browser tab, dark theme, time zone Europe\/Copenhagen\n\nNeed help\?/);
  assert.equal(supportEmail('a@example.test',row).to[0],'support@peakfade.com');
  // The Worker's English copies equal the catalog where the app shows the same words.
  assert.deepEqual(EMAIL_TEXT.en.topics,SUPPORT_TOPICS);for(const code of Object.keys(SUPPORT_TOPICS))assert.equal(EMAIL_TEXT.en.topics[code],EN['settings.support.topic.'+code],code);
  assert.equal(EMAIL_TEXT.en.supportDetailsLine.replace('{display}','{mode}'),EN['settings.support.details.line']);
  for(const [word,key] of [['Unknown browser','unknownBrowser'],['Unknown OS','unknownOs'],['installed app','installed'],['browser tab','browserTab'],['light','light'],['dark','dark']])assert.equal(EMAIL_TEXT.en.detailWords[word],EN['settings.support.details.'+key]);
  // sw.js's push fallback is the push words' fallback, for each language it keeps.
  const fallback=Function(`return ${/const PUSH_FALLBACK = (Object\.freeze\(\{[^}]*\}\));/.exec(read('../public/sw.js'))[1]}`)();
  assert.deepEqual(Object.keys(fallback),LANGUAGES);for(const lang of LANGUAGES)assert.equal(fallback[lang],REMINDER_WORDS[lang].fallback);
  assert.deepEqual(Object.keys(EMAIL_TEXT),LANGUAGES);assert.deepEqual(Object.keys(REMINDER_WORDS),LANGUAGES);
  for(const table of [EMAIL_TEXT.en,REMINDER_WORDS.en])for(const value of Object.values(table).flat())if(typeof value==='string')assert.doesNotMatch(value,/—/);
});
test('pseudo-language: a stored language with its texts words every email and push, the reminder preview and sw.js\'s fallback, leaving data only',async()=>{
  // Data: the brand and addresses, the names, codes and values the code supplies, units and time zone names.
  const DATA=['Peakfade','support@peakfade.com','a@example.test','b***@e***.test','https://app.peakfade.com/account-undo#t','https://app.peakfade.com/#overview','https://app.peakfade.com/','UTC','Europe/Copenhagen','Ozempic','mg','IU','dose-readout-1','PM','AM'];
  const pseudo=messages('xx',{email:XX_EMAIL,reminder:XX_REMINDER});
  for(const [name,mail] of Object.entries(pseudo)){
    const all=text(mail);assert.deepEqual(leftoverEnglish(all,DATA),[],name);assert.ok(all.includes('ō'),name);
    assert.doesNotMatch(all,/\{[a-z][A-Za-z]*\}|undefined|\[object|NaN/,name);
  }
  // Every text of the tables is used by one of these messages, in each language.
  const used=Object.values(pseudo).map(text).join('\n');
  for(const value of Object.values(XX_REMINDER.xx).flat())if(typeof value==='string'&&!value.includes('{')&&value!=='el'&&value!==XX_REMINDER.xx.fallback&&value!==XX_REMINDER.xx.texts[0]&&value!==XX_REMINDER.xx.texts[2])assert.ok(used.includes(value),value);
  // The preview shows the stored language's texts (data.language from the bootstrap), as the server sends them.
  const data=reminderFixture('settings-on');Object.assign(data.reminders.preferences,{text_index:1,full_details:1});
  const en=reminderPreview(data,data.reminders.preferences,FIXTURE_NOW),xx=reminderPreview({...data,language:'xx'},data.reminders.preferences,FIXTURE_NOW,XX_REMINDER);
  assert.deepEqual(reminderPreview({...data,language:'en'},data.reminders.preferences,FIXTURE_NOW),en);assert.deepEqual(reminderPreview({...data,language:'zz'},data.reminders.preferences,FIXTURE_NOW,XX_REMINDER),en);
  assert.deepEqual([en.email.subject,en.email.link],['Peakfade reminder','Open Peakfade']);
  for(const value of [xx.push,xx.email.subject,xx.email.body,xx.email.link])assert.deepEqual(leftoverEnglish(value,[...DATA,en.next.medicine,pushName(en.next.medicine)]),[],value);
  assert.equal(xx.email.body,neutralReminder('reminder',{text_index:1},'xx',XX_REMINDER));
  // sw.js: a push without a usable body says the fallback in the language the app keeps for it (Cache Storage), else English.
  const shown=[];const handlers={};const entries=new Map();
  const context=createContext({self:{location:{origin:'https://app.peakfade.com'},caches:{open:async name=>({match:async path=>name==='peakfade-language'&&entries.has(path)?{text:async()=>entries.get(path)}:undefined})},
    addEventListener:(type,fn)=>{handlers[type]=fn;},registration:{showNotification:(title,options)=>shown.push([title,options.body])},clients:{}},
    importScripts:()=>runInContext(read('../public/lib/shell-cache-classic.js'),context),URL,Request,Object});
  runInContext(read('../public/sw.js').replace("const PUSH_FALLBACK = Object.freeze({ en: 'Reminder from Peakfade' });",`const PUSH_FALLBACK = Object.freeze({ en: 'Reminder from Peakfade', xx: ${JSON.stringify(XX_REMINDER.xx.fallback)} });`),context);
  const push=async(data)=>{let done;handlers.push({data,waitUntil:p=>{done=p;}});await done;return shown.at(-1)[1];};
  assert.equal(await push(undefined),'Reminder from Peakfade');
  entries.set('/language','xx');assert.equal(await push({json:()=>({body:7})}),XX_REMINDER.xx.fallback);
  assert.equal(await push({json:()=>({body:'Χ'})}),'Χ','a usable body is shown as sent');
  entries.set('/language','zz');assert.equal(await push({json:()=>{throw new Error('not JSON');}}),'Reminder from Peakfade');
});
