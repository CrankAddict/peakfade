import { stmt } from './api-access-db.js';
import { apiFail } from './api-errors.js';
import { COACH_COLUMNS } from './subject-reads.js';
import { SUBJECT_COLUMNS,SUBJECT_JOIN,readBatch,readCredentialGuard } from './api-read-auth.js';
import { planModel } from './read-models.js';
import { localDate,occurrences } from '../public/lib/planner.js';
import { dayBoundary,nextDate } from './api-days.js';

// Only deadline-expired, changed or newly selected subjects need plan inputs.
// One guarded batch handles the whole subset, never one HTTP call per person.
const inputs=[['plans',128,'id'],['plan_weekdays',4096,'plan_id,weekday'],['plan_dates',4096,'plan_id,local_date'],['occurrence_overrides',4096,'plan_id,original_date']];
export async function refreshStates({db,credential,rows,previous,accepted,invalidated,at,aggregate}){
  const targets=rows.filter(row=>{
    const prior=previous.find(p=>p.context===row.context);
    return !accepted.has(row.context)||invalidated.has(row.context)||!Number.isFinite(prior.schedule_at)||prior.refresh_at<=at;
  });
  if(!targets.length)return new Map();
  const wanted=JSON.stringify(targets.map(({context,epoch,revision,link_version,permission_version})=>({context,epoch,revision,link_version,permission_version})));
  const join=`FROM (SELECT ${SUBJECT_COLUMNS} ${SUBJECT_JOIN}) c
    JOIN json_each(?) wanted ON json_extract(wanted.value,'$.context')=c.context`;
  const guard=stmt(db,`SELECT CASE WHEN (SELECT COUNT(*) ${join}
    WHERE c.epoch=json_extract(wanted.value,'$.epoch') AND c.revision=json_extract(wanted.value,'$.revision')
    AND c.link_version=json_extract(wanted.value,'$.link_version') AND c.permission_version=json_extract(wanted.value,'$.permission_version'))=?
    THEN 1 ELSE json('API_ACCESS_CONFLICT') END`,credential.grant.id,wanted,targets.length);
  const fields=inputs.map(([table,limit,order])=>{
    const columns=COACH_COLUMNS[table],object=columns.split(',').flatMap(k=>[`'${k}'`,k]).join(',');
    return `(SELECT json_group_array(json_object(${object})) FROM
      (SELECT ${columns} FROM ${table} WHERE user_id=c.user_id ORDER BY ${order} LIMIT ${limit+1})) AS ${table}`;
  });
  const query=stmt(db,`SELECT c.context,c.timezone,c.revision,${fields.join(',')} ${join} ORDER BY c.context LIMIT 101`,credential.grant.id,wanted);
  const result=await readBatch(db,[readCredentialGuard(db,credential,at),guard,query]),updates=new Map();
  for(const row of result[2].results){
    const data={};for(const [table,limit] of inputs){data[table]=JSON.parse(row[table]);if(data[table].length>limit)apiFail(503,'computation_limit',{section:'refresh_'+table,limit});}
    const model=planModel(data.plans,data.plan_weekdays,data.plan_dates,[],data.occurrence_overrides,[],[]);
    const prior=accepted.has(row.context)?previous.find(p=>p.context===row.context):null;
    const since=prior?.schedule_at??prior?.checked_at??at;
    const changedDay=!!prior&&localDate(since,row.timezone)!==localDate(at,row.timezone);
    const midnight=dayBoundary(nextDate(localDate(at,row.timezone)),row.timezone);
    // A crossed date already requires one current refresh. Coalesce elapsed
    // boundaries instead of expanding a long idle interval or replaying it.
    const start=prior&&!changedDay?Math.min(since+1,at+1):at+1;
    const planned=occurrences(model,start,midnight).filter(o=>o.status==='planned'&&!o.clock_gap);
    const refresh=!!prior&&(aggregate?changedDay||planned.some(o=>o.at>since&&o.at<=at):prior.refresh_at<=at);
    const deadline=Math.min(midnight,...planned.filter(o=>o.at>at).map(o=>o.at),...(aggregate?[]:[at+3600000]));
    updates.set(row.context,{refresh,refresh_at:deadline,schedule_at:at,schedule_revision:row.revision});
  }
  return updates;
}
