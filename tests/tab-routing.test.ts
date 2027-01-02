import assert from 'node:assert/strict';
import test from 'node:test';
import { isConversationalQuery } from '../src/shared/chat-router';
import {
  formatOpenTabsContext,
  formatSnapshotForPrompt,
  isTabRelevantToGoal,
  matchOpenTab,
  resolveDirectNavigationIntent,
  resolveSplitViewIntent,
  resolveTabSwitchIntent,
  type OpenTabCandidate,
} from '../src/shared/protocol';

const OPEN_TABS: OpenTabCandidate[] = [
  { id: 10, windowId: 1, title: 'Google Docs', url: 'https://docs.google.com/document/u/0/' },
  { id: 11, windowId: 1, title: 'YouTube', url: 'https://www.youtube.com/watch?v=abc123' },
  { id: 12, windowId: 1, title: 'Amazon.in: Online Shopping India', url: 'https://www.amazon.in/' },
  { id: 13, windowId: 1, title: 'Inbox - Gmail', url: 'https://mail.google.com/mail/u/0/#inbox' },
  {
    id: 14,
    windowId: 2,
    title: 'MIT 18.03 Partial Differential Equations - Lecture 1',
    url: 'https://www.youtube.com/watch?v=pde101',
  },
];

test('resolveDirectNavigationIntent handles "open a new tab and go to Amazon" and Amazon India', () => {
  assert.deepEqual(resolveDirectNavigationIntent('Open a new tab and go to Amazon'), {
    url: 'https://www.amazon.com',
    newTab: true,
    label: 'Amazon',
  });
  assert.deepEqual(resolveDirectNavigationIntent('Open Amazon India in the next page'), {
    url: 'https://www.amazon.in',
    newTab: true,
    label: 'Amazon India',
  });
  assert.deepEqual(resolveDirectNavigationIntent('open youtube in a new tab'), {
    url: 'https://www.youtube.com',
    newTab: true,
    label: 'youtube',
  });
  // Never hijack pure tab-switch phrases as navigation
  assert.equal(resolveDirectNavigationIntent('go to the YouTube tab'), null);
});

test('resolveTabSwitchIntent and matchOpenTab pick exact open tab without disturbing others', () => {
  const yt = resolveTabSwitchIntent('Go to the YouTube tab');
  assert.ok(yt);
  assert.equal(yt.explicitTabWord, true);
  assert.equal(matchOpenTab(OPEN_TABS, yt, 1)?.id, 11);

  const gmail = resolveTabSwitchIntent('switch back to Gmail');
  assert.ok(gmail);
  assert.equal(gmail.explicitTabWord, false);
  assert.equal(matchOpenTab(OPEN_TABS, gmail, 1)?.id, 13);

  const amz = resolveTabSwitchIntent('focus the Amazon India tab');
  assert.ok(amz);
  assert.equal(matchOpenTab(OPEN_TABS, amz, 1)?.id, 12);

  const tab2 = resolveTabSwitchIntent('go to tab 2');
  assert.ok(tab2);
  assert.equal(matchOpenTab(OPEN_TABS, tab2, 1)?.id, 11);

  const last = resolveTabSwitchIntent('switch to the last tab');
  assert.ok(last);
  assert.equal(matchOpenTab(OPEN_TABS, last, 1)?.id, 13);
  assert.equal(matchOpenTab(OPEN_TABS, last)?.id, 14);

  // Never pick a random tab when requested site is not open!
  const missing = resolveTabSwitchIntent('go to the Reddit tab');
  assert.ok(missing);
  assert.equal(matchOpenTab(OPEN_TABS, missing, 1), null);

  // Rejects new-tab creation and multi-step commands
  assert.equal(resolveTabSwitchIntent('Open a new tab and go to Amazon'), null);
  assert.equal(resolveTabSwitchIntent('Go to the YouTube tab and pause the video'), null);
});

test('resolveTabSwitchIntent and matchOpenTab handle natural phrasing, stems, acronyms, and cross-window tabs', () => {
  const phrases = [
    'go to the tab of partial differential equation',
    'switch to the tab about partial differential equations',
    'find the partial differential equation tab',
    'open the PDE tab',
    'show me the tab named partial differential equation',
    'bring up the tab for partial differential equations open',
    'check the tab with PDE',
  ];
  for (const phrase of phrases) {
    const intent = resolveTabSwitchIntent(phrase);
    assert.ok(intent, `Expected intent for "${phrase}"`);
    assert.equal(intent.explicitTabWord, true, `Expected explicitTabWord for "${phrase}"`);
    assert.equal(matchOpenTab(OPEN_TABS, intent, 1)?.id, 14, `Expected PDE tab (14) for "${phrase}"`);
  }

  // Implicit (no "tab" word) still finds PDE across windows without hijacking navigation
  const implicitPde = resolveTabSwitchIntent('go back to partial differential equation');
  assert.ok(implicitPde);
  assert.equal(implicitPde.explicitTabWord, false);
  assert.equal(matchOpenTab(OPEN_TABS, implicitPde, 1)?.id, 14);

  // Partial overlap (3 of 4 meaningful tokens) works; unrelated single generic word does not
  const partial = resolveTabSwitchIntent('switch to the partial differential equation notes tab');
  assert.ok(partial);
  assert.equal(matchOpenTab(OPEN_TABS, partial, 1)?.id, 14);

  const genericNotes = resolveTabSwitchIntent('go to the notes tab');
  assert.ok(genericNotes);
  assert.equal(matchOpenTab(OPEN_TABS, genericNotes, 1), null);

  // Direct navigation never hijacks "open the tab of ..."
  assert.equal(resolveDirectNavigationIntent('open the tab of partial differential equation'), null);

  // Conversational router keeps tab-switch commands in Drive mode and Q&A questions in Q&A mode
  assert.equal(isConversationalQuery('switch to the PDE tab'), false);
  assert.equal(isConversationalQuery('switch to the PDE tab and summarize it'), false);
  assert.equal(isConversationalQuery('is there a partial differential equation tab open?'), true);
});

test('isTabRelevantToGoal unlocks legitimate topic switches without permitting unrelated tabs', () => {
  const pdeTab = {
    title: 'MIT 18.03 Partial Differential Equations - Lecture 1',
    url: 'https://www.youtube.com/watch?v=pde101',
  };
  const docsTab = { title: 'Google Docs', url: 'https://docs.google.com/document/u/0/' };
  const ytTab = { title: 'Funny Video Compilation', url: 'https://www.youtube.com/watch?v=xyz' };

  assert.equal(isTabRelevantToGoal(pdeTab, 'show me the partial differential equation'), true);
  assert.equal(isTabRelevantToGoal(pdeTab, 'summarize the PDE'), true);
  assert.equal(isTabRelevantToGoal(ytTab, 'open the first video'), false);
  assert.equal(isTabRelevantToGoal(docsTab, 'close the doc'), false);
  assert.equal(isTabRelevantToGoal(docsTab, 'search google'), false);
});

test('formatSnapshotForPrompt and formatOpenTabsContext keep full PDE titles visible and prioritize matching tabs', () => {
  const manyTabs = Array.from({ length: 28 }, (_, i) => ({
    id: 100 + i,
    title: `Background Tab ${i + 1}`,
    url: `https://example.com/${i + 1}`,
    active: i === 0,
  }));
  manyTabs.push({
    id: 999,
    title: 'MIT 18.03 Partial Differential Equations - Lecture 1',
    url: 'https://www.youtube.com/watch?v=pde101',
    active: false,
  });

  const snapText = formatSnapshotForPrompt(
    {
      url: 'https://example.com/1',
      origin: 'https://example.com',
      title: 'Background Tab 1',
      viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, scrollHeight: 720, scrollWidth: 1280 },
      maskedCount: 0,
      pageTextExcerpt: '',
      elements: [],
      timestamp: Date.now(),
    },
    manyTabs,
    120,
    false,
    'check the partial differential equation'
  );
  assert.match(snapText, /OPEN TABS \(shielded tabs hidden\):/);
  assert.match(snapText, /\[999\] "MIT 18\.03 Partial Differential Equations - Lecture 1"/);

  const qnaTabs = formatOpenTabsContext([
    { id: 10, title: 'Google Docs', url: 'https://docs.google.com/', active: true },
    {
      id: 14,
      title: 'MIT 18.03 Partial Differential Equations - Lecture 1',
      url: 'https://www.youtube.com/watch?v=pde101',
      active: false,
    },
  ]);
  assert.match(qnaTabs, /OPEN UNGUARDED TABS \(2 total; Tab Shield protected tabs are excluded\):/);
  assert.match(qnaTabs, /Google Docs \[active\]/);
  assert.match(qnaTabs, /Partial Differential Equations - Lecture 1/);
});

test('resolveSplitViewIntent handles 0, 1, and 2 site split-view commands', () => {
  assert.deepEqual(
    resolveSplitViewIntent('Open up split screen and search YouTube in one and Amazon in the other one')?.urls.map(
      (u) => u.url
    ),
    ['https://www.youtube.com', 'https://www.amazon.com']
  );
  assert.deepEqual(
    resolveSplitViewIntent('Open Amazon India and YouTube in separate views')?.urls.map((u) => u.url),
    ['https://www.amazon.in', 'https://www.youtube.com']
  );
  assert.deepEqual(
    resolveSplitViewIntent('Open Amazon in split view')?.urls.map((u) => u.url),
    ['https://www.amazon.com']
  );
  assert.deepEqual(resolveSplitViewIntent('split screen')?.urls, []);
  assert.equal(resolveSplitViewIntent('Take notes, split screen, and write them in Google Docs'), null);
});
