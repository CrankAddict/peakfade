import test from 'node:test';
import assert from 'node:assert/strict';
import { solveKa, doseLevel, levelAt, sampleSeries, summary, peakAfterLast, HOUR, DAY, validatePK } from '../public/lib/engine.js';
import { SUBSTANCES } from '../public/lib/catalog.js';
const close=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}; tolerance ${tol}`);
// Choose ke=ln2/10 and ka=2ke. Then tmax=ln2/(ka-ke)=10h.
const pk={halfLife:10,tmax:10,F:0.8};
test('single dose at tmax equals hand-calculated analytic maximum',()=>{
  // A(10)=D F * 2 * (1/2 - 1/4) = 0.5 D F = 1.2mg for D=3,F=.8.
  close(solveKa(10,10),2*Math.LN2/10);close(doseLevel(3,10,pk),1.2);
  assert.ok(doseLevel(3,9.99,pk)<1.2);assert.ok(doseLevel(3,10.01,pk)<1.2);
});
test('one and two half-lives after a dose, with absorption already negligible',()=>{
  // ka=100ke: tmax=ln100/(99ke). At 10/20h, exp(-ka*t)=2^-100/2^-200.
  // A=DF*(100/99)*(2^-n - 2^(-100n)); at n=1,2 effectively 1/2 and 1/4.
  const p={halfLife:10,tmax:Math.log(100)/(99*Math.LN2/10),F:0.8};
  close(doseLevel(3,10,p),3*.8*100/99*(.5-2**-100));
  close(doseLevel(3,20,p),3*.8*100/99*(.25-2**-200));
});
test('superposition, future exclusion, brands grouped by substance, and independent substances',()=>{
  const jabs=[{substance:'a',at:0,dose:3},{substance:'a',at:10*HOUR,dose:2},{substance:'b',at:0,dose:100},{substance:'a',at:21*HOUR,dose:999}];
  // At 20h: 3*.8*2*(1/4-1/16) + 2*.8*2*(1/2-1/4) = .9+.8 =1.7.
  close(levelAt(jabs,'a',20*HOUR,pk),1.7);close(levelAt(jabs,'b',20*HOUR,pk),30);
  close(levelAt(jabs,'a',-HOUR,pk),0);close(levelAt(jabs,'a',0,pk),0);
  assert.equal(sampleSeries(jabs,[{id:'a',...pk},{id:'b',...pk}],0,20*HOUR,3)[2].levels.a,levelAt(jabs,'a',20*HOUR,pk));
});
test('ka solver round trips supplied defaults, custom PK and near-boundary parameters',()=>{
  for(const p of [...SUBSTANCES,{halfLife:18,tmax:3,F:.62},{halfLife:100,tmax:100/Math.LN2*(1-1e-7),F:1}]){
    const ke=Math.LN2/p.halfLife,ka=solveKa(p.halfLife,p.tmax);
    assert.ok(ka>ke);close(Math.log1p((ka-ke)/ke)/(ka-ke),p.tmax,1e-7);
  }
});
test('custom medication with independent analytic calculation',()=>{
  // Custom ke=ln2/18, ka=3ke, tmax=ln3/(2ke). Amax=DF*3/2*(3^-1/2-3^-3/2).
  const p={halfLife:18,tmax:Math.log(3)/(2*Math.LN2/18),F:.62};
  close(doseLevel(4,p.tmax,p),4*.62*1.5*(3**-.5-3**-1.5));
});
test('independent RK4 ODE integration agrees over a multi-dose schedule within 2e-7 mg',()=>{
  // Integrate depot G'=-ka G and central A'=ka G-ke A. Each injection adds D*F
  // to G, never directly to A. ka is chosen independently, not via solveKa.
  const ke=Math.LN2/18,ka=.24,p={halfLife:18,tmax:Math.log(ka/ke)/(ka-ke),F:.73};
  const schedule=[{at:0,dose:2},{at:37*HOUR,dose:1.2},{at:91*HOUR,dose:3.1},{at:160*HOUR,dose:.7}].map(j=>({...j,substance:'custom'}));
  const dt=.025;let g=0,a=0,maxError=0;
  const derivative=(g,a)=>[-ka*g,ka*g-ke*a];
  for(let step=0;step<=240/dt;step++){
    const t=step*dt;
    for(const j of schedule)if(Math.abs(t-j.at/HOUR)<1e-9)g+=j.dose*p.F;
    if(step%40===0){const exact=levelAt(schedule,'custom',t*HOUR,p);maxError=Math.max(maxError,Math.abs(a-exact));close(a,exact,2e-7);}
    const k1=derivative(g,a),k2=derivative(g+k1[0]*dt/2,a+k1[1]*dt/2),k3=derivative(g+k2[0]*dt/2,a+k2[1]*dt/2),k4=derivative(g+k3[0]*dt,a+k3[1]*dt);
    g+=dt/6*(k1[0]+2*k2[0]+2*k3[0]+k4[0]);a+=dt/6*(k1[1]+2*k2[1]+2*k3[1]+k4[1]);
  }
  console.log(`RK4 maximum absolute error over 241 samples: ${maxError} mg; tolerance 2e-7 mg; dt 0.025 h`);
});
test('latest-jab peak includes residual, excludes future, and threshold uses falling limb',()=>{
  const jabs=[{substance:'a',at:0,dose:3},{substance:'a',at:10*HOUR,dose:2},{substance:'a',at:999*HOUR,dose:999}];
  // After jab 2, slow=3/2+2=3.5, fast=3/4+2=2.75, so peak delay=ln(2*2.75/3.5)/ke.
  const peak=peakAfterLast(jabs,'a',10*HOUR,pk);
  close((peak.at-10*HOUR)/HOUR,Math.log(5.5/3.5)/(Math.LN2/10));
  close(summary(jabs,'a',peak.at,pk).percent,100);
  const s=summary(jabs,'a',10*HOUR,pk),crossing=10*HOUR+s.daysBelow10*DAY;
  close(levelAt(jabs,'a',crossing,pk),.1*peak.level,1e-8);
  assert.ok(levelAt(jabs,'a',crossing-HOUR,pk)>.1*peak.level);
  assert.ok(levelAt(jabs,'a',crossing+HOUR,pk)<.1*peak.level);
  const rising=summary([{substance:'a',at:0,dose:3}],'a',0,pk);assert.ok(rising.daysBelow10>0);
  assert.equal(summary(jabs,'a',800*HOUR,pk).daysBelow10,0);
  assert.equal(summary([],'a',0,pk).percent,null);
});
test('invalid and valid-neighbor PK constraints and sample bounds',()=>{
  for(const bad of [{...pk,F:0},{...pk,F:1.01},{...pk,tmax:10/Math.LN2},{...pk,halfLife:0},{...pk,tmax:NaN}])assert.throws(()=>validatePK(bad));
  assert.doesNotThrow(()=>validatePK({...pk,tmax:10/Math.LN2*.999}));
  assert.throws(()=>sampleSeries([],[],1,0));assert.throws(()=>sampleSeries([],[],0,1,1));
});
test('near-equal absorption/elimination rates remain finite at machine precision',()=>{
  const p={halfLife:10,tmax:10/Math.LN2*(1-Number.EPSILON),F:.8};
  const jabs=[{substance:'a',at:0,dose:3}];
  assert.ok(solveKa(p.halfLife,p.tmax)>Math.LN2/p.halfLife);
  // As ka -> ke, A(t) -> DF*ke*t*exp(-ke*t), so Amax -> DF/e.
  const peak=peakAfterLast(jabs,'a',0,p);
  close(peak.at/HOUR,10/Math.LN2,1e-8);close(peak.level,2.4/Math.E,1e-10);
  const s=summary(jabs,'a',peak.at,p);close(s.percent,100,1e-8);assert.ok(Number.isFinite(s.daysBelow10));
});
