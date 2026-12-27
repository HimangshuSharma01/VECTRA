import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSelectorFingerprint,
  matchFromSelectorMemory,
  upsertFingerprint,
} from '../src/shared/selector-memory';
import type { DomElementInfo } from '../src/shared/types';

test('selector memory excludes sensitive fields and self-heals after ID/class changes', () => {
  const sensitiveEl: DomElementInfo = {
    id: 1,
    tag: 'input',
    type: 'password',
    sensitive: true,
    text: '',
    ariaLabel: 'Password',
    rect: { x: 0, y: 0, w: 200, h: 32 },
  };
  assert.equal(buildSelectorFingerprint('https://example.com/login', 'enter password', sensitiveEl), null);

  const btn: DomElementInfo = {
    id: 4,
    tag: 'button',
    role: 'button',
    text: 'Compose',
    ariaLabel: 'Compose',
    rect: { x: 10, y: 70, w: 120, h: 44 },
  };
  const fp = buildSelectorFingerprint('https://mail.google.com/mail/u/0/#inbox', 'start compose', btn);
  assert.ok(fp);
  const mem = upsertFingerprint([], fp);

  // Later DOM gives the same button a completely different numeric ID
  const shiftedBtn: DomElementInfo = { ...btn, id: 87 };
  const matched = matchFromSelectorMemory(mem, 'https://mail.google.com/mail/u/0/#sent', 'start compose', [shiftedBtn]);
  assert.equal(matched?.id, 87);
});
