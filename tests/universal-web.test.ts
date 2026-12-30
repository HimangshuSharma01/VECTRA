import assert from 'node:assert/strict';
import test from 'node:test';
import { isConversationalQuery } from '../src/shared/chat-router';
import { inferAgentModeFromPrompt } from '../src/shared/mode-router';
import { resolveDirectNavigationIntent } from '../src/shared/protocol';
import {
  buildUniversalEditingPlaybook,
  classifyWebArchetype,
  estimateTaskEta,
  formatEta,
  WEB_NICHES,
} from '../src/shared/universal-web';

test('WEB_NICHES covers 100+ unique real public websites and niches with editing tasks', () => {
  assert.ok(WEB_NICHES.length >= 100, `Expected >=100 niches, got ${WEB_NICHES.length}`);
  const ids = new Set(WEB_NICHES.map((n) => n.id));
  const urls = new Set(WEB_NICHES.map((n) => n.url));
  const niches = new Set(WEB_NICHES.map((n) => n.niche.toLowerCase()));
  assert.equal(ids.size, WEB_NICHES.length, 'Duplicate niche IDs');
  assert.equal(urls.size, WEB_NICHES.length, 'Duplicate niche URLs');
  assert.equal(niches.size, WEB_NICHES.length, 'Duplicate niche labels');

  for (const entry of WEB_NICHES) {
    assert.match(entry.url, /^https:\/\//, `Expected HTTPS URL for ${entry.name}`);
    assert.ok(entry.sampleEditTask.trim().length >= 8, `Missing sample task for ${entry.name}`);
    const detected = classifyWebArchetype(entry.url);
    assert.ok(detected, `Failed archetype classification for ${entry.url}`);
    const playbook = buildUniversalEditingPlaybook(detected, 'mac');
    assert.match(playbook, /UNIVERSAL EDITING/, `Missing editing playbook for ${entry.name}`);
    if (!/^(?:compare|read|inspect|browse|explore|check|look up)\b/i.test(entry.sampleEditTask)) {
      assert.equal(
        isConversationalQuery(entry.sampleEditTask),
        false,
        `Editing/action task misrouted to chat on ${entry.name}: "${entry.sampleEditTask}"`
      );
    }
  }
});

test('classifyWebArchetype detects brand-new unknown websites via live DOM signals', () => {
  assert.equal(classifyWebArchetype('https://unknown-ide-2099.io/app', { hasCodeEditor: true }), 'code-ide');
  assert.equal(classifyWebArchetype('https://random-3d-app.dev/', { hasWebGL: true }), '3d-webgl');
  assert.equal(classifyWebArchetype('https://new-sheet.org/book', { hasGrid: true }), 'spreadsheet-grid');
  assert.equal(classifyWebArchetype('https://fresh-editor.co/', { hasRichText: true }), 'rich-editor');
  assert.equal(classifyWebArchetype('https://random-board.app/', { hasDraggable: true }), 'kanban-board');
  assert.equal(classifyWebArchetype('https://mystery-paint.io/', { hasCanvas: true }), 'photo-canvas');
  assert.equal(classifyWebArchetype('https://totally-new-site.example/'), 'general-web');
});

test('resolveDirectNavigationIntent opens editing, 3D, and dev websites cleanly', () => {
  assert.deepEqual(resolveDirectNavigationIntent('open photopea'), {
    url: 'https://www.photopea.com',
    newTab: false,
    label: 'photopea',
  });
  assert.deepEqual(resolveDirectNavigationIntent('launch threejs editor in a new tab'), {
    url: 'https://threejs.org/editor/',
    newTab: true,
    label: 'threejs editor',
  });
  assert.deepEqual(resolveDirectNavigationIntent('open dillinger'), {
    url: 'https://dillinger.io',
    newTab: false,
    label: 'dillinger',
  });
});

test('universal editing commands always route to Drive mode', () => {
  for (const cmd of [
    'trim the video clip at 12 seconds',
    'crop the image and rename layer 1',
    'rotate the cube mesh 45 degrees',
    'format cell B2 bold and sort column C',
    'fix the typo in paragraph 3 and save',
    'refactor the function and run tests',
  ]) {
    assert.equal(inferAgentModeFromPrompt(cmd, 'drive'), 'drive', `Expected Drive mode for: ${cmd}`);
  }
});

test('estimateTaskEta and formatEta produce clear download-style ETAs across fast & marathon tasks', () => {
  assert.equal(formatEta(2_500), '~3s');
  assert.equal(formatEta(18_000), '~18s');
  assert.equal(formatEta(7 * 60_000), '~7 min');
  assert.equal(formatEta(90 * 60_000), '~1 hr 30 min');
  assert.equal(formatEta(15 * 3_600_000), '~15 hr');

  const fast = estimateTaskEta({ goal: 'draw P vs NP', archetype: 'diagram-whiteboard', isFastLocal: true });
  assert.equal(fast.label, '~2s');
  assert.equal(fast.tier, 'instant');

  const bigEdit = estimateTaskEta({ goal: 'edit the video footage and export', archetype: 'video-timeline' });
  assert.equal(bigEdit.tier, 'long');
  assert.equal(bigEdit.label, '~12 min');

  const marathon = estimateTaskEta({ goal: 'audit all 100 websites overnight while I sleep' });
  assert.equal(marathon.tier, 'marathon');
  assert.match(marathon.label, /hr/);

  const dynamic = estimateTaskEta({
    goal: 'edit document',
    stepCount: 10,
    stepsDone: 4,
    avgStepMs: 10_000,
  });
  assert.equal(dynamic.label, '~1 min');
});
