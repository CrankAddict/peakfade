import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTypedTime, typedTimeText } from '../public/lib/entry-time.js';
test('Coach: desktop typed time accepts common 24-hour and 12-hour forms', () => {
  for (const [text, value] of [['19:43','19:43'],['1943','19:43'],['19.43','19:43'],[' 7:05 ','07:05'],['705','07:05'],['7','07:00'],['00:00','00:00'],['23:59','23:59'],['7:43 pm','19:43'],['7:43PM','19:43'],['12 am','00:00'],['12pm','12:00'],['2:30 p.m.','14:30'],['230p','14:30']]) assert.equal(parseTypedTime(text), value, text);
  assert.equal(parseTypedTime(''), '');
  for (const text of ['24:00','19:60','13 pm','0 am','abc','19:4','1:2:3','123456']) assert.equal(parseTypedTime(text), null, text);
});
test('Coach: desktop typed time shows the app time format', () => {
  assert.equal(typedTimeText('19:43','24'), '19:43');
  assert.equal(typedTimeText('19:43','12'), '7:43 PM');
  assert.equal(typedTimeText('00:05','12'), '12:05 AM');
  assert.equal(typedTimeText('12:00','12'), '12:00 PM');
  assert.equal(typedTimeText('','12'), '');
});
