import { HttpError } from './auth.js';
import { sendSupportEmail } from './email.js';
import { SHELL_VERSION } from '../public/lib/shell-cache.js';
import { DETAIL_KEYS, BROWSERS, SYSTEMS, SUPPORT_PROBLEMS, supportProblem, SUPPORT_LIMITED } from '../public/lib/support.js';
import { feedBatch } from './api-feed.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// Each refusal keeps its English and gives its code (auth.js), which the Support page reads.
const fail = (message, code) => { throw new HttpError(400, message, code); };
const PROBLEM_CODES = Object.freeze({topic:'support_topic',short:'support_short',long:'support_long',null:'support_null'});
const reference = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const result = row => ({id:row.id,email_state:row.email_state,attempt_count:row.attempt_count,copy_sent:row.copy_state==='sent'});
export function validateAppDetails(value) {
  if (!object(value) || Object.keys(value).length !== DETAIL_KEYS.length || DETAIL_KEYS.some(key => !Object.hasOwn(value,key))) fail('Invalid app details.', 'support_details_invalid');
  if (value.app_version !== SHELL_VERSION || !BROWSERS.includes(value.browser) || !SYSTEMS.includes(value.os) ||
      typeof value.browser_version !== 'string' || !/^(?:\d{1,4}(?:\.\d{1,6}){0,3})?$/.test(value.browser_version) ||
      !['screen_width','screen_height'].every(key => Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 32768) ||
      !['installed app','browser tab'].includes(value.display_mode) || !['light','dark'].includes(value.theme) ||
      typeof value.timezone !== 'string' || value.timezone.length > 100 || !/^[A-Za-z_+\-/0-9]+$/.test(value.timezone)) fail('Invalid app details.', 'support_details_invalid');
  try { new Intl.DateTimeFormat('en',{timeZone:value.timezone}); } catch { fail('Invalid app details.', 'support_details_invalid'); }
  return Object.fromEntries(DETAIL_KEYS.map(key => [key,value[key]]));
}
export async function supportApi({request,db,uid,email,id,body,env,now,fetcher}) {
  if (request.method !== 'POST') throw new HttpError(405,'Method not allowed.','method_not_allowed');
  if (!object(body)) fail('Unknown or invalid fields.', 'unknown_fields');
  let savedId=id;
  const read = key => db.prepare('SELECT * FROM support_messages WHERE user_id=? AND id=?').bind(uid,key).first();
  const save=async statement=>(await feedBatch(db,uid,[statement],{kind:'support',visibility:'owner',at:now(),condition:'changes()>0'}))[0];
  if (id) {
    if (!reference(id) || Object.keys(body).length) fail('Invalid support message reference.', 'support_reference_invalid');
  } else {
    if (Object.keys(body).some(key => !['id','topic','message','include_app_details','app_details'].includes(key))) fail('Unknown or invalid fields.', 'unknown_fields');
    if (!reference(body.id)) fail('Invalid support message reference.', 'support_reference_invalid');
    const problem=supportProblem(body.topic,body.message);if(problem)fail(SUPPORT_PROBLEMS[problem],PROBLEM_CODES[problem]);
    if (typeof body.include_app_details !== 'boolean') fail('Choose whether to include app details.', 'support_details_choice');
    if (!body.include_app_details && body.app_details != null) fail('App details were not selected.', 'support_details_unselected');
    const details=body.include_app_details?JSON.stringify(validateAppDetails(body.app_details)):null;
    const message=body.message.trim();savedId=body.id;
    // The quota and insert share one SQLite statement, including across tabs.
    const inserted=await save(db.prepare(`INSERT INTO support_messages(user_id,id,created_at,topic,message,app_details)
      SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM support_messages WHERE user_id=? AND created_at>?)<5
      AND (SELECT count(*) FROM support_messages WHERE user_id=? AND created_at>?)<20
      ON CONFLICT(user_id,id) DO NOTHING`).bind(uid,savedId,now(),body.topic,message,details,uid,now()-3600000,uid,now()-86400000));
    const row=await read(savedId);
    if (!row) throw new HttpError(429,SUPPORT_LIMITED,'support_limited');
    if (row.topic!==body.topic || row.message!==message || row.app_details!==details) throw new HttpError(409,'This message reference is already used. Reload before writing another message.','support_reference_used');
    // Replayed creates report the stored outcome; only the retry route resends.
    if (!inserted.meta.changes) return result(row);
  }
  let row=await read(savedId);
  if (!row) throw new HttpError(404,'Support message not found.','support_not_found');
  if (row.email_state==='sent') return result(row);
  const at=now();
  // A short lease prevents simultaneous sends. An interrupted Worker can be
  // retried explicitly after one minute. Provider acknowledgement is not an
  // exactly-once guarantee; the reference remains stable for correspondence.
  const claim=await save(db.prepare(`UPDATE support_messages SET email_state='sending',attempt_count=attempt_count+1,last_attempt_at=?
    WHERE user_id=? AND id=? AND email_state<>'sent' AND (last_attempt_at IS NULL OR last_attempt_at<=?)`).bind(at,uid,savedId,at-60000));
  if (!claim.meta.changes) {
    const current=await read(savedId);
    if(!current)throw new HttpError(404,'Support message not found.','support_not_found');
    return {...result(current),...(current.email_state==='sent'?{}:{retry_after:Math.max(1,Math.ceil((current.last_attempt_at+60000-at)/1000))})};
  }
  row=await read(savedId);
  let state='sent';
  try { await sendSupportEmail(env,email,row,fetcher); } catch { state='failed'; }
  // A late response cannot overwrite the outcome of a newer attempt. Account
  // deletion while email is in flight never recreates a correspondence row.
  await save(db.prepare(`UPDATE support_messages SET email_state=?,emailed_at=? WHERE user_id=? AND id=? AND email_state='sending' AND attempt_count=?`)
    .bind(state,state==='sent'?now():null,uid,savedId,row.attempt_count));
  if(state==='sent') {
    // Persist an irreversible claim before calling the provider. Even a crash,
    // lost response or late support attempt cannot trigger another copy send.
    // Copy failure (including metadata failure) never changes support's result.
    try {
      const copyClaim=await save(db.prepare(`UPDATE support_messages SET copy_state='attempted'
        WHERE user_id=? AND id=? AND email_state='sent' AND copy_state IS NULL`).bind(uid,savedId));
      if(copyClaim.meta.changes) {
        let copyState='sent';
        // Round 4 part 3: the person's copy in their saved language; the support team's email stays English.
        try { const language=(await db.prepare('SELECT language FROM settings WHERE user_id=?').bind(uid).first())?.language??null;
          await sendSupportEmail(env,email,row,fetcher,{copy:true,language}); } catch { copyState='failed'; }
        await save(db.prepare("UPDATE support_messages SET copy_state=? WHERE user_id=? AND id=? AND copy_state='attempted'").bind(copyState,uid,savedId));
      }
    } catch { /* Best effort once; no retry and no copy error shown. */ }
  }
  const final=await read(savedId);
  if (!final) throw new HttpError(404,'Support message not found.','support_not_found');
  return result(final);
}
