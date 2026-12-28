import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isTabRestricted,
  parseTabShieldCommand,
  toggleTabRestrictedId,
} from '../src/shared/tab-shield';

test('parseTabShieldCommand detects restrict and unrestrict voice/text commands', () => {
  assert.equal(parseTabShieldCommand('restrict this tab'), 'restrict');
  assert.equal(parseTabShieldCommand('Hey Vectra protect this tab please'), 'restrict');
  assert.equal(parseTabShieldCommand('shield this tab'), 'restrict');
  assert.equal(parseTabShieldCommand("don't touch this tab"), 'restrict');
  assert.equal(parseTabShieldCommand('leave this tab alone'), 'restrict');

  assert.equal(parseTabShieldCommand('unrestrict this tab'), 'unrestrict');
  assert.equal(parseTabShieldCommand('unlock this tab'), 'unrestrict');
  assert.equal(parseTabShieldCommand('allow this tab'), 'unrestrict');
  assert.equal(parseTabShieldCommand('you can use this tab now'), 'unrestrict');

  assert.equal(parseTabShieldCommand('open YouTube'), null);
  assert.equal(parseTabShieldCommand('click submit'), null);
});

test('toggleTabRestrictedId and isTabRestricted manage tab IDs cleanly', () => {
  assert.equal(isTabRestricted(12, []), false);
  const on = toggleTabRestrictedId(12, [4]);
  assert.equal(on.restricted, true);
  assert.deepEqual(on.next, [4, 12]);
  assert.equal(isTabRestricted(12, on.next), true);

  const off = toggleTabRestrictedId(12, on.next);
  assert.equal(off.restricted, false);
  assert.deepEqual(off.next, [4]);
  assert.equal(isTabRestricted(12, off.next), false);
});
