import { OPERATION_INVENTORY } from './operation-inventory.js';

// Workers Logs: one structured object per unexpected error, written where a
// request boundary turns it into a generic reply. It never reads request
// bodies, headers other than cf-ray, query values, SQL text or bind values.
// Route segments are kept only when they are fixed route words; every other
// segment (IDs, medicine names, dates, codes) becomes a placeholder.
const API_WORDS=['v1','contexts','changes','subjects','self','snapshot','period','waiting-doses','records','exports','json',
  'doses','weights','side-effects','check-ins','supplies','sites','effects','medications','plans','occurrences','phase-texts','settings','reminders','metrics',
  'plan-reminders','dose-actions','actions','answer','imports','daily','metric-preferences','main','weight','sleep_hours','hrv','resting_hr',
  'archives','medication-model','phase-text','mcp','oauth','token','revoke','register','.well-known','oauth-protected-resource','oauth-authorization-server'];
const APP_WORDS=['login','account-undo','connect','authorize','garmin','intervals','callback'];
const WORDS=new Set([...API_WORDS,...APP_WORDS,...OPERATION_INVENTORY.flatMap(row=>row.path.split('/')).filter(part=>part&&!part.startsWith(':')&&part!=='*')]);
const PAGES=new Set(['/','/index.html','/login','/account-undo','/connect/authorize','/garmin/callback','/intervals/callback','/sw.js']);
const METHODS=new Set(['GET','HEAD','POST','PUT','DELETE','OPTIONS','PATCH']);
const API_HOST='api.peakfade.com';
const MAX_SEGMENTS=8;

export function routeClass(url){
  let parsed;try{parsed=new URL(url);}catch{return {host:null,route:'unparsed'};}
  const host=parsed.hostname===API_HOST?'api':'app',parts=parsed.pathname.split('/').filter(Boolean);
  if(host==='app'&&parts[0]!=='api'&&!PAGES.has(parsed.pathname))return {host,route:'/:static'};
  if(host==='api'&&parts[0]==='garmin'&&parts[1]==='push')return {host,route:'/garmin/push/:type'};
  const shown=parts.slice(0,MAX_SEGMENTS).map(part=>WORDS.has(part)?part:part.startsWith('coach:')?':context':':id');
  return {host,route:'/'+shown.join('/')+(parts.length>MAX_SEGMENTS?'/…':'')};
}

// Free text from an error message: its first line only, keeping its shape and
// dropping anything that could be a value. Quoted text, URLs (host kept),
// addresses, IDs, long tokens and numbers that are not part of a word are replaced.
export function safeText(value,max=300){
  return String(value??'').split(/\r?\n/)[0].slice(0,4000)
    .replace(/[\u0000-\u001f\u007f]+/g,' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>()]*/gi,match=>{try{return '[url '+new URL(match).hostname+']';}catch{return '[url]';}})
    .replace(/[^\s"'`<>()\[\],;:@]+@[^\s"'`<>()\[\],;:@]+/g,'[email]')
    .replace(/"[^"]*"?|`[^`]*`?|'[^']*'?/g,match=>match[0]+'…'+match[0])
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,'[id]')
    .replace(/[A-Za-z0-9+/=_-]{20,}/g,match=>/[a-z]/.test(match)&&(match.match(/\d/g)??[]).length>=2?'[redacted]':match)
    .replace(/\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?/g,'#')
    .replace(/(?<![A-Za-z_])[+-]?\d+(?:[.,:/-]\d+)*/g,'#')
    .replace(/\[url #(?:\.#)*\]/g,'[url]')
    .trim().slice(0,max);
}
const FRAME=/^at (?:((?:async |new )?[A-Za-z_$<][\w$<>]*(?:\.[A-Za-z_$<][\w$<>]*){0,4}(?: \[as [A-Za-z_$][\w$]*\])?) \()?([^()\s]+):(\d+):(\d+)\)?$/;
function safeStack(error){
  let stack;try{stack=typeof error?.stack==='string'?error.stack:'';const head=String(error);if(stack.startsWith(head))stack=stack.slice(head.length);}catch{return [];}
  return stack.split('\n').map(line=>line.trim()).filter(line=>line.startsWith('at ')).slice(0,8).flatMap(line=>{
    const match=FRAME.exec(line);if(!match)return [];
    const file=match[2].split(/[\\/]/).filter(Boolean).slice(-2).join('/');
    if(!/^[\w.-]+(?:\/[\w.-]+)?$/.test(file))return [];
    return [`${match[1]?match[1]+' ':''}(${file}:${match[3]}:${match[4]})`];
  });
}
const safeName=value=>typeof value==='string'&&/^[A-Za-z_$][\w$]{0,40}$/.test(value)?value:'Error';
export function safeError(error){
  if(!(error instanceof Error)&&!(error&&typeof error==='object'&&typeof error.message==='string'))return {name:'NonError',kind:'code',type:typeof error,message:'',stack:[]};
  const raw=[error.message,error.cause?.message].filter(v=>typeof v==='string').join(' ');
  const kind=/\bD1_|SQLITE_|\bD1\b/.test(raw)?'d1':/fetch|network|socket|connection|timed? ?out/i.test(raw)&&safeName(error.name)==='TypeError'?'fetch':'code';
  const sqlite=/SQLITE_[A-Z_]+/.exec(raw)?.[0];
  return {name:safeName(error.name),kind,...(sqlite?{sqlite_code:sqlite}:{}),message:safeText(error.message),
    ...(error.cause&&typeof error.cause==='object'?{cause:{name:safeName(error.cause.name),message:safeText(error.cause.message)}}:{}),
    stack:safeStack(error)};
}
export function errorEntry(error,{request=null,where='unknown',requestId=null,task=null}={}){
  let ray=null,method=null,route={host:null,route:null};
  try{
    const value=request?.headers?.get?.('cf-ray');if(typeof value==='string'&&/^[0-9a-f]{16}(?:-[A-Z]{3})?$/.test(value))ray=value;
    if(request?.method)method=METHODS.has(request.method)?request.method:'OTHER';
    if(request?.url)route=routeClass(request.url);
  }catch{/* Keep the error itself even when request metadata is unusable. */}
  const id=typeof requestId==='string'&&/^[0-9a-f-]{36}$/.test(requestId)?requestId:ray??crypto.randomUUID();
  return {event:'unexpected_error',where:safeName(where),request_id:id,ray,method,host:route.host,route:route.route,...(task?{task:safeName(task)}:{}),error:safeError(error)};
}
export function logUnexpected(error,context={},sink=console){
  // Logging never changes a reply or throws into the caller.
  try{sink.error(errorEntry(error,context));}catch{/* Ignore logging failures. */}
}
