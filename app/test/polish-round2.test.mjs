import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderSettings } from '../public/lib/render.js';
import { profileSettings, settingsWeight, renderHomeWeight, renderWeight, formatWeightChange, weightRecency } from '../public/lib/logs-ui.js';
import { weightFacts } from '../public/lib/logs.js';
import { plannerFixture, withLogs } from '../scripts/fixtures.mjs';
const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8');
const now=Date.parse('2030-04-03T12:00:00Z');
const entry=(id,date,kg,at=date+'T08:00:00.000Z')=>({id,kg,entry_date:date,date_only:0,occurred_at:at,timezone:'UTC'});
const data=(weights,unit='kg')=>({...withLogs(plannerFixture()),weights,settings:{timezone:'UTC',time_format:'24',weight_unit:unit,height_cm:175,goal_weight_kg:null}});
const contextLine=html=>html.match(/<p class="weight-context fine">([^<]+)<\/p>/)?.[1];
function assertProfileSeparation(html) {
  const profile=html.match(/<section class="panel profile-panel"><h2>Profile<\/h2>([\s\S]*?)<\/section>/)?.[1];assert.ok(profile);
  const form=profile.match(/<form data-form="profile">([\s\S]*?)<\/form>/);assert.ok(form);
  assert.match(form[1],/Save profile/);assert.doesNotMatch(form[1],/data-log-new|Latest weight|No weight logged|name="(?:weight|current_weight)"/);
  const after=profile.slice(profile.indexOf('</form>')+7);
  assert.match(after,/<div class="profile-weight">/);assert.match(after,/<button type="button" data-log-new="weight">Log weight<\/button>/);
  assert.equal((html.match(/data-log-new="weight"/g)||[]).length,1);assert.doesNotMatch(html,/<h2>Weight<\/h2>/);
}
test('232a: Settings weight is below Save profile, outside its form, with no separate Weight section',()=>{
  for(const unit of ['kg','lb'])for(const weights of [[],[entry('a','2030-04-02',80)]]){
    const d=data(weights,unit),html=renderSettings(d,{now});assertProfileSeparation(html);
    assertProfileSeparation(profileSettings(d,now));
    assert.match(html,weights.length?/Latest weight .* · yesterday/:/No weight logged/);
  }
  const valid=profileSettings(data([]),now);
  assert.throws(()=>assertProfileSeparation(valid.replace('</form>','').replace('</div></section>','</div></form></section>')),'Must reject placing the weight control in the profile form');
  const css=read('../public/styles.css');assert.match(css,/\.profile-weight\{border-top:1px solid var\(--border\);margin-top:16px;padding-top:8px\}/);
});
test('235a: Overview 0/1/2+ weights share exact Weight-page since-first text in kg and lb',()=>{
  for(const unit of ['kg','lb']){
    const empty=renderHomeWeight(data([],unit),{now});assert.equal(contextLine(empty),undefined);assert.doesNotMatch(empty,/weight-now/);
    assert.equal(contextLine(renderHomeWeight(data([entry('one','2030-04-01',83.8)],unit),{now})),'2 days ago');
    for(const kg of [83.8,91,90,89.99,90.01]){
      const d=data([entry('middle','2030-03-30',87),entry('last','2030-04-01',kg),entry('first','2030-03-01',90)],unit);
      const facts=weightFacts(d.weights,now,'UTC'),page=renderWeight(d,{now});
      // 166a: the Weight page shows the number with a smaller unit; its text is unchanged.
      const weightText=page.match(/href="#sources\/weight-since-first"[^>]*>([\s\S]*?)<\/a>/)?.[1].replace(/<[^>]+>/g,'');assert.ok(weightText);
      assert.equal(formatWeightChange(facts.sinceFirst,unit),weightText);
      assert.equal(contextLine(renderHomeWeight(d,{now})),weightText+' since start · 2 days ago');
    }
  }
  assert.equal(formatWeightChange(-6.2,'kg'),'-6.2\u00a0kg');assert.equal(formatWeightChange(1,'kg'),'+1.0\u00a0kg');
  assert.equal(formatWeightChange(0,'kg'),'0.0\u00a0kg');assert.equal(formatWeightChange(-.01,'kg'),'0.0\u00a0kg');
  assert.equal(formatWeightChange(-10,'lb'),'-22.0\u00a0lb');
});
test('236a: Overview and Settings share today, yesterday and N calendar days, not elapsed 24-hour periods',()=>{
  for(const [date,word] of [['2030-04-03','today'],['2030-04-02','yesterday'],['2030-03-31','3 days ago']]){
    const w=entry('w',date,80),d=data([w]);
    assert.equal(weightRecency(w,'UTC',now),word);assert.equal(contextLine(renderHomeWeight(d,{now})),word);
    assert.ok(settingsWeight(d,now).includes(' · '+word));assert.doesNotMatch(settingsWeight(d,now),/1 day ago/);
  }
  const spring=entry('spring','2026-03-29',80,'2026-03-28T23:30:00.000Z');
  assert.equal(weightRecency(spring,'Europe/Copenhagen',Date.parse('2026-03-29T22:10:00Z')),'yesterday');
  const fall=entry('fall','2026-10-25',80,'2026-10-24T22:30:00.000Z');
  assert.equal(weightRecency(fall,'Europe/Copenhagen',Date.parse('2026-10-25T23:10:00Z')),'yesterday');
  const year=entry('year','2029-12-30',80,'2029-12-30T23:00:00.000Z');
  assert.equal(weightRecency(year,'America/Los_Angeles',Date.parse('2030-01-01T00:30:00Z')),'yesterday');
  const dateOnly={...entry('day','2030-04-02',80),date_only:1,occurred_at:'2030-04-03T00:00:00.000Z'};
  assert.equal(weightRecency(dateOnly,'UTC',now),'yesterday');
});
test('235a: Overview and Settings retain the round 1 same-day latest ordering and exclude future days',()=>{
  const d=data([entry('future','2030-04-04',30),entry('timed','2030-04-03',85),entry('first','2030-03-01',90),
    {...entry('untimed','2030-04-03',84,'2030-04-03T11:00:00.000Z'),date_only:1}]);
  const facts=weightFacts(d.weights,now,'UTC');assert.equal(facts.last.id,'untimed');
  assert.match(renderHomeWeight(d,{now}),/>84.0\u00a0kg<\/p>/);
  assert.equal(contextLine(renderHomeWeight(d,{now})),'-6.0\u00a0kg since start · today');
  assert.match(settingsWeight(d,now),/Latest weight 84.0\u00a0kg · today/);
});
test('235a: the added secondary line can wrap at phone widths and stays beneath the laptop value',()=>{
  const css=read('../public/styles.css');
  const rule=css.match(/\.home-weight \.weight-context\{([^}]+)\}/)[1];
  assert.match(rule,/font-size:14px/);assert.match(rule,/overflow-wrap:anywhere;min-width:0;max-width:100%/);
  assert.doesNotMatch(rule,/white-space:nowrap|width:\d+px/);
  assert.match(css,/\.home-summary \.home-weight\{display:block\}/);
  assert.match(css,/\.home-summary \.home-weight button\{margin:0 0 0 auto\}/);
  assert.doesNotMatch(css,/\.home-summary \.home-weight\{[^}]*grid-template/);
  for(const width of [320,360,390]){
    // Box allowance only: glyph metrics and actual wrap are browser acceptance.
    const content=width-40,label=100,gap=16,available=content-label-gap;
    assert.ok(available>=164);
    const line=contextLine(renderHomeWeight(data([entry('a','2030-03-01',90),entry('b','2030-04-01',83.8)]),{now}));
    assert.equal(line,'-6.2\u00a0kg since start · 2 days ago');
  }
});
test('round 2 previews show Profile integration, Overview context, one-entry state and sign-out copy',()=>{
  for(const name of ['settings-phone','settings-desktop']){
    const html=read('../../preview/'+name+'.html'),profile=html.match(/<section class="panel profile-panel"><h2>Profile<\/h2>([\s\S]*?)<\/section>/)?.[1];
    assert.ok(profile);assert.match(profile,/Save profile<\/button><\/div><div class="profile-weight">/);assert.doesNotMatch(html,/<h2>Weight<\/h2>/);
  }
  for(const name of ['home-phone','home-desktop'])assert.match(read('../../preview/'+name+'.html'),/class="weight-context fine">-1\.2\u00a0kg since start · yesterday<\/p>/);
  const one=read('../../preview/home-one-phone.html');assert.match(one,/class="weight-context fine">yesterday<\/p>/);assert.doesNotMatch(one,/since start/);
  const account=read('../../preview/delete-account-dialog-phone.html');assert.match(account,/<p>You will be signed out\.<\/p>/);assert.doesNotMatch(account,/Signing in is handled/);
});

import { previewName } from '../scripts/recap-fixtures.mjs';
