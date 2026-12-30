export const LIVE_DIRECT_TOOLS = new Set([
  'inspect_page',
  'navigate_url',
  'scroll_page',
  'zoom_page',
  'press_key',
  'split_screen',
  'clear_annotations',
  'clear_canvas',
  'set_action_mode',
  'set_translate_language',
  'set_control_mode',
  'bind_gesture',
]);

export type LiveToolRoute =
  | { kind: 'direct'; name: string }
  | { kind: 'inspect'; query?: string }
  | { kind: 'delegate'; task: string; redirectedFrom?: string };

function strArg(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/**
 * Decides whether a Gemini Live 1 tool call executes immediately over the live socket
 * (trivial, zero-misclick actions) or delegates to the full AgentOrchestrator running
 * the user's configured preset model (e.g. gemini-4-hydrogen).
 */
export function resolveLiveToolRoute(
  name: string,
  args: Record<string, unknown>
): LiveToolRoute {
  if (name === 'inspect_page') {
    return { kind: 'inspect', query: strArg(args, 'query') };
  }

  if (LIVE_DIRECT_TOOLS.has(name)) {
    return { kind: 'direct', name };
  }

  if (name === 'delegate_task') {
    const task = strArg(args, 'task') ?? strArg(args, 'goal') ?? '';
    return { kind: 'delegate', task };
  }

  // Server-side safety net: never allow blind click/type/highlight/write calls from Gemini Live 1.
  // Redirect them straight to the preset orchestrator with the richest available goal description.
  if (name === 'click_at') {
    const target = strArg(args, 'reason') ?? strArg(args, 'label') ?? 'the requested element';
    return { kind: 'delegate', task: `Click ${target}`, redirectedFrom: name };
  }
  if (name === 'type_text') {
    const text = strArg(args, 'text') ?? '';
    const target = strArg(args, 'reason') ?? strArg(args, 'label') ?? 'the appropriate input field';
    const submit = args.pressEnter ? ' and press Enter' : '';
    return {
      kind: 'delegate',
      task: text ? `Type "${text}" into ${target}${submit}` : `Type into ${target}${submit}`,
      redirectedFrom: name,
    };
  }
  if (name === 'highlight_at') {
    const target = strArg(args, 'label') ?? strArg(args, 'reason') ?? 'the requested element';
    return { kind: 'delegate', task: `Highlight ${target}`, redirectedFrom: name };
  }
  if (name === 'write_notes') {
    const text = strArg(args, 'text');
    return {
      kind: 'delegate',
      task: text ? `Write these notes into the document:\n${text}` : 'Write notes into the document',
      redirectedFrom: name,
    };
  }

  return { kind: 'delegate', task: '' };
}
