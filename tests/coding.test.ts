import assert from 'node:assert/strict';
import test from 'node:test';
import {
  firstMeaningfulCodeSnippet,
  formatCodingProblemContext,
  isCodeSnippetOrIntent,
  isCodingProblemTask,
  isCodingProblemUrl,
  normalizeCodeForVerify,
} from '../src/shared/coding';
import { buildLlmRequest, pickGemini4ThinkingLevel } from '../src/shared/llm';
import { resolveLiveToolRoute } from '../src/shared/live-router';
import { inferAgentModeFromPrompt } from '../src/shared/mode-router';
import { formatSnapshotForPrompt } from '../src/shared/protocol';
import { CODING_WORKER_TIMEOUT_MS, isVeryDifficultTask } from '../src/shared/supervisor';
import type { DomSnapshot } from '../src/shared/types';

test('isCodingProblemUrl and isCodingProblemTask detect LeetCode and sibling platforms', () => {
  assert.equal(isCodingProblemUrl('https://leetcode.com/problems/trapping-rain-water/description/'), true);
  assert.equal(isCodingProblemUrl('https://leetcode.cn/problems/two-sum/'), true);
  assert.equal(isCodingProblemUrl('https://neetcode.io/problems/binary-tree-maximum-path-sum'), true);
  assert.equal(isCodingProblemUrl('https://www.geeksforgeeks.org/problems/kadanes-algorithm/1'), true);
  assert.equal(isCodingProblemUrl('https://www.youtube.com/watch?v=abc'), false);

  assert.equal(isCodingProblemTask('solve this', 'https://leetcode.com/problems/lru-cache/'), true);
  assert.equal(isCodingProblemTask('solve this LeetCode hard problem'), true);
  assert.equal(isCodingProblemTask('solve this maze', 'https://leetcode.com/problems/lru-cache/'), false);
  assert.equal(isCodingProblemTask('open youtube', 'https://leetcode.com/problems/lru-cache/'), false);
  assert.equal(isCodingProblemTask('click compose', 'https://mail.google.com'), false);
});

test('inferAgentModeFromPrompt routes LeetCode solve commands to Drive instead of Guide', () => {
  assert.equal(
    inferAgentModeFromPrompt('solve this', 'https://leetcode.com/problems/trapping-rain-water/'),
    'drive'
  );
  assert.equal(
    inferAgentModeFromPrompt('solve this problem', 'https://leetcode.com/problems/median-of-two-sorted-arrays/'),
    'drive'
  );
  assert.equal(inferAgentModeFromPrompt('solve this LeetCode medium problem'), 'drive');
  assert.equal(inferAgentModeFromPrompt('solve this hard problem in Python'), 'drive');
  // Maze / explain behavior remains Guide mode
  assert.equal(inferAgentModeFromPrompt('solve this maze'), 'guide');
  assert.equal(
    inferAgentModeFromPrompt('walk me through this problem', 'https://leetcode.com/problems/two-sum/'),
    'guide'
  );
});

test('isCodeSnippetOrIntent recognizes Python, C++, Java, Go, Rust, and JS solutions', () => {
  assert.equal(isCodeSnippetOrIntent('class Solution {\npublic:\n  int trap(vector<int>& h) {}\n};'), true);
  assert.equal(isCodeSnippetOrIntent('class Solution:\n    def solve(self, nums):\n        return 0'), true);
  assert.equal(isCodeSnippetOrIntent('func trap(height []int) int {\n    return 0\n}'), true);
  assert.equal(isCodeSnippetOrIntent('impl Solution {\n    pub fn trap(h: Vec<i32>) -> i32 { 0 }\n}'), true);
  assert.equal(isCodeSnippetOrIntent('fn trap(h: Vec<i32>) -> i32 {\n    0\n}'), true);
  assert.equal(isCodeSnippetOrIntent('hello world', undefined, 'https://www.google.com'), false);
  assert.equal(isCodeSnippetOrIntent('import java.util.*;'), true);
  assert.equal(isCodeSnippetOrIntent('', 'paste solution into code editor', 'https://leetcode.com/problems/two-sum/'), true);
  assert.equal(normalizeCodeForVerify('def\u00a0twoSum(a,\u00a0b):\r\n    return 0'), 'def twoSum(a, b):\n    return 0');
  assert.equal(firstMeaningfulCodeSnippet('// comment\nclass Solution {\n}', 20), 'class Solution {');
});

test('isCodeSnippetOrIntent never flags ordinary YouTube/Google searches mentioning languages as code', () => {
  assert.equal(
    isCodeSnippetOrIntent(
      'Apna College Java tutorial',
      "I'm searching for Apna College Java tutorial on YouTube.",
      'https://www.youtube.com/'
    ),
    false
  );
  assert.equal(
    isCodeSnippetOrIntent(
      'Python full course for beginners',
      'Search YouTube for Python full course',
      'https://www.youtube.com/'
    ),
    false
  );
  assert.equal(
    isCodeSnippetOrIntent(
      'C++ DSA playlist',
      'Type C++ tutorial query into search bar',
      'https://www.youtube.com/'
    ),
    false
  );
  assert.equal(
    isCodeSnippetOrIntent(
      'JavaScript interview questions',
      'Searching Google for JavaScript interview solutions',
      'https://www.google.com/'
    ),
    false
  );
  assert.equal(
    isCodeSnippetOrIntent('Rust programming guide', 'Search Rust tutorial', 'https://www.youtube.com/'),
    false
  );
  assert.equal(
    isCodeSnippetOrIntent('VS Code editor tutorial', 'Search for code editor tutorial on YouTube', 'https://www.youtube.com/'),
    false
  );
  assert.equal(
    isCodeSnippetOrIntent('import export business ideas', 'Search import export on YouTube', 'https://www.youtube.com/'),
    false
  );
  // Real code must STILL be caught even if a reason mentions searching
  assert.equal(
    isCodeSnippetOrIntent(
      'class Solution:\n    def twoSum(self, nums, target):\n        return []',
      'Searching and typing code',
      'https://www.youtube.com/'
    ),
    true
  );
});

test('coding context bypasses compact truncation and triggers Gemini 4 high thinking', () => {
  const longDesc = 'Given n non-negative integers. '.repeat(250);
  const block = formatCodingProblemContext({
    title: '42. Trapping Rain Water',
    difficulty: 'Hard',
    language: 'Python3',
    description: longDesc,
    starterCode: 'class Solution:\n    def trap(self, height: List[int]) -> int:',
    testResult: 'Wrong Answer\nInput: [0,1,0,2]\nOutput: 0\nExpected: 1',
  });
  const snap: DomSnapshot = {
    url: 'https://leetcode.com/problems/trapping-rain-water/',
    title: 'Trapping Rain Water - LeetCode',
    origin: 'https://leetcode.com',
    viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, scrollHeight: 720, scrollWidth: 1280 },
    elements: [],
    pageTextExcerpt: block,
    maskedCount: 0,
    timestamp: Date.now(),
  };
  const formatted = formatSnapshotForPrompt(snap, [], 120, false, 'solve this');
  assert.ok(formatted.includes('CODING PROBLEM: 42. Trapping Rain Water [Hard] (Language: Python3)'));
  assert.ok(formatted.includes('TEST RESULT / CONSOLE:'));
  assert.ok(formatted.length > 4500);

  const level = pickGemini4ThinkingLevel([{ role: 'user', text: `GOAL: solve this\n\n${block}` }]);
  assert.equal(level, 'high');

  const req = buildLlmRequest({
    provider: 'gemini',
    config: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'test-key',
      model: 'gemini-4-hydrogen',
      supportsVision: true,
    },
    messages: [{ role: 'user', text: `GOAL: solve this\n\n${block}` }],
    stream: false,
    temperature: 0.1,
    thinkingLevelOverride: 'high',
  });
  const gen = req.body.generationConfig as {
    maxOutputTokens?: number;
    thinkingConfig?: { thinkingLevel?: string };
  };
  assert.equal(gen.maxOutputTokens, 8192);
  assert.equal(gen.thinkingConfig?.thinkingLevel, 'high');
  assert.equal(isVeryDifficultTask('Solve this LeetCode hard problem', 1), true);
  assert.ok(CODING_WORKER_TIMEOUT_MS >= 30_000);
  assert.equal(
    isCodingProblemTask(
      "Click on '23. Merge k Sorted Lists' to open the problem, write the solution in the code editor, run the test cases, verify they pass, and submit the solution.",
      'https://leetcode.com/problemset/'
    ),
    true
  );
});

test('resolveLiveToolRoute keeps set_action_mode and set_translate_language direct', () => {
  assert.deepEqual(resolveLiveToolRoute('set_action_mode', { action: 'open', translateLang: 'Hindi' }), {
    kind: 'direct',
    name: 'set_action_mode',
  });
  assert.deepEqual(resolveLiveToolRoute('set_translate_language', { language: 'Hindi' }), {
    kind: 'direct',
    name: 'set_translate_language',
  });
});
