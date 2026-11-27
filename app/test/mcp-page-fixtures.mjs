import assert from 'node:assert/strict';
import { SECTION_ORDER } from '../server/api-read-data.js';
import { MCP_RESULT_BYTES } from '../server/mcp.js';
import { assertReadable } from './mcp-readable-fixtures.mjs';
export async function allPages(f,access,name,args,{onPage=()=>{},budget=true}={}){
  const pages=[];let cursor=args.cursor;
  do{
    const r=await f.tool(access,name,{...args,...(cursor?{cursor}:{})},{modern:true}),s=r.body.result?.structuredContent;
    assert.equal(r.status,200,r.text);assert.equal(r.body.result?.isError,false,r.text);
    assert.deepEqual(JSON.parse(r.body.result.content[0].text.split('\n')[0]),s);
    assertReadable(s);
    if(budget&&!s.oversized_items?.length)assert.ok(Buffer.byteLength(r.text)<=MCP_RESULT_BYTES,name+' bytes '+Buffer.byteLength(r.text));
    if(s.partial_page){assert.ok(s.next_cursor);assert.match(r.body.result.content[0].text,/Partial page.*cursor set to next_cursor/);}
    onPage(r);pages.push(s);cursor=name==='get_changes'?!s.has_more?null:s.next_cursor:s.next_cursor;
    assert.ok(pages.length<2000,'bounded cursor progress');
  }while(cursor);
  return pages;
}
export function mergePages(name,pages){
  const last=structuredClone(pages.at(-1));
  if(['get_daily_insight','get_period_insight'].includes(name))for(const section of SECTION_ORDER)last.data[section]=pages.flatMap(p=>p.data[section]??[]);
  if(name==='list_people')last.data.contexts=pages.flatMap(p=>p.data.contexts);
  if(name==='get_waiting_doses'){last.data=pages.flatMap(p=>p.data);last.sites=pages.flatMap(p=>p.sites);}
  if(name==='get_changes')last.events=pages.flatMap(p=>p.events);
  if(name==='export_records'&&last.data.format==='json')last.data.content=mergeValues(pages.map(p=>p.data.content));
  return last;
}
export function mergeValues(values){
  if(Array.isArray(values[0]))return [...new Map(values.flat().map(row=>[JSON.stringify(row),row])).values()];
  if(values[0]&&typeof values[0]==='object')return Object.fromEntries(Object.keys(values[0]).map(key=>[key,mergeValues(values.map(v=>v[key]))]));
  return values[0];
}
