import { DEFAULT_SITES } from '../catalog.js';
import { builtinEffect } from '../logs.js';
import { chooseLanguage, rememberedLanguage } from '../language.js';
import { EN } from './en/index.js';
import { createTranslator, english } from './translator.js';

// The words the app stores (Injection, Good, Vial, Rising and so on) are codes: the code
// compares them, and what a person reads comes from here. A word without a key is shown as
// it is stored, and a name a person typed is never translated.
// The loaded data carries the viewer's translator (data.i18n); without one it is the fallback, English unless the caller
// passes the viewer's (app.js, before any data is loaded).
export const i18nOf=(data,fallback=english)=>data?.i18n??fallback;
// Round 4 part 3: the catalogs the app ships, by language (language.js LANGUAGES), with the locale of their dates and
// numbers. Spanish joins here (rounds 5 and 6).
export const CATALOGS=Object.freeze({en:Object.freeze({catalog:EN,locale:'en-GB'})});
// A language's translator; English (the one shared translator) for English and for a language without a catalog.
export function translatorFor(lang,catalogs=CATALOGS) {
  return lang!=='en'&&Object.hasOwn(catalogs,lang??'')?createTranslator(lang,catalogs[lang].catalog,catalogs[lang].locale):english;
}
// The viewer's translator, in 42a's order (language.js chooseLanguage): the saved preference (null before sign-in, or
// until the person chooses), this device's remembered choice (storage), the browser's languages, then English.
export function viewerTranslator({saved=null,storage=null,browser=[]}={},catalogs=CATALOGS) {
  return translatorFor(chooseLanguage({saved,device:rememberedLanguage(storage),browser},Object.keys(catalogs)),catalogs);
}

const ROUTES={'Injection':'values.route.injection','By mouth':'values.route.byMouth'};
const PAINS={None:'values.pain.none',Mild:'values.pain.mild',Moderate:'values.pain.moderate',Severe:'values.pain.severe'};
const SEVERITIES=[,'values.severity.mild','values.severity.moderate','values.severity.severe'];
const SEVERITIES_IN_TEXT=[,'values.severityInText.mild','values.severityInText.moderate','values.severityInText.severe'];
// Feel is stored as Good, OK and Poor; hunger, cravings and readiness in lower case.
const RATINGS={Good:'values.rating.good',OK:'values.rating.ok',Poor:'values.rating.poor',none:'values.rating.none',some:'values.rating.some',strong:'values.rating.strong',low:'values.rating.low',ok:'values.rating.ok',high:'values.rating.high'};
const SUPPLIES={Pen:'values.supply.pen',Vial:'values.supply.vial',Pack:'values.supply.pack',Other:'values.supply.other'};
const PHASES={Rising:'values.phase.rising',Peak:'values.phase.peak',Falling:'values.phase.falling',Low:'values.phase.low'};
// The status words of planner.js occurrenceStatus.
const OCCURRENCES={'Logged':'values.occurrence.logged','Planned':'values.occurrence.planned','Moved':'values.occurrence.moved','Skipped':'values.occurrence.skipped','Not logged':'values.occurrence.notLogged','Clock-change time unavailable':'values.occurrence.gap'};
const STATUSES={'approved':'values.status.approved','not approved':'values.status.notApproved','research only':'values.status.researchOnly','supplement':'values.status.supplement'};
// Site areas of render.js siteArea.
const AREAS={Abdomen:'values.area.abdomen',Arm:'values.area.arm',Thigh:'values.area.thigh',Flank:'values.area.flank',Other:'values.area.other'};
const UNITS={hours:'values.unit.hours'};
// The check-in questions by their stored field (check-ins.js CHECK_IN_ROWS key).
const CHECK_IN_ROWS={feeling:'values.checkIn.feeling',hunger:'values.checkIn.hunger',cravings:'values.checkIn.cravings',readiness:'values.checkIn.readiness'};
// In the order of logs.js EFFECTS and catalog.js DEFAULT_SITES, whose ids are effect-1 and site-1 onwards.
const EFFECT_KEYS=['values.effect.nausea','values.effect.vomiting','values.effect.diarrhoea','values.effect.constipation','values.effect.stomachPain','values.effect.indigestion','values.effect.lessAppetite','values.effect.burping','values.effect.heartburn','values.effect.tiredness','values.effect.headache','values.effect.injectionSite'];
const SITE_KEYS=['values.site.abdomenUpperLeft','values.site.abdomenUpperMid','values.site.abdomenUpperRight','values.site.abdomenMidRight','values.site.abdomenLowerRight','values.site.abdomenLowerMid','values.site.abdomenLowerLeft','values.site.abdomenMidLeft','values.site.armLeft','values.site.armRight','values.site.thighLeft','values.site.thighRight','values.site.flankLeft','values.site.flankRight'];

const label=(table,code,{t})=>Object.hasOwn(table,code??'')?t(table[code]):code??'';
export const routeLabel=(route,i18n=english)=>label(ROUTES,route??'Injection',i18n);
export const painLabel=(pain,i18n=english)=>label(PAINS,pain,i18n);
export const ratingText=(value,i18n=english)=>label(RATINGS,value,i18n);
export const supplyLabel=(type,i18n=english)=>label(SUPPLIES,type,i18n);
export const phaseLabel=(phase,i18n=english)=>label(PHASES,phase,i18n);
export const occurrenceLabel=(status,i18n=english)=>label(OCCURRENCES,status,i18n);
export const statusLabel=(status,i18n=english)=>label(STATUSES,status,i18n);
export const areaLabel=(area,i18n=english)=>label(AREAS,area,i18n);
export const unitLabel=(unit,i18n=english)=>label(UNITS,unit,i18n);
export const checkInRowLabel=(key,i18n=english)=>label(CHECK_IN_ROWS,key,i18n);
// Severity is stored as 1, 2 or 3; any other value has the fallback key.
export const severityLabel=(severity,{t}=english,fallback='values.severity.unknown')=>t(SEVERITIES[severity]??fallback);
export const severityInText=(severity,{t}=english)=>t(SEVERITIES_IN_TEXT[severity]??'values.severity.unknown');
// A built-in side effect or default site by its id, and only while it has its own name.
export function effectName(type,{t}=english) {
  const n=builtinEffect(type);
  return n<0?type?.name:t(EFFECT_KEYS[n]);
}
// For rows that carry an effect's id and stored name (logs.js cycleGrid). Round 5 part 2a (134c): cycleGrid's row of
// check-ins rated Poor (id feeling-poor, logs.js's English "Felt poor") is said in the Recap's words, "Mood was poor".
export const effectNames=(data,i18n=i18nOf(data))=>row=>row.id==='feeling-poor'?i18n.t('logbook.recap.feeling.poor'):effectName((data.effect_types??[]).find(type=>type.id===row.id),i18n)??row.name;
// The effect of an entry: its type's name, or the name an older entry was saved with.
export const entryEffect=(data,entry,i18n=i18nOf(data))=>effectName((data.effect_types??[]).find(type=>type.id===entry.effect_id),i18n)??entry.type;
export function siteName(site,{t}=english) {
  const n=Number(/^site-([1-9]\d*)$/.exec(site?.id)?.[1]??0)-1;
  return DEFAULT_SITES[n]!==undefined&&DEFAULT_SITES[n]===site.name?t(SITE_KEYS[n]):site?.name;
}
// Round 5 part 2a (135a): Settings shows a default site by its display name. Saving that name unchanged keeps the
// stored name, so the site stays a default site and keeps its display name in every language; another name is saved
// as typed.
export const storedSiteName=(site,typed,i18n=english)=>site&&typed===siteName(site,i18n)?site.name:typed;
// A value's source as entrySource names it. A key a person called "Manual" keeps its name.
export const sourceLabel=(source,row,{t}=english)=>source==='Manual'&&row?.source_kind!=='api_key'&&!row?.source_id?.startsWith('key:')?t('values.source.manual'):source;
// i18n-4-2: who made a change or wrote a coach note, by the server's code (server/change-history.js: actor {code, name,
// ref}); a name is the person's own label. An event without the code shows the server's English (attribution).
const ACTORS={ai_connection:'logbook.history.actor.aiConnection',api_key:'logbook.history.actor.apiKey',via:'logbook.history.actor.via',
  deleted_account:'logbook.history.actor.deletedAccount',deleted_coach:'logbook.history.actor.deletedCoach',owner:'logbook.history.actor.owner',
  you:'logbook.history.actor.you',planning_coach:'logbook.history.actor.planningCoach',coach:'logbook.history.actor.coach',coach_ref:'logbook.history.coach'};
export function actorName(event,{t}=english){
  const actor=event?.actor;
  if(actor?.code==='name')return String(actor.name??'');
  return actor&&Object.hasOwn(ACTORS,actor.code)?t(ACTORS[actor.code],{name:String(actor.name??''),ref:String(actor.ref??'')}):event?.attribution;
}

// Markup where a shown word stands for a code. An option without a value submits its text,
// so the stored word is its value whenever the text is anything else. The unit of a typed
// amount is the one in brackets in its label, (mg); a label that does not show it so says it in data-unit.
const ENTITIES={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escape=text=>String(text??'').replace(/[&<>"']/g,c=>ENTITIES[c]);
export const codeOption=(code,text,selected=false)=>`<option${text===code?'':` value="${escape(code)}"`}${selected?' selected':''}>${escape(text)}</option>`;
const UNIT=/\((mg|IU|mL|kg|lb|cm|in|hours|bpm|ms)\b/;
export const unitAttribute=(unit,text)=>UNIT.exec(text)?.[1]===unit?'':` data-unit="${escape(unit)}"`;
export const labelUnit=label=>label?.dataset?.unit||(UNIT.exec(label?.textContent??label?.firstChild?.nodeValue??'')?.[1]??'');
