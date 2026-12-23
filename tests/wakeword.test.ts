import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchWakePhrase } from '../src/content/wakeword';

test('matchWakePhrase detects Hey Vectra / Hi Vectra with optional trailing command', () => {
  assert.deepEqual(matchWakePhrase('Hey Vectra'), { matched: true, command: '' });
  assert.deepEqual(matchWakePhrase('hi vectra'), { matched: true, command: '' });
  assert.deepEqual(matchWakePhrase('Okay Vectra, open YouTube'), {
    matched: true,
    command: 'open YouTube',
  });
  assert.deepEqual(matchWakePhrase('Hey vector play music'), {
    matched: false,
    command: '',
  });
  assert.deepEqual(matchWakePhrase('Hey vecter search for Java'), {
    matched: true,
    command: 'search for Java',
  });
  assert.deepEqual(matchWakePhrase('Random background conversation'), {
    matched: false,
    command: '',
  });
});
