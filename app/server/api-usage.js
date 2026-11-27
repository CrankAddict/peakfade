import { dayWindow, midnightAtOrAfter } from './api-days.js';
import { stmt, accessGuard } from './api-access-db.js';
import { formatTime } from '../public/lib/time.js';
export const API_LIMITS=Object.freeze({minute:100,hour:1000,day:2000});
export const API_USAGE_RETENTION_DAYS=90;
export const API_CLEANUP_BUDGET=1;
export const API_CLEANUP_ROWS=100;
export function rolloverStatement(db,uid,zone,at) {
  const w=dayWindow(at,zone);
  return stmt(db,`INSERT INTO api_rate_accounts(actor_id,minute_start,hour_start,day_start,day_reset_at,day_timezone)
    VALUES(?,?,?,?,?,?) ON CONFLICT(actor_id) DO UPDATE SET
    minute_count=CASE WHEN minute_start<excluded.minute_start THEN 0 ELSE minute_count END,
    hour_count=CASE WHEN hour_start<excluded.hour_start THEN 0 ELSE hour_count END,
    day_count=CASE WHEN day_reset_at<=? THEN 0 ELSE day_count END,
    minute_start=MAX(minute_start,excluded.minute_start),hour_start=MAX(hour_start,excluded.hour_start),
    day_start=CASE WHEN day_reset_at<=? THEN excluded.day_start ELSE day_start END,
    day_timezone=CASE WHEN day_reset_at<=? THEN excluded.day_timezone ELSE day_timezone END,
    zone_transition=CASE WHEN day_reset_at<=? THEN 0 ELSE zone_transition END,
    day_reset_at=CASE WHEN day_reset_at<=? THEN excluded.day_reset_at ELSE day_reset_at END`,
    uid,Math.floor(at/60000)*60000,Math.floor(at/3600000)*3600000,w.day_start,w.day_reset_at,zone,at,at,at,at,at);
}
// The caller appends its Settings UPDATE to the SAME batch. Compare window
// metadata, never replace counters read outside the transaction.
export async function zoneChangeStatements(db,uid,oldZone,newZone,at) {
  const old=await stmt(db,'SELECT day_start,day_reset_at,day_timezone FROM api_rate_accounts WHERE actor_id=?',uid).first();
  const window=!old||old.day_reset_at<=at?dayWindow(at,oldZone):old;
  const reset=midnightAtOrAfter(window.day_reset_at,newZone);
  return [accessGuard(db,'EXISTS(SELECT 1 FROM settings WHERE user_id=? AND timezone=?)',uid,oldZone),
    accessGuard(db,old?'EXISTS(SELECT 1 FROM api_rate_accounts WHERE actor_id=? AND day_start=? AND day_reset_at=? AND day_timezone=?)':'NOT EXISTS(SELECT 1 FROM api_rate_accounts WHERE actor_id=?)',uid,...(old?[old.day_start,old.day_reset_at,old.day_timezone]:[])),
    rolloverStatement(db,uid,oldZone,at),
    stmt(db,'UPDATE api_rate_accounts SET day_reset_at=?,day_timezone=?,zone_transition=1 WHERE actor_id=?',reset,newZone,uid),
    stmt(db,`UPDATE api_usage_daily SET day_reset_at=?,day_timezone=? WHERE day_start=?
      AND grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)`,reset,newZone,window.day_start,uid)];
}
export function usageBody(row) {
  return row?{used:row.day_count,limit:API_LIMITS.day,remaining:Math.max(0,API_LIMITS.day-row.day_count),
    reset_at:new Date(row.day_reset_at).toISOString(),timezone:row.day_timezone,window_start:new Date(row.day_start).toISOString()}:
    {used:null,limit:API_LIMITS.day,remaining:null,reset_at:null,timezone:null,window_start:null,status:'unavailable'};
}
export function usageWindows(row) {
  return row?[
    {name:'minute',limit:API_LIMITS.minute,used:row.minute_count,reset_at:row.minute_start+60000,start:row.minute_start},
    {name:'hour',limit:API_LIMITS.hour,used:row.hour_count,reset_at:row.hour_start+3600000,start:row.hour_start},
    {name:'day',limit:API_LIMITS.day,used:row.day_count,reset_at:row.day_reset_at,start:row.day_start},
  ]:[];
}
export function usageHeaders(row,at) {
  // Date has second precision; use that same anchor for exact reset parity.
  const anchor=Math.floor(at/1000)*1000,windows=usageWindows(row);
  const headers={'Date':new Date(anchor).toUTCString(),'Cache-Control':'no-store',
    'RateLimit-Policy':windows.length?windows.map(w=>`"${w.name}";q=${w.limit};w=${Math.ceil((w.reset_at-w.start)/1000)}`).join(', '):'"minute";q=100;w=60, "hour";q=1000;w=3600, "day";q=2000'};
  if(row)headers.RateLimit=windows.map(w=>`"${w.name}";r=${Math.max(0,w.limit-w.used)};t=${Math.max(0,Math.ceil((w.reset_at-anchor)/1000))}`).join(', ');
  return headers;
}
export function limitedResponse(row,at) {
  const hit=usageWindows(row).filter(w=>w.used>=w.limit),reset=Math.max(...hit.map(w=>w.reset_at));
  return {status:429,headers:{...usageHeaders(row,at),'Retry-After':String(Math.max(1,Math.ceil((reset-at)/1000)))},
    body:{error:'rate_limited',message:`Keys are paused until ${formatTime(reset,{timezone:row.day_timezone,time_format:row.time_format??'24'})} (${row.day_timezone}). The Peakfade app works normally.`,
      usage:usageBody(row),limits_hit:hit.map(w=>({name:w.name,limit:w.limit,reset_at:new Date(w.reset_at).toISOString()})),resume_at:new Date(reset).toISOString()}};
}
export function usageNote(row) {
  const u=usageBody(row);return row?`API and AI usage today: ${u.used} of ${u.limit}, ${u.remaining} remaining; resets at ${formatTime(u.reset_at,{timezone:u.timezone,time_format:row.time_format??'24'})} (${u.timezone}).`:'API and AI usage today: unavailable; daily limit 2,000.';
}
export async function cleanupApiUsage(db,at) {
  // Global indexed expiry sweep reaches accounts that never open the app.
  // Keep a completed window for 90 days; an extended live window never expires.
  const r=await stmt(db,`DELETE FROM api_usage_daily WHERE rowid IN
    (SELECT rowid FROM api_usage_daily INDEXED BY api_usage_expiry WHERE day_reset_at<? ORDER BY day_reset_at,grant_id,day_start LIMIT ?)`,
    at-API_USAGE_RETENTION_DAYS*86400000,API_CLEANUP_ROWS).run();
  return {deleted:r.meta.changes,budget_used:API_CLEANUP_BUDGET};
}
