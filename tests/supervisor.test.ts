import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLlmRequest } from '../src/shared/llm';
import { isPureMultiTabOpenGoal, resolveMultiTabIntent } from '../src/shared/protocol';
import { ModelCooldownTracker } from '../src/shared/cooldown';
import {
  BG_AUDIT_TIMEOUT_MS,
  CODING_FIRST_TRY_TIMEOUT_MS,
  FALLBACK_CODING_TIMEOUT_MS,
  HEAVY_EDIT_TIMEOUT_MS,
  HYDROGEN_WORKER_TIMEOUT_MS,
  MAX_SUPERVISOR_CALLS_PER_TASK,
  SUPERVISOR_FALLBACK_MODEL,
  SUPERVISOR_MODEL,
  SUPERVISOR_TIMEOUT_MS,
  WORKER_TURN_TIMEOUT_MS,
  buildSupervisorAuditMessages,
  buildSupervisorCorrectionMessages,
  buildSupervisorPlanMessages,
  isHeavyDiagramOrCodeEdit,
  isHydrogenWorkerAllowed,
  isVeryDifficultTask,
  parseSupervisorAudit,
  parseSupervisorReply,
  shouldAuditWithHydrogen,
  shouldCallSupervisor,
} from '../src/shared/supervisor';

const BASE_OPTS = {
  enabled: true,
  isGeminiActive: true,
  step: 1,
  callsUsed: 0,
  userGoal: 'Pause the video',
  planStepCount: 1,
  lastTurnFailed: false,
  noActionStreak: 0,
  doneRejectCount: 0,
  repeatSkipStreak: 0,
};

test('resolveMultiTabIntent parses simultaneous tab commands and rejects mixed tasks', () => {
  const three = resolveMultiTabIntent('Open YouTube, Gmail, and GitHub');
  assert.deepEqual(
    three?.map((t) => t.url),
    ['https://www.youtube.com', 'https://mail.google.com', 'https://github.com']
  );

  const counted = resolveMultiTabIntent('open 3 tabs: YouTube, Reddit, and Google Docs');
  assert.deepEqual(
    counted?.map((t) => t.url),
    ['https://www.youtube.com', 'https://www.reddit.com', 'https://docs.google.com']
  );

  const domains = resolveMultiTabIntent('open github.com and notion.so simultaneously');
  assert.deepEqual(
    domains?.map((t) => t.url),
    ['https://github.com', 'https://notion.so']
  );

  // Deduplicates repeated site down to 1 -> handled by single-tab fast path
  assert.equal(resolveMultiTabIntent('open youtube and youtube'), null);

  // Rejects tasks that require reasoning beyond opening tabs
  assert.equal(resolveMultiTabIntent('open YouTube and search for music'), null);
  assert.equal(resolveMultiTabIntent('open Gmail and write an email'), null);
  assert.equal(isPureMultiTabOpenGoal('open YouTube, Gmail, and GitHub'), true);
});

test('shouldCallSupervisor skips simple and multi-tab Turn 1, plans only very difficult tasks', () => {
  assert.equal(shouldCallSupervisor(BASE_OPTS), null);
  assert.equal(
    shouldCallSupervisor({
      ...BASE_OPTS,
      userGoal: 'Open YouTube, Gmail, and GitHub',
      planStepCount: 3,
    }),
    null
  );
  assert.equal(
    shouldCallSupervisor({
      ...BASE_OPTS,
      userGoal: 'Click compose',
      planStepCount: 3,
    }),
    null
  );
  assert.equal(
    shouldCallSupervisor({
      ...BASE_OPTS,
      userGoal: 'Write a complete Python algorithm in the IDE and debug it',
    }),
    null
  );
  assert.equal(
    shouldCallSupervisor({
      ...BASE_OPTS,
      userGoal: 'Write a complete Python algorithm in the IDE and debug it',
      allowUpfrontPlan: true,
    }),
    'plan'
  );
  assert.equal(
    shouldCallSupervisor({
      ...BASE_OPTS,
      userGoal: 'Navigate across apps and save notes',
      planStepCount: 4,
      allowUpfrontPlan: true,
    }),
    'plan'
  );
  assert.equal(isHydrogenWorkerAllowed({ onProblemEditor: false, isHeavyEdit: false, flashFailed: true }), false);
  assert.equal(isHydrogenWorkerAllowed({ onProblemEditor: false, isHeavyEdit: true, flashFailed: false }), false);
  assert.equal(isHydrogenWorkerAllowed({ onProblemEditor: false, isHeavyEdit: true, flashFailed: true }), true);
  assert.equal(isHydrogenWorkerAllowed({ onProblemEditor: true, isHeavyEdit: false, flashFailed: false }), true);
  assert.ok(BG_AUDIT_TIMEOUT_MS >= 15_000);
  assert.equal(isVeryDifficultTask('Open YouTube, Gmail, and GitHub', 4), false);
});

test('shouldCallSupervisor triggers correction when flash-lite fails or gets stuck', () => {
  assert.equal(
    shouldCallSupervisor({ ...BASE_OPTS, step: 2, lastTurnFailed: true }),
    'correct'
  );
  assert.equal(
    shouldCallSupervisor({ ...BASE_OPTS, step: 3, noActionStreak: 1 }),
    null
  );
  assert.equal(
    shouldCallSupervisor({ ...BASE_OPTS, step: 3, noActionStreak: 2 }),
    'correct'
  );
  assert.equal(
    shouldCallSupervisor({ ...BASE_OPTS, step: 4, doneRejectCount: 2 }),
    'correct'
  );
  assert.equal(
    shouldCallSupervisor({ ...BASE_OPTS, step: 5, repeatSkipStreak: 2 }),
    'correct'
  );
});

test('shouldCallSupervisor enforces call cap, enabled flag, and Gemini guard', () => {
  assert.equal(
    shouldCallSupervisor({
      ...BASE_OPTS,
      lastTurnFailed: true,
      callsUsed: MAX_SUPERVISOR_CALLS_PER_TASK,
    }),
    null
  );
  assert.equal(
    shouldCallSupervisor({ ...BASE_OPTS, lastTurnFailed: true, enabled: false }),
    null
  );
  assert.equal(
    shouldCallSupervisor({ ...BASE_OPTS, lastTurnFailed: true, isGeminiActive: false }),
    null
  );
});

test('shouldAuditWithHydrogen verifies multi-tab and very difficult runs, skips trivial ones', () => {
  const baseAudit = {
    enabled: true,
    isGeminiActive: true,
    callsUsed: 0,
    alreadyAudited: false,
    userGoal: 'Pause the video',
    planStepCount: 1,
    tabsOpenedCount: 0,
    mutatedAny: true,
  };
  assert.equal(shouldAuditWithHydrogen(baseAudit), false);
  assert.equal(
    shouldAuditWithHydrogen({
      ...baseAudit,
      userGoal: 'Open YouTube, Gmail, and GitHub',
      tabsOpenedCount: 3,
    }),
    true
  );
  assert.equal(
    shouldAuditWithHydrogen({
      ...baseAudit,
      userGoal: 'Build a flowchart diagram and export it',
    }),
    true
  );
  assert.equal(
    shouldAuditWithHydrogen({ ...baseAudit, planStepCount: 3, mutatedAny: true }),
    true
  );
  assert.equal(
    shouldAuditWithHydrogen({
      ...baseAudit,
      tabsOpenedCount: 3,
      alreadyAudited: true,
    }),
    false
  );
  assert.equal(
    shouldAuditWithHydrogen({
      ...baseAudit,
      tabsOpenedCount: 3,
      callsUsed: MAX_SUPERVISOR_CALLS_PER_TASK,
    }),
    false
  );
});

test('parseSupervisorReply and parseSupervisorAudit parse plain and fenced JSON cleanly', () => {
  const plain = parseSupervisorReply(
    '{"steps":["1","2","3","4","5","6","7"],"hint":"Click id=12 directly"}'
  );
  assert.ok(plain);
  assert.equal(plain.steps?.length, 6);
  assert.equal(plain.hint, 'Click id=12 directly');

  const fenced = parseSupervisorReply(
    '```json\n{"hint":"Type into code_editor id=9, not Search"}\n```'
  );
  assert.deepEqual(fenced, {
    steps: undefined,
    hint: 'Type into code_editor id=9, not Search',
  });
  assert.equal(parseSupervisorReply('not json at all'), null);
  assert.equal(parseSupervisorReply('{"steps":[],"hint":"   "}'), null);

  assert.deepEqual(
    parseSupervisorAudit('{"verified":true,"note":"All 3 tabs loaded."}'),
    { verified: true, note: 'All 3 tabs loaded.', hint: undefined }
  );
  assert.deepEqual(
    parseSupervisorAudit(
      '```json\n{"verified":false,"note":"Missing GitHub tab","hint":"Open https://github.com"}\n```'
    ),
    { verified: false, note: 'Missing GitHub tab', hint: 'Open https://github.com' }
  );
  assert.equal(parseSupervisorAudit('{"note":"missing boolean"}'), null);
});

test('supervisor prompts are strictly text-only (no screenshot payload)', () => {
  const planMsgs = buildSupervisorPlanMessages({
    userGoal: 'Create a flowchart diagram',
    url: 'https://excalidraw.com',
    title: 'Excalidraw',
    compactElements: '[1] button "Rectangle"',
  });
  assert.ok(planMsgs.every((m) => !m.imageDataUrl));
  assert.match(planMsgs[1]!.text, /GOAL: Create a flowchart diagram/);

  const corrMsgs = buildSupervisorCorrectionMessages({
    userGoal: 'Remove recipient chip',
    url: 'https://mail.google.com',
    recentLog: ['Turn 1: click FAIL'],
    compactElements: '[4] button "Remove"',
  });
  assert.ok(corrMsgs.every((m) => !m.imageDataUrl));
  assert.match(corrMsgs[1]!.text, /Turn 1: click FAIL/);

  const auditMsgs = buildSupervisorAuditMessages({
    userGoal: 'Open YouTube, Gmail, and GitHub',
    summary: 'Opened 3 tabs simultaneously.',
    openTabs: [
      { title: 'YouTube', url: 'https://www.youtube.com', status: 'complete' },
      { title: 'Gmail', url: 'https://mail.google.com', status: 'complete' },
      { title: 'GitHub', url: 'https://github.com', status: 'complete' },
    ],
    recentLog: ['Requested 3 tabs in parallel'],
  });
  assert.ok(auditMsgs.every((m) => !m.imageDataUrl));
  assert.match(auditMsgs[1]!.text, /https:\/\/github\.com/);
});

test('buildLlmRequest honors thinkingLevelOverride and explicit maxTokens for Hydrogen supervisor', () => {
  const req = buildLlmRequest({
    provider: 'gemini',
    config: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'test-key',
      model: SUPERVISOR_MODEL,
      supportsVision: false,
    },
    messages: buildSupervisorCorrectionMessages({
      userGoal: 'Debug the Python code in the IDE',
      url: 'https://example.com',
      recentLog: ['Turn 1: wrong element'],
      compactElements: '[9] code_editor',
    }),
    stream: false,
    temperature: 0.1,
    maxTokens: 320,
    thinkingLevelOverride: 'low',
  });
  const gen = req.body.generationConfig as {
    maxOutputTokens?: number;
    thinkingConfig?: { thinkingLevel?: string };
  };
  assert.equal(gen.maxOutputTokens, 320);
  assert.equal(gen.thinkingConfig?.thinkingLevel, 'low');
  assert.ok(SUPERVISOR_TIMEOUT_MS <= 5_000);
  assert.ok(HYDROGEN_WORKER_TIMEOUT_MS >= 20_000);
  assert.ok(CODING_FIRST_TRY_TIMEOUT_MS >= 25_000);
  assert.ok(FALLBACK_CODING_TIMEOUT_MS >= 25_000);
  assert.ok(WORKER_TURN_TIMEOUT_MS >= 20_000);
  assert.ok(HEAVY_EDIT_TIMEOUT_MS >= 30_000);
  assert.equal(isHeavyDiagramOrCodeEdit('https://mermaid.live/edit', 'update diagram'), true);
  assert.equal(isHeavyDiagramOrCodeEdit('https://app.diagrams.net/', 'draw AND gate'), true);
  assert.equal(isHeavyDiagramOrCodeEdit('https://example.com', 'Pause the video'), false);
  assert.equal(SUPERVISOR_FALLBACK_MODEL, 'gemini-3.5-flash');
  assert.equal(isVeryDifficultTask('open the maze diagram', 1), false);
  assert.equal(isVeryDifficultTask('open Google Docs and open the maze thumbnail document', 2), false);

  const cooldown = new ModelCooldownTracker();
  cooldown.markTimedOut('gemini:gemini-4-hydrogen', 45_000, 1_000);
  assert.equal(cooldown.isCoolingDown('gemini:gemini-4-hydrogen', 30_000), true);
  assert.equal(cooldown.isCoolingDown('gemini:gemini-4-hydrogen', 50_000), false);
});
