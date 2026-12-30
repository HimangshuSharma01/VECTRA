import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveLiveToolRoute } from '../src/shared/live-router';

test('resolveLiveToolRoute keeps easy, unambiguous tools directly on Gemini Live 1', () => {
  assert.deepEqual(resolveLiveToolRoute('navigate_url', { url: 'https://youtube.com' }), {
    kind: 'direct',
    name: 'navigate_url',
  });
  assert.deepEqual(resolveLiveToolRoute('scroll_page', { direction: 'down' }), {
    kind: 'direct',
    name: 'scroll_page',
  });
  assert.deepEqual(resolveLiveToolRoute('zoom_page', { direction: 'in' }), {
    kind: 'direct',
    name: 'zoom_page',
  });
  assert.deepEqual(resolveLiveToolRoute('press_key', { key: 'Escape' }), {
    kind: 'direct',
    name: 'press_key',
  });
  assert.deepEqual(resolveLiveToolRoute('split_screen', {}), {
    kind: 'direct',
    name: 'split_screen',
  });
  assert.deepEqual(resolveLiveToolRoute('clear_annotations', {}), {
    kind: 'direct',
    name: 'clear_annotations',
  });
  assert.deepEqual(resolveLiveToolRoute('clear_canvas', {}), {
    kind: 'direct',
    name: 'clear_canvas',
  });
});

test('resolveLiveToolRoute routes inspect_page to read-only inspection', () => {
  assert.deepEqual(resolveLiveToolRoute('inspect_page', { query: 'chat' }), {
    kind: 'inspect',
    query: 'chat',
  });
});

test('resolveLiveToolRoute delegates complex tasks and redirects blind click/type/write tools', () => {
  assert.deepEqual(
    resolveLiveToolRoute('delegate_task', { task: 'Type hello into Gemini chat box' }),
    { kind: 'delegate', task: 'Type hello into Gemini chat box' }
  );
  assert.deepEqual(resolveLiveToolRoute('click_at', { label: 'Send', x: 500, y: 800 }), {
    kind: 'delegate',
    task: 'Click Send',
    redirectedFrom: 'click_at',
  });
  assert.deepEqual(
    resolveLiveToolRoute('type_text', { text: 'explain recursion', reason: 'Gemini prompt box', pressEnter: true }),
    {
      kind: 'delegate',
      task: 'Type "explain recursion" into Gemini prompt box and press Enter',
      redirectedFrom: 'type_text',
    }
  );
  assert.deepEqual(resolveLiveToolRoute('write_notes', { text: 'Bullet 1' }), {
    kind: 'delegate',
    task: 'Write these notes into the document:\nBullet 1',
    redirectedFrom: 'write_notes',
  });
});
