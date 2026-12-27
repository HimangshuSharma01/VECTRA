import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

  // Never pick a random tab when requested site is not open!
  const missing = resolveTabSwitchIntent('go to the Reddit tab');
  assert.ok(missing);
  assert.equal(matchOpenTab(OPEN_TABS, missing, 1), null);

  // Rejects new-tab creation and multi-step commands
  assert.equal(resolveTabSwitchIntent('Open a new tab and go to Amazon'), null);
  assert.equal(resolveTabSwitchIntent('Go to the YouTube tab and pause the video'), null);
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
