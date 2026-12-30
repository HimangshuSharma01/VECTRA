import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSystemPrompt,
  extractActionsFromText,
  formatSnapshotForPrompt,
  isGuideModeAllowed,
  resolveDirectNavigationIntent,
  StreamingActionParser,
  validateAction,
} from '../src/shared/protocol';

test('StreamingActionParser emits NDJSON actions incrementally across chunk boundaries', () => {
  const parser = new StreamingActionParser();
  const a1 = parser.push('{"type":"say","text":"Clicking ');
  assert.equal(a1.length, 0);

  const a2 = parser.push('search."}\n{"type":"click","id":4');
  assert.equal(a2.length, 1);
  assert.deepEqual(a2[0], { type: 'say', text: 'Clicking search.' });

  const a3 = parser.push(',"reason":"focus search"}\n');
  assert.equal(a3.length, 1);
  assert.equal(a3[0]?.type, 'click');
  assert.equal(a3[0]?.type === 'click' ? a3[0].id : -1, 4);

  assert.equal(parser.flush().length, 0);
});

test('StreamingActionParser falls back to fenced JSON array on flush', () => {
  const raw = '```json\n[{"type":"say","text":"Hi"},{"type":"done","summary":"All set"}]\n```';
  const parser = new StreamingActionParser();
  parser.push(raw);
  const flushed = parser.flush(raw);
  assert.equal(flushed.length, 2);
  assert.equal(flushed[0]?.type, 'say');
  assert.equal(flushed[1]?.type, 'done');
});

test('extractActionsFromText scans balanced objects embedded in prose', () => {
  const text = 'Sure! {"type":"highlight","id":7,"label":"Settings","step":1} and then {"type":"done","summary":"Guided"}';
  const actions = extractActionsFromText(text);
  assert.equal(actions.length, 2);
  assert.equal(actions[0]?.type, 'highlight');
  assert.equal(actions[1]?.type, 'done');
});

test('validateAction normalizes navigate URLs and rejects invalid payloads', () => {
  assert.equal(validateAction({ type: 'click' }), null);
  assert.equal(validateAction({ type: 'bogus' }), null);
  const nav = validateAction({ type: 'navigate', url: 'example.com/docs' });
  assert.deepEqual(nav, { type: 'navigate', url: 'https://example.com/docs', reason: undefined });
});

test('Guide mode only allows non-mutating visual actions', () => {
  assert.equal(isGuideModeAllowed({ type: 'highlight', id: 1 }), true);
  assert.equal(isGuideModeAllowed({ type: 'arrow', id: 2 }), true);
  assert.equal(isGuideModeAllowed({ type: 'annotate', text: 'Here' }), true);
  assert.equal(isGuideModeAllowed({ type: 'scroll', direction: 'down' }), true);
  assert.equal(isGuideModeAllowed({ type: 'click', id: 1 }), false);
  assert.equal(isGuideModeAllowed({ type: 'type', id: 1, text: 'hi' }), false);
  assert.equal(isGuideModeAllowed({ type: 'navigate', url: 'https://a.com' }), false);
});

test('formatSnapshotForPrompt redacts sensitive values and includes normalized coords', () => {
  const text = formatSnapshotForPrompt(
    {
      url: 'https://example.com/login',
      title: 'Login',
      origin: 'https://example.com',
      viewport: { width: 1000, height: 800, scrollX: 0, scrollY: 0, scrollHeight: 800, scrollWidth: 1000 },
      maskedCount: 1,
      timestamp: 0,
      pageTextExcerpt: 'Sign in below',
      elements: [
        {
          id: 1,
          tag: 'input',
          type: 'password',
          text: '',
          placeholder: 'Password',
          sensitive: true,
          value: '[REDACTED]',
          rect: { x: 400, y: 360, w: 200, h: 40 },
        },
      ],
    },
    []
  );
  assert.ok(text.includes('[REDACTED]'));
  assert.ok(text.includes('@500,475'));
  assert.ok(text.includes('1 sensitive field(s) masked'));
  assert.ok(buildSystemPrompt('guide').includes('CURRENT MODE: GUIDE'));
  assert.ok(buildSystemPrompt('drive', undefined, true).includes('MODE=DRIVE'));
});

test('extractActionsFromText returns a single say action for plain prose fallback', () => {
  const actions = extractActionsFromText('I could not find that button.');
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0], { type: 'say', text: 'I could not find that button.' });
  // Truncated JSON fragments must never leak into chat bubbles
  assert.deepEqual(extractActionsFromText('{"type":"say'), []);
});

test('validateAction accepts common navigate aliases', () => {
  assert.deepEqual(validateAction({ type: 'open_url', url: 'docs.google.com' }), {
    type: 'navigate',
    url: 'https://docs.google.com',
    reason: undefined,
  });
  assert.deepEqual(validateAction({ type: 'goto', url: 'https://github.com' }), {
    type: 'navigate',
    url: 'https://github.com',
    reason: undefined,
  });
});

test('validateAction accepts split_screen, save_notes, and write_notes', () => {
  assert.deepEqual(validateAction({ type: 'split_screen', tabId: 42 }), {
    type: 'split_screen',
    tabId: 42,
    reason: undefined,
  });
  assert.deepEqual(validateAction({ type: 'save_notes', title: 'Cloud', content: '- IaaS\n- PaaS' }), {
    type: 'save_notes',
    title: 'Cloud',
    content: '- IaaS\n- PaaS',
  });
  assert.deepEqual(validateAction({ type: 'write_notes' }), {
    type: 'write_notes',
    text: undefined,
    reason: undefined,
  });
});

test('resolveDirectNavigationIntent handles known sites and domains while skipping in-site searches', () => {
  assert.deepEqual(resolveDirectNavigationIntent('open google docs'), {
    url: 'https://docs.google.com',
    newTab: false,
    label: 'google docs',
  });
  assert.deepEqual(resolveDirectNavigationIntent('head to github.com in a new tab'), {
    url: 'https://github.com',
    newTab: true,
    label: 'github.com',
  });
  assert.equal(resolveDirectNavigationIntent('open a video of code with harry'), null);
  assert.equal(resolveDirectNavigationIntent('open code with harry java playlist'), null);
  assert.deepEqual(resolveDirectNavigationIntent('Open Claude Code'), {
    url: 'https://docs.anthropic.com/en/docs/claude-code/overview',
    newTab: false,
    label: 'Claude Code',
  });
  assert.deepEqual(resolveDirectNavigationIntent("I don't want to open a video just open a website named clot code"), {
    url: 'https://www.google.com/search?q=clot%20code',
    newTab: false,
    label: 'clot code (Google Search)',
    isSearchFallback: true,
  });
  assert.deepEqual(resolveDirectNavigationIntent('I did not say to open it in YouTube just open the clot code website'), {
    url: 'https://www.google.com/search?q=clot%20code',
    newTab: false,
    label: 'clot code (Google Search)',
    isSearchFallback: true,
  });
  assert.deepEqual(resolveDirectNavigationIntent('open excalidraw'), {
    url: 'https://excalidraw.com',
    newTab: false,
    label: 'excalidraw',
  });
  assert.deepEqual(resolveDirectNavigationIntent('launch excali draw'), {
    url: 'https://excalidraw.com',
    newTab: false,
    label: 'excali draw',
  });
  assert.deepEqual(resolveDirectNavigationIntent('open up excalidraw in a new tab'), {
    url: 'https://excalidraw.com',
    newTab: true,
    label: 'excalidraw',
  });
});

test('formatSnapshotForPrompt ranks goal-matching video links above sidebar noise while preserving IDs', () => {
  const out = formatSnapshotForPrompt(
    {
      url: 'https://www.youtube.com/results?search_query=java+oneshot+apna+college',
      title: 'YouTube',
      origin: 'https://www.youtube.com',
      viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0, scrollHeight: 2000, scrollWidth: 1280 },
      maskedCount: 0,
      timestamp: 0,
      pageTextExcerpt: '',
      elements: [
        {
          id: 2,
          tag: 'a',
          text: 'Sourav Joshi Vlogs. New content available.',
          href: 'https://www.youtube.com/@souravjoshivlogs',
          inNav: true,
          rect: { x: 10, y: 200, w: 180, h: 30 },
        },
        {
          id: 19,
          tag: 'a',
          text: 'Java One Shot Tutorial | Apna College',
          href: 'https://www.youtube.com/watch?v=abc123',
          rect: { x: 300, y: 180, w: 400, h: 40 },
        },
      ],
    },
    [],
    42,
    true,
    'open youtube and play a java oneshot video of apna college'
  );
  const idxVideo = out.indexOf('[19] a VIDEO');
  const idxSidebar = out.indexOf('Sourav Joshi Vlogs');
  assert.ok(idxVideo !== -1, 'expected video link labeled VIDEO with original id [19]');
  assert.ok(idxSidebar === -1 || idxVideo < idxSidebar, 'video link must rank before sidebar noise');
});

test('formatSnapshotForPrompt distinguishes MESSAGE_BOX from SEARCH_BOX in compact mode', () => {
  const out = formatSnapshotForPrompt(
    {
      url: 'https://web.whatsapp.com/',
      title: 'WhatsApp',
      origin: 'https://web.whatsapp.com',
      viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0, scrollHeight: 800, scrollWidth: 1280 },
      maskedCount: 0,
      timestamp: 0,
      pageTextExcerpt: '',
      elements: [
        { id: 1, tag: 'input', type: 'text', text: '', ariaLabel: 'Search or start a new chat', rect: { x: 40, y: 80, w: 260, h: 36 } },
        { id: 7, tag: 'div', role: 'textbox', editable: true, text: '', placeholder: 'Type a message', rect: { x: 420, y: 740, w: 600, h: 42 } },
      ],
    },
    [],
    42,
    true,
    'text When will you be at home?'
  );
  assert.ok(out.includes('[1] input SEARCH_BOX'));
  assert.ok(out.includes('[7] div MESSAGE_BOX'));
});
