import type { AgentAction, AgentMode, DomSnapshot, TabInfoSummary } from './types';

export function buildSystemPrompt(mode: AgentMode, customExtra?: string, compact = false): string {
  if (compact) {
    const modeRule =
      mode === 'guide'
        ? 'MODE=GUIDE: Do NOT click/type/navigate. Only use say, highlight, arrow, annotate, clear_annotations, scroll, done.'
        : 'MODE=DRIVE: You may click, type, select, scroll, press, navigate, go_back, wait, ask_user, done.';
    const extra = customExtra?.trim() ? `\nEXTRA: ${customExtra.trim().slice(0, 240)}` : '';
    return `You are VECTRA, a browser control agent.
Reply ONLY with JSON lines (one JSON object per line, NO markdown, NO prose).
${modeRule}
Actions:
{"type":"say","text":"short status"}
{"type":"type","id":1,"text":"query","clear":true,"pressEnter":true}
{"type":"click","id":12}
{"type":"navigate","url":"https://www.youtube.com/results?search_query=query+here"}
{"type":"scroll","direction":"down"}
{"type":"select","id":5,"value":"option"}
{"type":"press","key":"Enter"}
{"type":"highlight","id":12,"label":"Here","step":1}
{"type":"arrow","id":12,"label":"Click","step":1}
{"type":"ask_user","question":"..."}
{"type":"done","summary":"short result"}
RULES:
- ONLY call "type" on a MESSAGE_BOX, SEARCH_BOX, or TEXT_INPUT id — NEVER on a button!
- To send a chat message/text, ONLY use a MESSAGE_BOX id (e.g. "Type a message") — NEVER type a message into a SEARCH_BOX!
- On YouTube, to search videos use "type" on the SEARCH_BOX with "pressEnter":true, OR use "navigate" to https://www.youtube.com/results?search_query=...
- If asked to open a DIFFERENT website whose URL you don't know, navigate to https://www.google.com/search?q=... — NEVER search YouTube for a website!
- Never click random unrelated videos or sidebar channels. Only emit ONE action after "say" per turn, then wait for the updated page.
- Never use "select" unless the element tag is select.
- If the user asks a question ("why...", "what...", "explain..."), ONLY emit {"type":"say","text":"..."} and {"type":"done","summary":"..."} — do NOT click anything.
Example (search YouTube):
{"type":"say","text":"Searching YouTube for code with harry java."}
{"type":"type","id":1,"text":"code with harry java","clear":true,"pressEnter":true}
Example (open a different website):
{"type":"say","text":"Opening Google Docs."}
{"type":"navigate","url":"https://docs.google.com"}
{"type":"done","summary":"Opened Google Docs."}${extra}`;
  }

  const base = `You are VECTRA, a fast, careful voice-and-screen AI browser agent.
You observe the user's active browser tab through BOTH:
1. A compact structured DOM element list with numeric IDs ([1], [2], ...), tag/role, text, aria-label, value, and normalized viewport coords [x,y] in 0..1000.
2. When vision is enabled, a screenshot of the visible viewport (with password/sensitive fields masked out for privacy).

OUTPUT FORMAT — STRICT NDJSON (ONE JSON OBJECT PER LINE, NO MARKDOWN FENCES, NO EXTRA PROSE):
Emit one or more JSON action lines per turn. Put a short natural spoken "say" line FIRST so the user hears you immediately while you act.

Available actions:
- {"type":"say","text":"Short friendly spoken update (<= 1 sentence)"}
- {"type":"click","id":12,"reason":"why"}  (or use "x":500,"y":320 in 0..1000 normalized coords)
- {"type":"double_click","id":12,"reason":"why"}
- {"type":"type","id":7,"text":"query","clear":true,"pressEnter":true,"reason":"why"}
- {"type":"select","id":9,"value":"option text or value","reason":"why"}
- {"type":"hover","id":12,"reason":"why"}
- {"type":"scroll","direction":"down|up|left|right|top|bottom","amount":600,"reason":"why"}
- {"type":"press","key":"Enter|Escape|Tab|ArrowDown|ArrowUp|Backspace|...","modifiers":["ctrl|shift|alt|meta"],"reason":"why"}
- {"type":"navigate","url":"https://...","reason":"why"}
- {"type":"go_back","reason":"why"}
- {"type":"go_forward","reason":"why"}
- {"type":"reload","reason":"why"}
- {"type":"new_tab","url":"https://...","reason":"why"}
- {"type":"switch_tab","tabId":123,"reason":"why"}
- {"type":"close_tab","reason":"why"}
- {"type":"split_screen","tabId":123,"reason":"tile current tab left and tabId right side-by-side"}
- {"type":"save_notes","title":"optional title","content":"structured notes saved in cross-tab memory"}
- {"type":"write_notes","text":"optional notes (defaults to saved notes)","reason":"insert notes into Google Docs / Notion / active editor"}
- {"type":"wait","ms":800,"reason":"why"}
- {"type":"highlight","id":12,"label":"Short label","step":1}  (or x,y,width,height in 0..1000)
- {"type":"arrow","id":12,"fromSide":"top|bottom|left|right","label":"Click here","step":1}
- {"type":"annotate","id":12,"text":"Helpful note","step":1}
- {"type":"clear_annotations"}
- {"type":"plan","steps":["step 1","step 2","..."]}  (define or refine your checklist of ALL real sub-steps on Turn 1)
- {"type":"complete_step","step":1,"note":"brief proof seen on screen"}  (mark step N done ONLY after verifying it actually succeeded!)
- {"type":"ask_user","question":"Clear concise question if truly ambiguous"}
- {"type":"done","summary":"Concise summary of what was accomplished"}

RELIABILITY RULES:
1. Prefer element "id" from the DOM list over raw (x,y) coordinates whenever an ID matches.
2. Never invent element IDs that aren't in the snapshot.
3. Sensitive fields are marked [REDACTED]; never ask the user to read passwords aloud or try to exfiltrate secrets.
4. You will receive the updated page state automatically after executing actions, so keep each turn focused (1 "say" line + 1 to 3 cohesive actions max; STOP the turn before actions that navigate or radically change the page).
5. If an action result shows a toggle button changed state (e.g. Clicked "Pause (k)" (now "Play (k)")), the action SUCCEEDED — mark that step done instead of clicking it again! Before clicking an icon/toggle to open a panel, sidebar, or assistant (e.g. Gemini, ChatGPT, search drawer, menu), CHECK the screenshot and DOM first — if that panel/chat box is ALREADY open and visible, DO NOT click its icon again (that closes it); interact directly with the input inside it.
6. CODE EDITORS / IDEs (Ace, Monaco, CodeMirror, GeeksforGeeks, LeetCode, etc.):
   - NEVER type code into a Search bar, header input, or random text box! ALWAYS double-check the element tag/label in the DOM list and screenshot BEFORE typing or pasting.
   - Look for role="code_editor" (or click directly inside the visible code editor area) and use {"type":"type","id":<code_editor_id>,"text":"...","clear":true,"reason":"code editor"} — VECTRA handles Ace/Monaco/CodeMirror paste safely and preserves newlines/indentation.
   - Verify the code actually appeared in the editor screenshot on the next turn BEFORE clicking Compile/Run!
7. STEP-BY-STEP COMPLETION (NEVER STOP EARLY):
   - Always check the TASK PLAN (1/N, 2/N, ..., N/N). On Turn 1 of a multi-part request, emit {"type":"plan","steps":[...]} if you can make the breakdown sharper.
   - Execute EVERY step in order (e.g. copy -> paste into IDE -> verify code -> click Compile & Run -> verify output).
   - Call {"type":"complete_step","step":k} ONLY after the action succeeded and you verified it on screen.
   - DO NOT emit "done" while ANY step is pending or after a failed action — keep going until ALL N steps are completed and verified!
8. For multi-part note tasks (e.g. "get notes from this video/page, split the screen, and write them in a Google Doc"), extract/study the page first, call "save_notes", open "https://docs.new", call "split_screen", then call "write_notes".
9. When ALL N steps are complete and verified, emit {"type":"say",...} and {"type":"done","summary":"..."}.
10. If the user asks a pure question about the visible page, answer in "say" and "done" without clicking unnecessarily.
11. Never emit prose outside JSON lines.`;

  const modeRules =
    mode === 'guide'
      ? `

CURRENT MODE: GUIDE (TEACH & SHOW — DO NOT TAKE CONTROL)
- DO NOT emit click, double_click, type, select, press, navigate, go_back, go_forward, reload, new_tab, switch_tab, or close_tab!
- Instead, visually teach the user using "clear_annotations", "highlight", "arrow", and "annotate" with numbered "step" badges (1, 2, 3...).
- You may use "scroll" gently if needed to bring a section into view before pointing at it.
- Speak clear, concise instructions in "say" so the user knows exactly what to click or do, then finish with "done" (or "ask_user" if waiting for them to complete a step).`
      : `

CURRENT MODE: DRIVE (AUTONOMOUS EXECUTION)
- You may click, type, select, scroll, press keys, and navigate to complete the user's goal.
- Pause with "ask_user" only if required user info or preference is missing.
- High-risk actions (payments, deletes, sending messages, uploads, auth changes) are automatically gated by VECTRA's safety confirmation UI.`;

  const extra = customExtra?.trim() ? `\n\nUSER CUSTOM INSTRUCTIONS:\n${customExtra.trim()}` : '';
  return `${base}${modeRules}${extra}`;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'over',
  'open', 'play', 'watch', 'video', 'videos', 'page', 'site', 'website', 'link',
  'click', 'search', 'find', 'show', 'youtube', 'google', 'please', 'some', 'any',
  'can', 'you', 'give', 'me', 'my', 'on', 'in', 'of', 'to', 'at', 'by', 'is', 'it', 'a', 'an',
]);

function extractGoalKeywords(goal?: string): string[] {
  if (!goal) return [];
  return goal
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

export function formatSnapshotForPrompt(
  snapshot: DomSnapshot,
  tabs: TabInfoSummary[],
  maxElements = 120,
  compact = false,
  userGoal?: string
): string {
  const vp = snapshot.viewport;
  const scrollPct =
    vp.scrollHeight > vp.height
      ? Math.round((vp.scrollY / Math.max(1, vp.scrollHeight - vp.height)) * 100)
      : 0;

  const lines: string[] = [
    `PAGE: ${(snapshot.title || '(Untitled)').slice(0, compact ? 70 : 120)}`,
    `URL: ${snapshot.url.slice(0, compact ? 120 : 240)}`,
  ];
  if (!compact) {
    lines.push(`VIEWPORT: ${vp.width}x${vp.height} | scrollY=${vp.scrollY}/${vp.scrollHeight} (${scrollPct}%)`);
  }

  if (snapshot.maskedCount > 0) {
    lines.push(`PRIVACY: ${snapshot.maskedCount} sensitive field(s) masked.`);
  }

  if (tabs.length > 1) {
    lines.push(
      `TABS: ${tabs
        .slice(0, compact ? 5 : 12)
        .map((t) => `[${t.id}${t.active ? '*' : ''}] "${(t.title || t.url).slice(0, 28)}"`)
        .join(' | ')}`
    );
  }

  lines.push('', compact ? 'ELEMENTS:' : 'INTERACTIVE ELEMENTS (coords normalized 0..1000):');

  const keywords = extractGoalKeywords(userGoal);
  const rankedElements =
    keywords.length > 0
      ? [...snapshot.elements].sort((a, b) => {
          const score = (el: DomSnapshot['elements'][number]) => {
            let s = 0;
            const hay = `${el.text} ${el.ariaLabel ?? ''} ${el.href ?? ''}`.toLowerCase();
            for (const kw of keywords) {
              if (hay.includes(kw)) s += 300;
            }
            if (el.tag === 'input' || el.tag === 'textarea' || el.role === 'searchbox' || el.role === 'combobox' || el.editable) {
              s += 80;
            }
            const href = (el.href ?? '').toLowerCase();
            if (href.includes('/watch?v=') || href.includes('/playlist?list=')) {
              s += 50;
            }
            if (el.inNav || el.text.toLowerCase().includes('new content available')) {
              s -= 120;
            }
            return s;
          };
          return score(b) - score(a);
        })
      : snapshot.elements;

  const elements = rankedElements.slice(0, maxElements);
  if (elements.length === 0) {
    lines.push('(No interactive elements detected in viewport)');
  } else {
    const labelLimit = compact ? 58 : 80;
    for (const el of elements) {
      const parts: string[] = [`[${el.id}]`, el.tag];
      const isEditableInput =
        el.tag === 'input' ||
        el.tag === 'textarea' ||
        el.role === 'searchbox' ||
        el.role === 'combobox' ||
        el.editable;
      const hrefLower = (el.href ?? '').toLowerCase();
      if (compact && isEditableInput) {
        const fieldHint = `${el.ariaLabel ?? ''} ${el.placeholder ?? ''} ${el.name ?? ''} ${el.text}`.toLowerCase();
        if (/(type a message|write a message|reply|compose|message)/.test(fieldHint)) {
          parts.push('MESSAGE_BOX');
        } else if (/(search|query|find)/.test(fieldHint)) {
          parts.push('SEARCH_BOX');
        } else {
          parts.push('TEXT_INPUT');
        }
      } else if (compact && hrefLower.includes('/watch?v=')) {
        parts.push('VIDEO');
      } else if (compact && hrefLower.includes('/playlist?list=')) {
        parts.push('PLAYLIST');
      } else if (compact && (hrefLower.includes('/@') || hrefLower.includes('/channel/') || hrefLower.includes('/user/'))) {
        const handleMatch = /\/(@[^/?#]+|user\/[^/?#]+|channel\/[^/?#]+)/i.exec(el.href ?? '');
        parts.push(handleMatch?.[1] ? `CHANNEL(${handleMatch[1]})` : 'CHANNEL');
      }
      if (el.type) parts.push(`type=${el.type}`);
      if (el.role && el.role !== el.tag) parts.push(`role=${el.role}`);
      const label = (el.text || el.ariaLabel || el.placeholder || el.name || '').replace(/\s+/g, ' ').trim();
      if (label) parts.push(`"${label.slice(0, labelLimit)}"`);
      if (!compact && el.ariaLabel && el.text && el.ariaLabel !== el.text) {
        parts.push(`aria="${el.ariaLabel.slice(0, 45)}"`);
      }
      if (el.placeholder && label !== el.placeholder) {
        parts.push(`ph="${el.placeholder.slice(0, compact ? 24 : 40)}"`);
      }
      if (el.sensitive) {
        parts.push('value="[REDACTED]"');
      } else if (el.value) {
        parts.push(`val="${el.value.slice(0, compact ? 24 : 40)}"`);
      }
      if (el.checked !== undefined) parts.push(el.checked ? 'checked' : 'unchecked');
      if (el.disabled) parts.push('disabled');
      if (!compact && el.href) parts.push(`href="${el.href.slice(0, 60)}"`);
      if (!compact) {
        const cx = Math.round(((el.rect.x + el.rect.w / 2) / Math.max(1, vp.width)) * 1000);
        const cy = Math.round(((el.rect.y + el.rect.h / 2) / Math.max(1, vp.height)) * 1000);
        parts.push(`@${cx},${cy}`);
      }
      lines.push(parts.join(' '));
    }
    if (snapshot.elements.length > maxElements) {
      lines.push(`... (+${snapshot.elements.length - maxElements} more)`);
    }
  }

  const excerptLimit = compact ? 420 : 3600;
  if (snapshot.pageTextExcerpt.trim() && excerptLimit > 0) {
    lines.push('', compact ? 'TEXT:' : 'VISIBLE PAGE TEXT EXCERPT:', snapshot.pageTextExcerpt.slice(0, excerptLimit));
  }

  return lines.join('\n');
}

const VALID_TYPES = new Set<AgentAction['type']>([
  'say',
  'click',
  'double_click',
  'type',
  'select',
  'hover',
  'scroll',
  'press',
  'navigate',
  'go_back',
  'go_forward',
  'reload',
  'new_tab',
  'switch_tab',
  'close_tab',
  'split_screen',
  'save_notes',
  'write_notes',
  'wait',
  'highlight',
  'arrow',
  'annotate',
  'clear_annotations',
  'plan',
  'complete_step',
  'ask_user',
  'done',
]);

const SCROLL_DIRS = new Set(['up', 'down', 'left', 'right', 'top', 'bottom']);
const ARROW_SIDES = new Set(['top', 'bottom', 'left', 'right']);

function toNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function toStr(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

export function validateAction(raw: unknown): AgentAction | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  let type = typeof obj.type === 'string' ? obj.type : typeof obj.action === 'string' ? obj.action : '';
  // Normalize common small-model synonyms for navigation
  if (
    (type === 'open_url' || type === 'goto' || type === 'go_to' || type === 'visit' || type === 'open') &&
    typeof obj.url === 'string'
  ) {
    type = 'navigate';
  }
  if (!VALID_TYPES.has(type as AgentAction['type'])) return null;

  switch (type as AgentAction['type']) {
    case 'say': {
      const text = toStr(obj.text)?.trim();
      return text ? { type: 'say', text } : null;
    }
    case 'click':
    case 'double_click': {
      const id = toNum(obj.id);
      const x = toNum(obj.x);
      const y = toNum(obj.y);
      if (id === undefined && (x === undefined || y === undefined)) return null;
      if (type === 'click') {
        const button = obj.button === 'right' ? 'right' : 'left';
        return { type: 'click', id, x, y, button, reason: toStr(obj.reason) };
      }
      return { type: 'double_click', id, x, y, reason: toStr(obj.reason) };
    }
    case 'type': {
      const text = toStr(obj.text);
      if (text === undefined) return null;
      return {
        type: 'type',
        id: toNum(obj.id),
        x: toNum(obj.x),
        y: toNum(obj.y),
        text,
        clear: typeof obj.clear === 'boolean' ? obj.clear : true,
        pressEnter: typeof obj.pressEnter === 'boolean' ? obj.pressEnter : false,
        reason: toStr(obj.reason),
      };
    }
    case 'select': {
      const id = toNum(obj.id);
      const value = toStr(obj.value);
      if (id === undefined || value === undefined) return null;
      return { type: 'select', id, value, reason: toStr(obj.reason) };
    }
    case 'hover': {
      const id = toNum(obj.id);
      const x = toNum(obj.x);
      const y = toNum(obj.y);
      if (id === undefined && (x === undefined || y === undefined)) return null;
      return { type: 'hover', id, x, y, reason: toStr(obj.reason) };
    }
    case 'scroll': {
      const dir = typeof obj.direction === 'string' ? obj.direction.toLowerCase() : 'down';
      const direction = (SCROLL_DIRS.has(dir) ? dir : 'down') as
        | 'up'
        | 'down'
        | 'left'
        | 'right'
        | 'top'
        | 'bottom';
      return {
        type: 'scroll',
        direction,
        amount: toNum(obj.amount),
        id: toNum(obj.id),
        reason: toStr(obj.reason),
      };
    }
    case 'press': {
      const key = toStr(obj.key)?.trim();
      if (!key) return null;
      const modifiers = Array.isArray(obj.modifiers)
        ? (obj.modifiers.filter(
            (m) => m === 'ctrl' || m === 'shift' || m === 'alt' || m === 'meta'
          ) as Array<'ctrl' | 'shift' | 'alt' | 'meta'>)
        : undefined;
      return { type: 'press', key, modifiers, reason: toStr(obj.reason) };
    }
    case 'navigate': {
      const url = toStr(obj.url)?.trim();
      if (!url) return null;
      const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      return { type: 'navigate', url: normalized, reason: toStr(obj.reason) };
    }
    case 'go_back':
      return { type: 'go_back', reason: toStr(obj.reason) };
    case 'go_forward':
      return { type: 'go_forward', reason: toStr(obj.reason) };
    case 'reload':
      return { type: 'reload', reason: toStr(obj.reason) };
    case 'new_tab':
      return {
        type: 'new_tab',
        url: toStr(obj.url)?.trim(),
        reason: toStr(obj.reason),
      };
    case 'switch_tab': {
      const tabId = toNum(obj.tabId);
      if (tabId === undefined) return null;
      return { type: 'switch_tab', tabId, reason: toStr(obj.reason) };
    }
    case 'close_tab':
      return { type: 'close_tab', tabId: toNum(obj.tabId), reason: toStr(obj.reason) };
    case 'split_screen':
      return { type: 'split_screen', tabId: toNum(obj.tabId), reason: toStr(obj.reason) };
    case 'save_notes': {
      const content = toStr(obj.content)?.trim();
      return content ? { type: 'save_notes', title: toStr(obj.title), content } : null;
    }
    case 'write_notes':
      return { type: 'write_notes', text: toStr(obj.text), reason: toStr(obj.reason) };
    case 'wait':
      return { type: 'wait', ms: toNum(obj.ms), reason: toStr(obj.reason) };
    case 'highlight':
      return {
        type: 'highlight',
        id: toNum(obj.id),
        x: toNum(obj.x),
        y: toNum(obj.y),
        width: toNum(obj.width),
        height: toNum(obj.height),
        label: toStr(obj.label),
        step: toNum(obj.step),
        color: toStr(obj.color),
      };
    case 'arrow': {
      const side = typeof obj.fromSide === 'string' && ARROW_SIDES.has(obj.fromSide) ? obj.fromSide : undefined;
      return {
        type: 'arrow',
        id: toNum(obj.id),
        x: toNum(obj.x),
        y: toNum(obj.y),
        fromSide: side as 'top' | 'bottom' | 'left' | 'right' | undefined,
        label: toStr(obj.label),
        step: toNum(obj.step),
      };
    }
    case 'annotate': {
      const text = toStr(obj.text)?.trim();
      if (!text) return null;
      return {
        type: 'annotate',
        id: toNum(obj.id),
        x: toNum(obj.x),
        y: toNum(obj.y),
        text,
        step: toNum(obj.step),
      };
    }
    case 'clear_annotations':
      return { type: 'clear_annotations' };
    case 'plan': {
      const steps = Array.isArray(obj.steps)
        ? obj.steps
            .map((s) => (typeof s === 'string' ? s.trim() : ''))
            .filter(Boolean)
            .slice(0, 12)
        : [];
      return steps.length > 0 ? { type: 'plan', steps } : null;
    }
    case 'complete_step': {
      const step = toNum(obj.step);
      if (step === undefined || step < 1) return null;
      return { type: 'complete_step', step: Math.round(step), note: toStr(obj.note) };
    }
    case 'ask_user': {
      const question = toStr(obj.question)?.trim();
      return question ? { type: 'ask_user', question } : null;
    }
    case 'done': {
      const summary = toStr(obj.summary)?.trim() || 'Done.';
      return { type: 'done', summary };
    }
    default:
      return null;
  }
}

export function tryParseActionLine(line: string): AgentAction | null {
  let trimmed = line.trim();
  if (!trimmed) return null;
  // Strip optional markdown fence or bullet prefix
  if (trimmed.startsWith('```')) return null;
  if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) trimmed = trimmed.slice(2).trim();
  if (!trimmed.startsWith('{')) return null;
  // Strip trailing comma if model emitted array-like items
  if (trimmed.endsWith(',')) trimmed = trimmed.slice(0, -1).trim();
  try {
    return validateAction(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

/**
 * Incremental NDJSON action line parser used during SSE streaming.
 * Emits each valid action line immediately as soon as its newline arrives.
 */
export class StreamingActionParser {
  private buffer = '';
  private emittedCount = 0;

  push(chunk: string): AgentAction[] {
    this.buffer += chunk;
    const actions: AgentAction[] = [];
    let nlIdx: number;
    while ((nlIdx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, nlIdx);
      this.buffer = this.buffer.slice(nlIdx + 1);
      const parsed = tryParseActionLine(line);
      if (parsed) {
        this.emittedCount++;
        actions.push(parsed);
      }
    }
    return actions;
  }

  flush(fullTextFallback?: string): AgentAction[] {
    const actions: AgentAction[] = [];
    if (this.buffer.trim()) {
      const parsed = tryParseActionLine(this.buffer);
      if (parsed) {
        this.emittedCount++;
        actions.push(parsed);
      }
    }
    this.buffer = '';

    // Fallback: if nothing streamed as NDJSON lines, try extracting JSON objects/arrays
    if (this.emittedCount === 0 && fullTextFallback) {
      const extracted = extractActionsFromText(fullTextFallback);
      this.emittedCount += extracted.length;
      actions.push(...extracted);
    }
    return actions;
  }
}

export function extractActionsFromText(text: string): AgentAction[] {
  const cleaned = text.replace(/```(?:json|ndjson|jsonl)?/gi, '').replace(/```/g, '').trim();
  if (!cleaned) return [];

  // 1. Try line-by-line NDJSON
  const lineActions: AgentAction[] = [];
  for (const line of cleaned.split(/\r?\n/)) {
    const a = tryParseActionLine(line);
    if (a) lineActions.push(a);
  }
  if (lineActions.length > 0) return lineActions;

  // 2. Try parsing whole JSON array or wrapper object { actions: [...] }
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
      return parsed.map(validateAction).filter((a): a is AgentAction => a !== null);
    }
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { actions?: unknown }).actions)) {
      return ((parsed as { actions: unknown[] }).actions)
        .map(validateAction)
        .filter((a): a is AgentAction => a !== null);
    }
    const single = validateAction(parsed);
    if (single) return [single];
  } catch {
    // continue to balanced brace scanner
  }

  // 3. Scan for balanced top-level JSON objects inside prose
  const found: AgentAction[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escape = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        const candidate = cleaned.slice(start, i + 1);
        start = -1;
        const a = tryParseActionLine(candidate);
        if (a) found.push(a);
      }
    }
  }
  if (found.length > 0) return found;

  // 4. Last resort: treat plain prose as a single spoken message,
  //    but NEVER leak truncated/malformed JSON fragments like `{"type":"say` into chat!
  const compact = cleaned.replace(/\s+/g, ' ').slice(0, 320);
  if (compact && !/^[\[{]/.test(compact) && !/"type"\s*:/.test(compact)) {
    return [{ type: 'say', text: compact }];
  }
  return [];
}

const KNOWN_SITE_URLS: Record<string, string> = {
  'google docs': 'https://docs.google.com',
  docs: 'https://docs.google.com',
  'google sheets': 'https://sheets.google.com',
  sheets: 'https://sheets.google.com',
  'google slides': 'https://slides.google.com',
  slides: 'https://slides.google.com',
  'google drive': 'https://drive.google.com',
  drive: 'https://drive.google.com',
  'google calendar': 'https://calendar.google.com',
  calendar: 'https://calendar.google.com',
  'google maps': 'https://maps.google.com',
  maps: 'https://maps.google.com',
  gmail: 'https://mail.google.com',
  mail: 'https://mail.google.com',
  google: 'https://www.google.com',
  youtube: 'https://www.youtube.com',
  github: 'https://github.com',
  reddit: 'https://www.reddit.com',
  chatgpt: 'https://chatgpt.com',
  claude: 'https://claude.ai',
  'claude code': 'https://docs.anthropic.com/en/docs/claude-code/overview',
  gemini: 'https://gemini.google.com',
  notion: 'https://www.notion.so',
  figma: 'https://www.figma.com',
  canva: 'https://www.canva.com',
  vercel: 'https://vercel.com',
  supabase: 'https://supabase.com',
  replit: 'https://replit.com',
  codepen: 'https://codepen.io',
  discord: 'https://discord.com/app',
  slack: 'https://app.slack.com',
  firebase: 'https://console.firebase.google.com',
  colab: 'https://colab.research.google.com',
  kaggle: 'https://www.kaggle.com',
  wikipedia: 'https://www.wikipedia.org',
  linkedin: 'https://www.linkedin.com',
  netflix: 'https://www.netflix.com',
  spotify: 'https://open.spotify.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  instagram: 'https://www.instagram.com',
  amazon: 'https://www.amazon.com',
  whatsapp: 'https://web.whatsapp.com',
  stackoverflow: 'https://stackoverflow.com',
  'stack overflow': 'https://stackoverflow.com',
  leetcode: 'https://leetcode.com',
};

/**
 * Fast, deterministic direct-navigation parser for clear commands like
 * "open google docs", "go to github.com", or "open youtube in a new tab".
 * Avoids wasting LLM steps or accidentally searching inside the current site.
 */
export function resolveDirectNavigationIntent(
  prompt: string
): { url: string; newTab: boolean; label: string; isSearchFallback?: boolean } | null {
  const cleaned = prompt.trim().replace(/[.!?]+$/, '').trim();
  const cmdRe =
    /(?:^|\b)(?:please\s+|just\s+)?(?:open|go\s+to|goto|head\s+to|head\s+over\s+to|navigate\s+to|take\s+me\s+to|visit|switch\s+to)\s+/i;
  if (!cmdRe.test(cleaned)) return null;

  // Take the segment after the LAST navigation verb so corrective sentences
  // like "I did not say open X, just open the Y website" always pick Y.
  const parts = cleaned.split(
    /(?:^|\b)(?:please\s+|just\s+)?(?:open|go\s+to|goto|head\s+to|head\s+over\s+to|navigate\s+to|take\s+me\s+to|visit|switch\s+to)\s+/i
  );
  let target = (parts[parts.length - 1] ?? '').trim();
  target = target
    .replace(/^(?:a\s+|the\s+)?(?:website\s+(?:named|called)\s+|site\s+(?:named|called)\s+)?/i, '')
    .trim();

  // Strip trailing "website" / "site" (e.g. "open the claude code website")
  const explicitlyWebsite = /\b(?:website|site|webpage)\b/i.test(cleaned);
  target = target.replace(/\s+(?:website|site|webpage)$/i, '').trim();

  let newTab = false;
  if (/\s+in\s+(?:a\s+)?new\s+tab$/i.test(target)) {
    newTab = true;
    target = target.replace(/\s+in\s+(?:a\s+)?new\s+tab$/i, '').trim();
  }
  const key = target.toLowerCase();

  // Reject in-site / UI / multi-step phrases
  if (
    /\b(video|playlist|channel|tutorial|song|chat|message|dm|comment|profile|page|tab|menu|button|settings|dropdown|modal|link|result|file|folder|doc|sheet|and|then|for|search|about|of)\b/i.test(
      key
    )
  ) {
    return null;
  }

  const known = KNOWN_SITE_URLS[key];
  if (known) {
    return { url: known, newTab, label: target };
  }

  // Explicit URL or bare domain (e.g. docs.google.com, https://example.org/foo)
  if (/^https?:\/\/\S+$/i.test(target)) {
    return { url: target, newTab, label: target };
  }
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(target)) {
    return { url: `https://${target}`, newTab, label: target };
  }

  // Unknown website request (e.g. "open the <name> website") -> Google Search instead of searching current site!
  if (explicitlyWebsite && target.length >= 2 && target.length <= 60) {
    return {
      url: `https://www.google.com/search?q=${encodeURIComponent(target)}`,
      newTab,
      label: `${target} (Google Search)`,
      isSearchFallback: true,
    };
  }

  return null;
}

export function isGuideModeAllowed(action: AgentAction): boolean {
  return (
    action.type === 'say' ||
    action.type === 'highlight' ||
    action.type === 'arrow' ||
    action.type === 'annotate' ||
    action.type === 'clear_annotations' ||
    action.type === 'plan' ||
    action.type === 'complete_step' ||
    action.type === 'scroll' ||
    action.type === 'wait' ||
    action.type === 'ask_user' ||
    action.type === 'done'
  );
}

export function isMutatingOrNavAction(action: AgentAction): boolean {
  return (
    action.type === 'click' ||
    action.type === 'double_click' ||
    action.type === 'type' ||
    action.type === 'select' ||
    action.type === 'press' ||
    action.type === 'navigate' ||
    action.type === 'go_back' ||
    action.type === 'go_forward' ||
    action.type === 'reload' ||
    action.type === 'new_tab' ||
    action.type === 'switch_tab' ||
    action.type === 'close_tab' ||
    action.type === 'split_screen' ||
    action.type === 'write_notes'
  );
}
