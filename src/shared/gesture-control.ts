export type GestureKind =
  | 'thumbs_up'
  | 'thumbs_down'
  | 'victory'
  | 'open_palm'
  | 'fist'
  | 'pointing_up'
  | 'ok_sign';

export type GestureBuiltinAction =
  | 'go_back'
  | 'go_forward'
  | 'scroll_up'
  | 'scroll_down'
  | 'reload'
  | 'new_tab'
  | 'stop';

export interface GestureBinding {
  id: string;
  gesture: GestureKind;
  targetKind: 'action' | 'workflow' | 'task';
  targetId: string;
  label: string;
  /** Natural-language multi-step AI workflow prompt (used when targetKind === 'task'). */
  taskPrompt?: string;
}

export const GESTURE_LABELS: Record<GestureKind, string> = {
  thumbs_up: 'Thumbs up',
  thumbs_down: 'Thumbs down',
  victory: 'Victory (2 fingers)',
  open_palm: 'Open palm',
  fist: 'Fist',
  pointing_up: 'Pointing up (1 finger)',
  ok_sign: 'OK sign',
};

export const BUILTIN_ACTION_LABELS: Record<GestureBuiltinAction, string> = {
  go_back: 'Go back',
  go_forward: 'Go forward',
  scroll_up: 'Scroll up',
  scroll_down: 'Scroll down',
  reload: 'Reload page',
  new_tab: 'New tab',
  stop: 'Stop / pause task',
};

export const DEFAULT_GESTURE_BINDINGS: GestureBinding[] = [
  {
    id: 'default-thumbs-back',
    gesture: 'thumbs_up',
    targetKind: 'action',
    targetId: 'go_back',
    label: 'Go back',
  },
];

const STORAGE_KEY = 'vectra_gesture_bindings_v1';
const MAX_BINDINGS = 32;

export function normalizeGestureKind(raw: string): GestureKind | null {
  const s = raw
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  if (/\b(?:thumbs?\s*down|thumb\s*down)\b/.test(s)) return 'thumbs_down';
  if (/\b(?:thumbs?\s*up|thumb\s*up|make\s+a\s+thumb|do\s+a\s+thumb|show\s+a\s+thumb|a\s+thumb|thumb|thumbs)\b/.test(s)) {
    return 'thumbs_up';
  }
  if (/\b(?:victory|peace(?:\s+sign)?|two\s+fingers?|2\s+fingers?|v\s*sign)\b/.test(s)) {
    return 'victory';
  }
  if (/\b(?:open\s+palm|open\s+hand|five\s+fingers?|5\s+fingers?|palm|high\s*five)\b/.test(s)) {
    return 'open_palm';
  }
  if (/\b(?:pointing\s+up|point\s+up|one\s+finger|1\s+finger|index\s+finger)\b/.test(s)) {
    return 'pointing_up';
  }
  if (/\b(?:closed\s+fist|closed\s+hand|fist)\b/.test(s)) return 'fist';
  if (/\b(?:ok\s*sign|okay\s*sign|ok\s*hand|circle\s+sign)\b/.test(s)) return 'ok_sign';
  return null;
}

export function normalizeBuiltinAction(raw: string): GestureBuiltinAction | null {
  const s = raw
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  if (/\b(?:go\s+back|navigate\s+back|previous\s+page|last\s+page|back)\b/.test(s)) return 'go_back';
  if (/\b(?:go\s+forward|navigate\s+forward|next\s+page|forward)\b/.test(s)) return 'go_forward';
  if (/\b(?:scroll\s+up|page\s+up)\b/.test(s)) return 'scroll_up';
  if (/\b(?:scroll\s+down|page\s+down)\b/.test(s)) return 'scroll_down';
  if (/\b(?:reload|refresh)(?:\s+(?:the\s+)?page)?\b/.test(s)) return 'reload';
  if (/\b(?:open\s+(?:a\s+)?)?new\s+tab\b/.test(s)) return 'new_tab';
  if (/\b(?:stop|pause|halt)(?:\s+(?:the\s+)?task)?\b/.test(s)) return 'stop';
  return null;
}

const CONTROL_OPEN_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:open(?:\s+up)?|turn\s+on|switch\s+on|enable|activate|start|launch|show(?:\s+me)?)\s+(?:the\s+|my\s+)?(?:gesture\s+)?control(?:\s+(?:option|mode|tab|panel|feature|button|camera))?(?:\s+(?:please|now|for\s+me))?[.!?]*$/i;

const CONTROL_CLOSE_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:close|turn\s+off|switch\s+off|disable|deactivate|stop|exit|hide)\s+(?:the\s+|my\s+)?(?:gesture\s+)?control(?:\s+(?:option|mode|tab|panel|feature|button|camera))?(?:\s+(?:please|now|for\s+me))?[.!?]*$/i;

export function parseControlModeCommand(text: string): { command: 'open' | 'close' } | null {
  const clean = text.trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  if (!clean) return null;
  if (CONTROL_CLOSE_RE.test(clean)) return { command: 'close' };
  if (CONTROL_OPEN_RE.test(clean)) return { command: 'open' };
  return null;
}

const REMEMBER_LAST_RUN_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|vectra)\s+)*(?:remember|save|store|learn)\s+(?:what\s+i\s+(?:did|just\s+did)(?:\s+(?:right\s+)?now)?|this\s+(?:as\s+a\s+)?workflow|my\s+last\s+(?:run|action|steps?|workflow)|that\s+workflow|the\s+workflow\s+i\s+(?:did|just\s+did))(?:\s+(?:please|now|for\s+me))?[.!?]*$/i;

export function parseRememberLastRunCommand(text: string): boolean {
  const clean = text.trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  if (!clean) return false;
  return REMEMBER_LAST_RUN_RE.test(clean);
}

/**
 * Parses voice/text gesture-binding commands such as:
 * - "whenever I point two fingers run My Morning Workflow"
 * - "when I show a victory sign, run YouTube summary"
 * - "if I make a thumb go back"
 * - "bind thumbs up to scroll down"
 */
export function parseGestureBindCommand(
  text: string,
  macros: Array<{ id: string; name: string }>
): Omit<GestureBinding, 'id'> | null {
  const clean = text
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ');
  if (!clean) return null;

  let rawGesture = '';
  let rawTarget = '';

  const stripped = clean
    .replace(
      /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|would\s+you|vectra)\s+)*(?:(?:store|save|remember|program|set|record|learn|add|teach(?:\s+me)?)\s+(?:that|this|a\s+gesture(?:\s+so)?|a\s+rule(?:\s+so)?)?\s*)?/i,
      ''
    )
    .replace(/[?.!]+$/, '')
    .trim();

  const whenMatch = stripped.match(
    /^(?:whenever|when|if)\s+i\s+(?:show|point|make|do|give|hold\s+up|flash|raise|put\s+up)?\s*(?:a\s+|the\s+|my\s+)?(.+?)(?:\s+(?:while|when|whenever)\s+(?:the\s+)?control\s+(?:mode|option)\s+is\s+on)?[,:]?\s+(?:(?:then|and)\s+)?(?:(?:you\s+can|you\s+should|you\s+will|it\s+should|it\s+would|should|would|please)\s+)?(?:head\s+on\s+to|run|trigger|execute|play|start|do|perform)\s+(?:the\s+workflow\s+|workflow\s+|my\s+)?(.+?)(?:\s+(?:workflow|macro))?(?:\s+that\s+is\s+associated\s+with\s+that)?$/i
  );
  if (whenMatch?.[1] && whenMatch[2]) {
    rawGesture = whenMatch[1].trim();
    rawTarget = whenMatch[2].trim();
  }

  if (!rawGesture) {
    const simpleWhen = stripped.match(
      /^(?:whenever|when|if)\s+i\s+(?:show|point|make|do|give|hold\s+up|flash|raise|put\s+up)?\s*(?:a\s+|the\s+|my\s+)?(.+?)[,:]?\s+(?:(?:then|and)\s+)?(?:(?:you\s+can|you\s+should|you\s+will|it\s+should|should|please)\s+)?(go\s+back|go\s+forward|scroll\s+up|scroll\s+down|reload(?:\s+page)?|refresh|(?:open\s+(?:a\s+)?)?new\s+tab|stop|pause)$/i
    );
    if (simpleWhen?.[1] && simpleWhen[2]) {
      rawGesture = simpleWhen[1].trim();
      rawTarget = simpleWhen[2].trim();
    }
  }

  if (!rawGesture) {
    const bindMatch = stripped.match(
      /^(?:bind|map|assign|link|connect)\s+(?:the\s+|my\s+|a\s+)?(.+?)\s+(?:to|with)\s+(?:the\s+workflow\s+|workflow\s+|my\s+)?(.+?)(?:\s+(?:workflow|macro))?$/i
    );
    if (bindMatch?.[1] && bindMatch[2]) {
      rawGesture = bindMatch[1].trim();
      rawTarget = bindMatch[2].trim();
    }
  }

  if (!rawGesture) {
    const taskWhen = stripped.match(
      /^(?:whenever|when|if)\s+i\s+(?:show|point|make|do|give|hold\s+up|flash|raise|put\s+up)?\s*(?:a\s+|the\s+|my\s+)?(thumbs?\s*(?:up|down)|victory(?:\s+sign)?|peace(?:\s+sign)?|two\s+fingers?|2\s+fingers?|v\s*sign|open\s+palm|open\s+hand|five\s+fingers?|5\s+fingers?|pointing\s+up|point\s+up|one\s+finger|1\s+finger|closed\s+fist|closed\s+hand|fist|ok(?:ay)?\s*sign|ok\s*hand|a\s+thumb)(?:\s+(?:while|when|whenever)\s+(?:the\s+)?control\s+(?:mode|option)\s+is\s+on)?[,:]?\s+(?:(?:then|and)\s+)?(?:(?:you\s+can|you\s+should|you\s+will|it\s+should|it\s+would|should|would|please)\s+)?(.+)$/i
    );
    if (taskWhen?.[1] && taskWhen[2]) {
      rawGesture = taskWhen[1].trim();
      rawTarget = taskWhen[2].trim();
    }
  }

  if (!rawGesture || !rawTarget) return null;

  const gesture = normalizeGestureKind(rawGesture);
  if (!gesture) return null;

  // Prefer matching a saved Workflow macro by name first when user explicitly says "run <name>"
  const wantNorm = rawTarget.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  if (wantNorm && macros.length > 0) {
    const exact = macros.find((m) => m.name.toLowerCase().trim() === wantNorm);
    if (exact) {
      return {
        gesture,
        targetKind: 'workflow',
        targetId: exact.id,
        label: exact.name,
      };
    }
    const partial = macros.find((m) => {
      const n = m.name.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
      return n && (n.includes(wantNorm) || wantNorm.includes(n));
    });
    if (partial) {
      return {
        gesture,
        targetKind: 'workflow',
        targetId: partial.id,
        label: partial.name,
      };
    }
  }

  const builtin = normalizeBuiltinAction(rawTarget);
  if (builtin) {
    return {
      gesture,
      targetKind: 'action',
      targetId: builtin,
      label: BUILTIN_ACTION_LABELS[builtin],
    };
  }

  // Allow binding any multi-word natural-language workflow task (e.g. "open YouTube and subscribe to X",
  // "send an email to my manager saying I have completed the work") as a reusable AI task trigger!
  const cleanedTask = rawTarget.replace(/^[,:\s-]+/, '').trim();
  if (cleanedTask.split(/\s+/).length >= 3) {
    const shortLabel = cleanedTask.length > 42 ? `${cleanedTask.slice(0, 39).trim()}...` : cleanedTask;
    return {
      gesture,
      targetKind: 'task',
      targetId: 'task',
      label: shortLabel,
      taskPrompt: cleanedTask,
    };
  }

  return null;
}

export function parseGestureClassifierReply(raw: string): {
  gesture: GestureKind | 'none';
  confidence: number;
} {
  if (!raw?.trim()) return { gesture: 'none', confidence: 0 };
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  const jsonSlice = cleaned.match(/\{[\s\S]*\}/)?.[0] ?? cleaned;
  try {
    const parsed = JSON.parse(jsonSlice) as { gesture?: unknown; confidence?: unknown };
    const gRaw = typeof parsed.gesture === 'string' ? parsed.gesture : 'none';
    const conf = typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
      ? Math.max(0, Math.min(1, parsed.confidence))
      : 0;
    if (gRaw === 'none') return { gesture: 'none', confidence: conf };
    const norm = normalizeGestureKind(gRaw);
    return { gesture: norm ?? 'none', confidence: norm ? conf : 0 };
  } catch {
    return { gesture: 'none', confidence: 0 };
  }
}

export function appendGestureBinding(
  list: GestureBinding[],
  spec: Omit<GestureBinding, 'id'>
): GestureBinding[] {
  const dup = list.some(
    (b) =>
      b.gesture === spec.gesture &&
      b.targetKind === spec.targetKind &&
      b.targetId === spec.targetId &&
      (spec.targetKind !== 'task' ||
        (b.taskPrompt ?? '').trim().toLowerCase() === (spec.taskPrompt ?? '').trim().toLowerCase())
  );
  if (dup) return list;
  const entry: GestureBinding = {
    ...spec,
    id: `gb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  };
  // Append cleanly so adding a workflow to a gesture that already exists (e.g. thumbs_up -> Go back) keeps BOTH!
  return [...list, entry].slice(0, MAX_BINDINGS);
}

export function removeGestureBindingFromList(
  list: GestureBinding[],
  id: string
): GestureBinding[] {
  return list.filter((b) => b.id !== id);
}

export async function loadGestureBindings(): Promise<GestureBinding[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return [...DEFAULT_GESTURE_BINDINGS];
  }
  try {
    const res = await chrome.storage.local.get(STORAGE_KEY);
    const raw = res?.[STORAGE_KEY];
    if (!Array.isArray(raw)) return [...DEFAULT_GESTURE_BINDINGS];
    return raw.slice(0, MAX_BINDINGS) as GestureBinding[];
  } catch {
    return [...DEFAULT_GESTURE_BINDINGS];
  }
}

export async function saveGestureBindings(list: GestureBinding[]): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: list.slice(0, MAX_BINDINGS) });
  } catch {
    // ignore storage errors
  }
}
