import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectHostOsFromHint,
  getKeyDescriptor,
  normalizeModifiersForOs,
  resolveBrowserShortcut,
  splitCombinedShortcut,
} from '../src/shared/keyboard';

test('detectHostOsFromHint accurately identifies macOS, Windows, ChromeOS, and Linux', () => {
  assert.equal(detectHostOsFromHint('mac'), 'mac');
  assert.equal(detectHostOsFromHint('MacIntel'), 'mac');
  assert.equal(detectHostOsFromHint('win'), 'win');
  assert.equal(detectHostOsFromHint('Win32'), 'win');
  assert.equal(detectHostOsFromHint('cros'), 'cros');
  assert.equal(detectHostOsFromHint('linux'), 'linux');
  assert.equal(detectHostOsFromHint('', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'), 'mac');
  assert.equal(detectHostOsFromHint('', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'win');
});

test('normalizeModifiersForOs swaps Ctrl <-> Cmd automatically while preserving terminals', () => {
  assert.deepEqual(normalizeModifiersForOs('c', ['ctrl'], 'mac'), ['meta']);
  assert.deepEqual(normalizeModifiersForOs('v', ['ctrl'], 'mac'), ['meta']);
  assert.deepEqual(normalizeModifiersForOs('a', ['ctrl'], 'mac'), ['meta']);
  assert.deepEqual(normalizeModifiersForOs('c', ['meta'], 'win'), ['ctrl']);
  assert.deepEqual(normalizeModifiersForOs('z', ['meta', 'shift'], 'win'), ['ctrl', 'shift']);
  // Keep raw Ctrl+C inside web terminals on macOS
  assert.deepEqual(normalizeModifiersForOs('c', ['ctrl'], 'mac', true), ['ctrl']);
});

test('splitCombinedShortcut parses "Ctrl+C", "Command+Shift+Z", and Space aliases', () => {
  assert.deepEqual(splitCombinedShortcut('Ctrl+C'), { key: 'C', modifiers: ['ctrl'] });
  assert.deepEqual(splitCombinedShortcut('Command + Shift + Z'), { key: 'Z', modifiers: ['meta', 'shift'] });
  assert.deepEqual(splitCombinedShortcut('Spacebar'), { key: ' ', modifiers: [] });
  assert.deepEqual(getKeyDescriptor('Space'), { key: ' ', code: 'Space', keyCode: 32 });
  assert.deepEqual(getKeyDescriptor('ArrowLeft'), { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 });
});

test('resolveBrowserShortcut maps browser shortcuts on both Mac and Windows', () => {
  assert.deepEqual(resolveBrowserShortcut('r', ['ctrl'], 'mac')?.type, 'reload');
  assert.deepEqual(resolveBrowserShortcut('r', ['meta'], 'win')?.type, 'reload');
  assert.deepEqual(resolveBrowserShortcut('F5', [], 'win')?.type, 'reload');
  assert.deepEqual(resolveBrowserShortcut('t', ['ctrl'], 'mac')?.type, 'new_tab');
  assert.deepEqual(resolveBrowserShortcut('w', ['meta'], 'win')?.type, 'close_tab');
  assert.deepEqual(resolveBrowserShortcut('+', ['ctrl'], 'mac'), { type: 'zoom', direction: 'in', reason: 'Zoom in shortcut' });
  assert.deepEqual(resolveBrowserShortcut('-', ['meta'], 'win'), { type: 'zoom', direction: 'out', reason: 'Zoom out shortcut' });
  assert.deepEqual(resolveBrowserShortcut('0', ['ctrl'], 'mac'), { type: 'zoom', direction: 'reset', reason: 'Reset zoom shortcut' });
  assert.deepEqual(resolveBrowserShortcut('ArrowLeft', ['alt'], 'win')?.type, 'go_back');
  assert.deepEqual(resolveBrowserShortcut('[', ['meta'], 'mac')?.type, 'go_back');
  // Editing shortcuts stay in content script
  assert.equal(resolveBrowserShortcut('c', ['ctrl'], 'mac'), null);
  assert.equal(resolveBrowserShortcut('v', ['meta'], 'win'), null);
  assert.equal(resolveBrowserShortcut('a', ['ctrl'], 'mac'), null);
});
