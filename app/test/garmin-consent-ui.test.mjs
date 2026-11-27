import test from 'node:test';
import assert from 'node:assert/strict';
import { renderGarminSettings } from '../public/lib/garmin-ui.js';

// Settings > Garmin redraws after the consent box changes. The redrawn box must
// keep the tick, otherwise it looks as if it cannot be ticked (20 Nov 2026).
const data={garmin_enabled:true,settings:{timezone:'Europe/Copenhagen'},garmin:{state:'none'}};
const box=html=>/<input type="checkbox" name="garmin_consent"( checked)?>/.exec(html);
const connect=html=>/<button class="primary" type="submit"( disabled)?>Connect Garmin<\/button>/.exec(html);
test('Garmin connect: an unticked box keeps Connect Garmin disabled',()=>{
  const html=renderGarminSettings(data,{ui:{}});
  assert.ok(box(html));assert.equal(box(html)[1],undefined);
  assert.ok(connect(html));assert.equal(connect(html)[1],' disabled');
});
test('Garmin connect: a ticked box stays ticked after the redraw and enables Connect Garmin',()=>{
  const html=renderGarminSettings(data,{ui:{consent:true}});
  assert.equal(box(html)[1],' checked');
  assert.ok(connect(html));assert.equal(connect(html)[1],undefined);
});
test('Garmin connect: unticking again clears the tick and disables Connect Garmin',()=>{
  const html=renderGarminSettings(data,{ui:{consent:false}});
  assert.equal(box(html)[1],undefined);assert.equal(connect(html)[1],' disabled');
});
test('Garmin connect: a disconnected account keeps the tick after the redraw too',()=>{
  const html=renderGarminSettings({...data,garmin:{state:'disconnected',days:0,weights:0,cycles:0}},{ui:{consent:true}});
  assert.equal(box(html)[1],' checked');assert.equal(connect(html)[1],undefined);
});
