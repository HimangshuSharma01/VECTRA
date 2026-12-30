// Shared helpers for detecting coding problem pages (LeetCode, NeetCode, HackerRank,
// Codeforces, GeeksforGeeks, etc.), formatting untruncated problem/editor/test context,
// and verifying code pasted into Monaco, Ace, or CodeMirror editors.

const CODING_HOST_PATH_RE =
  /(?:^|\.)(?:leetcode\.com|leetcode\.cn)\/problems\/|(?:^|\.)neetcode\.io\/problems\/|(?:^|\.)geeksforgeeks\.org\/problems\/|(?:^|\.)hackerrank\.com\/challenges\/|(?:^|\.)codeforces\.com\/(?:problemset\/problem|contest\/\d+\/problem)\/|(?:^|\.)codewars\.com\/kata\/|(?:^|\.)atcoder\.jp\/contests\/[^/]+\/tasks\//i;

const CODING_GOAL_RE =
  /\b(leetcode|neetcode|hackerrank|codeforces|geeksforgeeks|codewars|atcoder|codechef|coding\s+problem|algorithm(?:ic)?\s+problem|dsa\s+problem|dp\s+problem|dynamic\s+programming|(?:easy|medium|hard)\s+problem|code\s+editor|run\s+(?:the\s+)?test\s*cases?|write\s+(?:a\s+|the\s+)?(?:complete\s+)?solution|submit\s+the\s+solution|solve\s+(?:this|the)\s+(?:coding|algorithm|leetcode|dp|graph|tree|medium|hard|easy)\s+problem|solve\s+(?:this|the)\s+problem\s+in\s+(?:python|python3|c\+\+|cpp|java|javascript|typescript|go|rust|c#|kotlin|swift)|two\s+sum|sliding\s+window|binary\s+search|segment\s+tree|fenwick|dijkstra|bellman|topological\s+sort)\b/i;

const CODE_TEXT_RE =
  /(?:^\s*class\s+\w+\s*[:{]|^\s*def\s+\w+\s*\(|^\s*from\s+\w+\s+import\b|^\s*import\s+(?:\{|[\w.*]+(?:\s*,\s*[\w.*]+)*(?:\s+as\s+\w+)?(?:\s+from\s+['"]|;|\s*$)|\w+\.\w+)|#include\s*<|public\s+(?:class|static|int|long|void|boolean|String|List|double)\b|\bvector\s*<|\b(?:ListNode|TreeNode|unordered_map|unordered_set|priority_queue)\b|^\s*func\s+\w+\s*\(|^\s*impl\s+\w+\s*\{|^\s*pub\s+fn\s+\w+\s*\(|^\s*fn\s+\w+\s*\(|^\s*var\s+\w+\s*=\s*function\s*\(|^\s*function\s+\w+\s*\(|^\s*const\s+\w+\s*=\s*\()/m;

// Match explicit code-editor targeting ONLY — never everyday language names ("Java", "Python", "Rust")
// or generic words ("class", "function", "solution", "script") that routinely appear in search queries.
const CODE_EDITOR_REASON_RE =
  /\b(?:code\s+editor|monaco|ace\s+editor|ace_editor|codemirror|ide\s+editor|(?:into|in)\s+the\s+(?:code|solution|ide)?\s*editor)\b/i;

const SEARCH_REASON_RE =
  /\b(?:search(?:ing)?|search\s+bar|search\s+box|search\s+input|query|youtube|google\s+search|find\s+(?:a\s+)?video|tutorial|course|playlist|lesson)\b/i;

export function isCodingProblemUrl(url?: string): boolean {
  if (!url) return false;
  const stripped = url.replace(/^https?:\/\//i, '');
  return CODING_HOST_PATH_RE.test(stripped);
}

export function isCodingProblemTask(goal: string, url?: string): boolean {
  const clean = goal.trim();
  if (!clean) return false;
  // Never confuse maze/labyrinth tasks with coding problems even if opened near a problem tab
  if (/\b(maze|labyrinth)\b/i.test(clean)) return false;
  if (isCodingProblemUrl(url)) {
    // Only skip coding tier on a problem page if the user is clearly asking an unrelated nav/guide action
    if (/^\s*(?:pause|mute|scroll|zoom|close\s+tab|open\s+youtube|open\s+gmail)\b/i.test(clean)) {
      return false;
    }
    return true;
  }
  return CODING_GOAL_RE.test(clean);
}

export function isCodeSnippetOrIntent(text?: string, reason?: string, url?: string): boolean {
  if (text) {
    if (CODE_TEXT_RE.test(text)) return true;
    if (isCodingProblemUrl(url) && text.includes('\n')) return true;
    if (
      text.includes('\n') &&
      /(def |class |import |from |return |function |const |let |#include|public\s+static|System\.out|console\.log|print\(|for\s+\w+\s+in|for\s*\(|if\s*\(|while\s*\(|vector<)/.test(
        text
      )
    ) {
      return true;
    }
  }
  if (!reason) return false;
  if (SEARCH_REASON_RE.test(reason)) return false;
  return CODE_EDITOR_REASON_RE.test(reason);
}

/**
 * Normalizes Monaco / CodeMirror non-breaking spaces (\u00a0) and line endings so substring
 * verification does not report false negatives on pasted code.
 */
export function normalizeCodeForVerify(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\r\n/g, '\n');
}

export function firstMeaningfulCodeSnippet(code: string, maxLen = 24): string {
  const lines = normalizeCodeForVerify(code)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('#') && !l.startsWith('/*'));
  return (lines[0] ?? normalizeCodeForVerify(code).trim()).slice(0, maxLen);
}

export interface CodingContextParts {
  title?: string;
  difficulty?: string;
  language?: string;
  description?: string;
  starterCode?: string;
  testResult?: string;
}

export function formatCodingProblemContext(parts: CodingContextParts): string {
  const blocks: string[] = [];
  const headerBits = [
    parts.title ? parts.title.trim() : '',
    parts.difficulty ? `[${parts.difficulty.trim()}]` : '',
    parts.language ? `(Language: ${parts.language.trim()})` : '',
  ].filter(Boolean);
  if (headerBits.length > 0) {
    blocks.push(`CODING PROBLEM: ${headerBits.join(' ')}`);
  }
  if (parts.description?.trim()) {
    blocks.push(`PROBLEM DESCRIPTION:\n${parts.description.trim().slice(0, 6000)}`);
  }
  if (parts.starterCode?.trim()) {
    blocks.push(`CURRENT EDITOR CODE:\n${parts.starterCode.trim().slice(0, 3200)}`);
  }
  if (parts.testResult?.trim()) {
    blocks.push(`TEST RESULT / CONSOLE:\n${parts.testResult.trim().slice(0, 2400)}`);
  }
  return blocks.join('\n\n');
}
