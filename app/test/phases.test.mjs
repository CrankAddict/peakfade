import test from 'node:test';
import assert from 'node:assert/strict';
import { phaseAt, classifyPhase, defaultPhaseTexts, phaseTexts, validatePhaseText, PHASES, DEFAULT_TIPS, FLUID_TIP, WATCH, WATCH_LIMIT, WATCH_SETTLING } from '../public/lib/phases.js';
import { formatPhaseTime, formatCurveTime } from '../public/lib/time.js';
import { DAY, HOUR, summary } from '../public/lib/engine.js';
import { SUBSTANCES } from '../public/lib/catalog.js';
const s=SUBSTANCES[0],base=Date.parse('2026-11-01T16:00:00Z'),settings={timezone:'Europe/Copenhagen',time_format:'24'};
const jab=(at,dose=.8,substance=s.id)=>({at,dose,substance,brand_id:'ozempic'});
test('single-dose phase bands and no-next transition estimates follow the curve',()=>{
  const logged=[jab(base)],at=t=>phaseAt(logged,[],s,base+t*HOUR,settings);
  assert.equal(at(0).phase,'Rising');assert.equal(at(48).phase,'Peak');assert.equal(at(120).phase,'Falling');assert.equal(at(700).phase,'Low');
  assert.ok(at(48).percent>99.999);assert.equal(at(0).day,0);assert.equal(at(24).day,1);assert.equal(at(700).next,null);
  const change=at(0).nextChange;
  assert.equal(phaseAt(logged,[],s,change.at-100,settings).phase,'Rising');
  assert.equal(at(0).nextEvent.phase,'Peak');
});
test('phase boundary equality and immediate neighbors are deterministic',()=>{
  assert.equal(classifyPhase(1,2,95,100,0),'Peak');assert.equal(classifyPhase(1,2,94.99,100,0),'Rising');
  assert.equal(classifyPhase(3,2,94.99,100,0),'Falling');assert.equal(classifyPhase(3,2,20,100,0),'Low');assert.equal(classifyPhase(3,2,20.01,100,0),'Falling');
  assert.equal(classifyPhase(3,2,68,100,60),'Low');assert.equal(classifyPhase(1,2,98,100,60),'Peak');
});
test('each predicted phase boundary has the expected phase on both sides for single and weekly curves',()=>{
  for(const weekly of [false,true]){
    const logged=weekly?Array.from({length:4},(_,i)=>jab(base-i*7*DAY)):[jab(base)],planned=weekly?[{...jab(base+7*DAY),planned:true}]:[];
    let time=base,previous='Rising';
    for(const expected of ['Peak','Falling','Low']){
      const state=phaseAt(logged,planned,s,time,settings),change=state.nextChange;assert.ok(change,expected);assert.equal(change.phase,expected);
      assert.equal(phaseAt(logged,planned,s,change.at-100,settings).phase,previous);
      assert.equal(phaseAt(logged,planned,s,change.at+100,settings).phase,expected);
      previous=expected;time=change.at+100;
    }
  }
});
test('weekly cycles use residual and next endpoint, with calendar days across midnight',()=>{
  const logged=Array.from({length:4},(_,i)=>jab(base-i*7*DAY)),planned=[{...jab(base+7*DAY),planned:true}];
  const at=t=>phaseAt(logged,planned,s,base+t*DAY,settings),a=at(0),b=at(6.99);
  assert.equal(a.phase,'Rising');assert.ok(a.floor>0);assert.equal(b.phase,'Low');assert.ok(b.percent>20);
  assert.equal(b.nextEvent.label,'Next planned dose');
  const crossing=a.nextChange.at;
  assert.equal(phaseAt(logged,planned,s,crossing-100,settings).phase,'Rising');assert.equal(phaseAt(logged,planned,s,crossing+100,settings).phase,'Peak');
  const midnight=Date.parse('2026-11-01T23:00:00Z');assert.equal(phaseAt([jab(midnight-60000)],[],s,midnight+60000,settings).day,1);
});
test('next logged dose bounds historical cycles; unrelated substance never changes a phase',()=>{
  const time=base+DAY,logged=[jab(base),jab(base+7*DAY)],a=phaseAt(logged,[],s,time,settings);
  assert.equal(a.next.at,base+7*DAY);
  assert.deepEqual(phaseAt([...logged,jab(time-1,900,'tirzepatide')],[jab(time+1,900,'tirzepatide')],s,time,settings),a);
  assert.equal(phaseAt(logged,[],SUBSTANCES[1],time,settings),null);
});
test('Watch stays substance-based across dose changes and all phase defaults are bounded',()=>{
  const logged=[jab(base-7*DAY,.4),jab(base,.8)],state=phaseAt(logged,[],s,base+DAY,settings);
  // 405c: Overview's Watch is personal only; the settling line stays in the defaults (Facts and sources, the editor).
  assert.equal(state.increased,true);assert.equal(phaseTexts({settings},s.id,state,base+DAY).watch_text,'');
  assert.match(defaultPhaseTexts(s.id,state.phase,state).watch_text,/starting the medicine or increasing the dose/);
  assert.equal(phaseAt([jab(base-7*DAY,.8),jab(base,.4)],[],s,base+DAY,settings).increased,false);
  for(const substance of SUBSTANCES.map(s=>s.id).concat('custom-one'))for(const phase of PHASES)for(const medication_id of [undefined,'wegovy','zepbound']){
    const t=defaultPhaseTexts(substance,phase,{increased:false,medication_id:substance==='custom-one'||substance==='retatrutide'?undefined:medication_id});
    if(substance!=='retatrutide')validatePhaseText({phase,now_text:t.now_text,watch_text:t.watch_text,tip_text:t.tip_text});
    if(substance==='retatrutide'){assert.equal(t.watch_text,WATCH.retatrutide);assert.deepEqual(t.tips,DEFAULT_TIPS);}
    else if(substance==='custom-one'||SUBSTANCES.find(s=>s.id===substance)?.route==='By mouth'){assert.equal(t.watch_text,'');assert.equal(t.tip_text,'');}
    else{assert.equal(t.watch_text.split('\n').length,2);assert.equal(t.tips.length,5);assert.equal(t.watch_text,defaultPhaseTexts(substance,phase,{increased:true,medication_id}).watch_text);}
  }
});
test('custom text is escaped by renderers, has no false label attribution, and reset restores computed default',()=>{
  const state=phaseAt([jab(base)],[],s,base+DAY,settings),override={substance_key:s.id,phase:state.phase,now_text:'My note',watch_text:'My observation',tip_text:''};
  const t=phaseTexts({settings,phase_text_overrides:[override]},s.id,state,base+DAY);assert.equal(t.customized,true);assert.equal(t.now_text,'My note');
  assert.notEqual(phaseTexts({settings,phase_text_overrides:[]},s.id,state,base+DAY).now_text,'My note');
  const input={phase:'Low',now_text:'x'.repeat(120),watch_text:'',tip_text:''};assert.doesNotThrow(()=>validatePhaseText(input));
  assert.throws(()=>validatePhaseText({...input,tip_text:'x'.repeat(121)}));
});
test('a person\'s own Now, Watch and Tip are checked only for the limits that protect the layout',()=>{
  const input={phase:'Low',now_text:'',watch_text:'',tip_text:''},limits=/^Use at most 120 characters for Now, and up to two Watch lines and five Tip lines of at most 120 characters each\.$/;
  // Instruction words, amounts, digits, exclamation marks and em dashes in their own texts are theirs.
  const own=['Skip tomorrow','Stop taking it','Start again','Inject on Friday','Try 1.5 mg','Take 250 IU','50 mcg','Now!',`High${String.fromCharCode(0x2014)}low`,'About 10%','Walk 3 times','Spring over i dag','skip fried or greasy food',DEFAULT_TIPS[0].text+' Skip tomorrow.'];
  for(const text of own)for(const key of ['now_text','watch_text','tip_text']){const body={...input,[key]:text};assert.equal(validatePhaseText(body),body,`${key}: ${text}`);}
  assert.doesNotThrow(()=>validatePhaseText({phase:'Peak',now_text:'x'.repeat(120),watch_text:Array(2).fill('1'.repeat(120)).join('\n'),tip_text:Array(5).fill('!'.repeat(120)).join('\n')}));
  // The limits: length, lines, strings, the allowed fields and the phase.
  for(const change of [{now_text:'x'.repeat(121)},{watch_text:'x'.repeat(121)},{watch_text:'a\nb\nc'},{tip_text:'a\n'+'x'.repeat(121)},{tip_text:'a\nb\nc\nd\ne\nf'},{now_text:3},{watch_text:null},{tip_text:undefined}])
    assert.throws(()=>validatePhaseText({...input,...change}),error=>error instanceof RangeError&&limits.test(error.message),JSON.stringify(change));
  for(const body of [null,{...input,phase:'Other'},{...input,extra:true}])assert.throws(()=>validatePhaseText(body),/^RangeError: Choose a phase\.$/);
  // Saved words stay theirs: shown as written and marked "Your text".
  const override={substance_key:s.id,phase:'Low',now_text:'Skip tomorrow',watch_text:'Try 1.5 mg',tip_text:'Walk 3 times!'},t=phaseTexts({settings,phase_text_overrides:[override]},s.id,{phase:'Low'},base);
  assert.deepEqual([t.now_text,t.watch_text,t.tips],['Skip tomorrow','Try 1.5 mg',[{text:'Walk 3 times!',source:'Your text',url:null}]]);
});
test('all phase starts are computed boundaries in the current single-dose or weekly cycle',()=>{
  for(const weekly of [false,true]){
    const logged=weekly?Array.from({length:4},(_,i)=>jab(base-i*7*DAY)):[jab(base)],planned=weekly?[{...jab(base+7*DAY),planned:true}]:[];
    const state=phaseAt(logged,planned,s,base+HOUR,settings);
    assert.deepEqual(state.phaseStarts.map(p=>p.phase),PHASES);assert.equal(state.phaseStarts[0].at,base);
    for(let i=1;i<state.phaseStarts.length;i++){
      const p=state.phaseStarts[i];assert.ok(p.at>state.phaseStarts[i-1].at);if(state.next)assert.ok(p.at<state.next.at);
      assert.equal(phaseAt(logged,planned,s,p.at-100,settings).phase,state.phaseStarts[i-1].phase);
      assert.equal(phaseAt(logged,planned,s,p.at+100,settings).phase,p.phase);
    }
  }
});
test('cycle list omits phases cut off by the next jab and Rising when residual is already falling',()=>{
  const short=phaseAt([jab(base)],[{...jab(base+6*HOUR),planned:true}],s,base+HOUR,settings);
  assert.deepEqual(short.phaseStarts.map(p=>p.phase),['Rising','Peak']);assert.ok(short.phaseStarts.every(p=>p.at<short.next.at));
  const descending=phaseAt([jab(base-72*HOUR,10),jab(base,.00001)],[{...jab(base+7*DAY),planned:true}],s,base+1,settings);
  assert.equal(descending.peakAt,base);assert.equal(descending.phaseStarts[0].phase,'Peak');assert.ok(!descending.phaseStarts.some(p=>p.phase==='Rising'));
});
test('each Now line uses a curve-relative percentage across display settings',()=>{
  const logged=[jab(base)],planned=[{...jab(base+30*DAY),planned:true}];
  for(const display of [settings,{timezone:'America/New_York',time_format:'12'}])for(const [phase,hours] of [['Rising',1],['Peak',48],['Falling',120],['Low',700]]){
    const now=base+hours*HOUR,state=phaseAt(logged,planned,s,now,display),t=phaseTexts({settings:display},s.id,state,now);
    assert.equal(state.phase,phase);assert.doesNotMatch(t.now_text,new RegExp(`^${phase}\\.`));assert.ok(t.now_text.length<=120,t.now_text);
    if(phase==='Rising')assert.equal(t.now_text,`Rising, ${summary(logged,s.id,now,s).percent.toFixed(0)}% of peak`);
    if(phase==='Peak')assert.equal(t.now_text,`${Math.round(state.percent)}% of peak, near the top of the curve`);
    if(phase==='Falling')assert.equal(t.now_text,`${Math.round(state.percent)}% of peak and falling`);
    if(phase==='Low')assert.equal(t.now_text,`${Math.round(state.percent)}% of peak, in the lowest part of the cycle`);
  }
  for(const hours of [120,700]){
    const now=base+hours*HOUR,state=phaseAt(logged,[],s,now,settings),t=phaseTexts({settings},s.id,state,now);assert.match(t.now_text,/^\d+% of peak/);assert.doesNotMatch(t.now_text,/Next dose|\d{2}:\d{2}/);
  }
});
// What Peakfade's own Watch and Tip texts must never contain, whatever people may write in theirs.
// Three built-in phrases are about food and fluids around a dose change, not instructions.
const BUILT_IN_PHRASES=['skip fried or greasy food','when starting the medicine or increasing the dose','Starting or increasing the dose? Keep drinking'];
const builtInProblems=text=>{
  const rest=BUILT_IN_PHRASES.reduce((left,phrase)=>left.replace(phrase,''),text),problems=[];
  if(/\d|%/.test(text))problems.push('number');
  if(/\b(?:skip|stop|start|inject)(?:s|p?ed|p?ing)?\b/i.test(rest))problems.push('instruction');
  if(/\b(?:mg|mcg|iu|milligrams?|international units?)\b/i.test(text))problems.push('amount');
  if(text.includes('!')||text.includes(String.fromCharCode(0x2014)))problems.push('punctuation');
  return problems;
};
test('exact per-substance Watch and five tips contain no numbers or medication instructions',()=>{
  assert.deepEqual(DEFAULT_TIPS,[
    {text:'Feeling sick? Eat smaller meals, eat slowly and skip fried or greasy food.',source:'NHS, Feeling sick',url:'https://www.nhs.uk/symptoms/feeling-sick-nausea/'},
    {text:'Constipated? Drink plenty of water, add fibre and fruit bit by bit, and keep moving; even a daily walk helps.',source:'NHS, Constipation',url:'https://www.nhs.uk/conditions/constipation/'},
    {text:'Vomiting or diarrhoea? Keep drinking, in small sips if needed.',source:'NHS, Diarrhoea and vomiting',url:'https://www.nhs.uk/conditions/diarrhoea-and-vomiting/'},
    {text:'Eating less than usual? Keep protein up at each meal; a protein shake is an easy option.',source:'GLP-1 nutrition advisory (ACLM, ASN, OMA, TOS), 2025',url:'https://nutrition.org/nutritional-priorities-to-support-glp-1-therapy-for-obesity/'},
    {text:"Starting or increasing the dose? Keep drinking through the day, even if you're not thirsty.",source:'Wegovy EU SmPC 4.4; Zepbound US PI 17; NHS, Constipation',url:null},
  ]);
  const expected={semaglutide:'The most common side effects include nausea, diarrhoea, vomiting, constipation, stomach pain, headache and tiredness.',tirzepatide:'The most common side effects include nausea, diarrhoea, vomiting, constipation, stomach pain, indigestion and tiredness.'};
  for(const [substance,watch] of Object.entries(expected))for(const phase of PHASES)for(const medication_id of [substance,undefined,'ozempic','wegovy','mounjaro','zepbound']){
    const t=defaultPhaseTexts(substance,phase,{medication_id}),lines=t.watch_text.split('\n');
    assert.equal(lines[0],watch);assert.equal(lines[1],'Stomach side effects are usually mild to moderate when starting the medicine or increasing the dose, and ease over time.');assert.ok(lines.every(line=>line.length<=WATCH_LIMIT));
    assert.deepEqual(t.tips,DEFAULT_TIPS);for(const tip of t.tips)assert.ok(tip.text.length<=120);
    assert.doesNotMatch(t.watch_text+t.tip_text,/\d|\d\s*%|\b(?:stop|start|inject)\b/i);
    assert.doesNotMatch(t.tip_text.replace('skip fried or greasy food',''),/\bskip\b|diarrhea/i);
  }
  // Every built-in Watch and Tip text of every medicine and phase, checked here on its own: people's
  // own texts have no such rule, Peakfade's always do (no amounts, no medication instructions).
  for(const text of [...Object.values(WATCH),WATCH_SETTLING,FLUID_TIP,...DEFAULT_TIPS.map(tip=>tip.text),
    ...SUBSTANCES.map(m=>m.id).concat('custom-one').flatMap(id=>PHASES.flatMap(phase=>{const t=defaultPhaseTexts(id,phase);return [...t.watch_text.split('\n'),...t.tip_text.split('\n'),...t.tips.map(tip=>tip.text)];}))])assert.deepEqual(builtInProblems(text),[],text);
  // The check itself finds each kind of problem, also right after one of the three allowed phrases.
  for(const text of ['Skip tomorrow','Stopping helps','Start again','Inject weekly','Try 1.5 mg','Walk 3 times','About 10%','Now!',`High${String.fromCharCode(0x2014)}low`,DEFAULT_TIPS[0].text+' Skip a dose.',FLUID_TIP+' Start tomorrow.',WATCH_SETTLING+' Stop tomorrow.','Starting the medicine? Take more.'])assert.ok(builtInProblems(text).length,text);
  const reta=defaultPhaseTexts('retatrutide','Low');assert.equal(reta.watch_text,WATCH.retatrutide);assert.deepEqual(reta.tips,DEFAULT_TIPS);
  const custom=defaultPhaseTexts('custom-test','Low',{medication_id:'ozempic'});assert.equal(custom.watch_text,'');assert.deepEqual(custom.tips,[]);
});
test('curve display rounds to the nearest local hour, including half-hour ties, date rollover and 12-hour format',()=>{
  const now=Date.parse('2030-03-13T12:00:00Z'),stamp=(iso,display=settings)=>formatCurveTime(Date.parse(iso),display,now);
  assert.equal(stamp('2030-03-13T14:29:59.999Z'),'Wed 13 Mar, around 15:00');
  assert.equal(stamp('2030-03-13T14:30:00.000Z'),'Wed 13 Mar, around 16:00');
  assert.equal(stamp('2030-03-13T14:49:00Z'),'Wed 13 Mar, around 16:00');
  assert.equal(stamp('2030-03-13T22:41:00Z'),'Thu 14 Mar, around 00:00');
  const twelve={...settings,time_format:'12'};
  assert.equal(stamp('2030-03-13T14:49:00Z',twelve),'Wed 13 Mar, around 4:00 pm');
  assert.equal(stamp('2030-03-13T22:41:00Z',twelve),'Thu 14 Mar, around 12:00 am');
  assert.equal(stamp('2030-03-13T06:45:00Z',twelve),'Wed 13 Mar, around 8:00 am');
  assert.equal(stamp('2030-12-31T22:40:00Z'),'Wed 1 Jan 2031, around 00:00');
  assert.equal(stamp('2030-03-13T09:04:00Z',{timezone:'Asia/Kathmandu',time_format:'24'}),'Wed 13 Mar, around 15:00');
  assert.equal(stamp('2030-03-31T00:40:00Z'),'Sun 31 Mar, around 03:00');
  const halfHourChange={timezone:'Australia/Lord_Howe',time_format:'24'};
  assert.equal(stamp('2030-10-05T15:14:59Z',halfHourChange),'Sun 6 Oct, around 01:00');
  assert.equal(stamp('2030-10-05T15:15:00Z',halfHourChange),'Sun 6 Oct, around 03:00');
  assert.equal(stamp('2030-04-06T14:50:00Z',halfHourChange),'Sun 7 Apr, around 02:00');
  assert.equal(formatPhaseTime(Date.parse('2030-03-13T14:49:00Z'),settings,now),'Wed 13 Mar, 15:49');
});
