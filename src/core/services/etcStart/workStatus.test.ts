import test from 'node:test';
import assert from 'node:assert/strict';
import {workMode,readClock,mayShowEnd} from './workStatus';
test('unset or malformed company settings prompt without auto-end',()=>{
  for (const value of [null, undefined, 'automatic', {}, true, 'prompt']) assert.equal(workMode(value),'prompt');
  for (const value of ['linked','independent']) assert.equal(workMode(value),value);
});
test('manual handoff requires a matching stopped clock and verified live shift',()=>{
  const msg = {suiteShiftId:'p',hos:'off',requested:true};
  assert.equal(readClock(msg,'p').requested,true);
  assert.equal(readClock(msg,'other').requested,false);
  assert.equal(readClock({...msg,hos:'running'},'p').requested,false);
  assert.equal(readClock(null,'p').hos,'unknown');
  assert.equal(mayShowEnd(true,'p',{state:'open',periodId:'p'}),true);
  for (const current of [{state:'open',periodId:'p',offline:true},{state:'none'},{state:'open',periodId:'other'}])
    assert.equal(mayShowEnd(true,'p',current),false);
});
