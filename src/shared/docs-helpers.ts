// Pure helpers for Google Docs zoom toolbar control, image resize math,
// and inferring paste placement ("below"/"bottom" -> 'end', "top" -> 'start').

export const DOCS_ZOOM_PRESETS = [50, 75, 100, 125, 150, 200] as const;

export function pickNextDocsZoomPct(
  currentPct: number | null,
  direction: 'in' | 'out' | 'reset' | 'fit' | 'selection',
  factor?: number
): string {
  if (direction === 'reset') return '100%';
  if (direction === 'fit' || direction === 'selection') return 'Fit';
  if (factor !== undefined && Number.isFinite(factor) && factor > 0) {
    const pct = Math.max(50, Math.min(200, Math.round(factor <= 4 ? factor * 100 : factor)));
    return `${pct}%`;
  }
  const cur = currentPct && Number.isFinite(currentPct) ? currentPct : 100;
  if (direction === 'out') {
    for (let i = DOCS_ZOOM_PRESETS.length - 1; i >= 0; i--) {
      if (DOCS_ZOOM_PRESETS[i]! < cur - 1) return `${DOCS_ZOOM_PRESETS[i]!}%`;
    }
    return '50%';
  }
  // direction === 'in'
  for (let i = 0; i < DOCS_ZOOM_PRESETS.length; i++) {
    if (DOCS_ZOOM_PRESETS[i]! > cur + 1) return `${DOCS_ZOOM_PRESETS[i]!}%`;
  }
  return '200%';
}

export function computeDocsTargetWidth(
  currentInches: number,
  opts: { direction?: 'smaller' | 'larger' | 'fit'; widthInches?: number; percent?: number }
): number {
  const cur = Number.isFinite(currentInches) && currentInches > 0.2 ? currentInches : 6.0;
  let next = cur;
  if (opts.widthInches !== undefined && Number.isFinite(opts.widthInches)) {
    next = opts.widthInches;
  } else if (opts.percent !== undefined && Number.isFinite(opts.percent)) {
    next = cur * (opts.percent / 100);
  } else if (opts.direction === 'fit') {
    next = 6.0;
  } else if (opts.direction === 'larger') {
    next = cur * 1.3;
  } else {
    // Default / 'smaller'
    next = cur * 0.7;
  }
  return Math.max(1.0, Math.min(6.5, Math.round(next * 10) / 10));
}

export function inferPastePlacementFromGoal(goal: string): 'end' | 'start' | 'cursor' {
  const clean = goal.trim();
  if (!clean) return 'cursor';
  if (
    /\b(?:below|at\s+the\s+bottom|to\s+the\s+bottom|bottom\s+of|at\s+the\s+end|to\s+the\s+end|end\s+of|underneath|beneath|after\s+the\s+(?:text|notes?|content|paragraph|heading|image|diagram|first)|new\s+line|down\s+below|down\s+there)\b/i.test(
      clean
    )
  ) {
    return 'end';
  }
  if (/\b(?:at\s+the\s+top|to\s+the\s+top|beginning\s+of|at\s+the\s+start|very\s+top)\b/i.test(clean)) {
    return 'start';
  }
  return 'cursor';
}

export function wantsMultiplePastes(goal: string): boolean {
  return /\b(?:twice|two\s+times|multiple\s+times|\d+\s+times|again|another\s+copy|paste\s+it\s+again)\b/i.test(
    goal
  );
}

export function isGoogleDocsUrl(url?: string): boolean {
  if (!url) return false;
  return /(?:^|\.)docs\.google\.com\/document\//i.test(url.replace(/^https?:\/\//i, ''));
}

/**
 * Returns true ONLY when the user explicitly asks to solve, trace, guide through,
 * or find the path/exit of a maze — NEVER when they merely say "open the maze diagram",
 * "open the maze thumbnail document", or "zoom out to see the whole maze".
 */
export function isExplicitMazeSolveGoal(goal: string): boolean {
  const clean = goal.trim();
  if (!clean) return false;
  // Exclude pure open/view/zoom commands even when the document title contains "maze"
  if (
    /^\s*(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|first|now|then|vectra)\s+)*(?:open|go\s+to|click|show|view|zoom|resize|minimize|fit|scroll)\b/i.test(
      clean
    ) &&
    !/\b(solve|trace|escape|find\s+(?:the\s+|a\s+)?(?:way|path|exit|solution|route)|guide\s+(?:me\s+)?through)\b/i.test(
      clean
    )
  ) {
    return false;
  }
  const mentionsMaze = /\b(maze|labyrinth|outer\s+entrance|to\s+the\s+center|into\s+the\s+center)\b/i.test(clean);
  if (!mentionsMaze) return false;
  return /\b(solve|guide\s+(?:me\s+)?through|find\s+(?:the\s+|a\s+)?(?:way|path|exit|solution|route)|trace(?:\s+(?:the|a|exact|correct))?\s+(?:exact\s*,?\s*correct\s+)?(?:path|route|solution|maze)|draw\s+(?:the\s+|a\s+)?(?:path|route|solution)|help\s+(?:me\s+)?escape|complete\s+(?:this|the)\s+maze|show\s+(?:the\s+)?(?:solution|path|exit))\b/i.test(
    clean
  );
}

/**
 * Detects requests on Google Docs to shrink/fit/zoom out the DOCUMENT page itself
 * (including "minimize the page/screen/doc to see the whole diagram" or
 * "don't minimize the website, minimize the page"), returning the Docs zoom direction.
 */
export function isDocsDocumentZoomIntent(goal: string): {
  direction: 'in' | 'out' | 'reset' | 'fit';
  resetBrowserZoom?: boolean;
} | null {
  const clean = goal.trim();
  if (!clean) return null;
  // Never hijack multi-step creation/opening commands like "open docs and open the maze doc"
  if (/\b(?:open\s+(?:the\s+)?(?:docs|doc|document|maze|home|homepage|thumbnail)|paste|copy|type|write|draw|delete)\b/i.test(clean)) {
    return null;
  }
  const resetBrowserZoom =
    /\b(?:don'?t|do\s+not|not)\s+(?:minimize|shrink|zoom(?:\s+out)?)\s+(?:the\s+)?(?:whole\s+)?(?:web\s*site|web\s*page|browser|tab|chrome)\b/i.test(
      clean
    );
  if (/\b(?:reset|100\s*%|normal\s+zoom|default\s+zoom)\b/i.test(clean)) {
    return { direction: 'reset', resetBrowserZoom };
  }
  if (/\b(?:fit(?:\s+to)?\s+(?:page|screen|width|view|window)|whole\s+(?:diagram|image|maze|page|doc|document))\b/i.test(clean)) {
    return { direction: 'fit', resetBrowserZoom };
  }
  if (
    /\b(?:zoom\s+out|minimize\s+(?:the\s+)?(?:page|doc|document|screen|view|it|thing)|shrink\s+(?:the\s+)?(?:page|doc|document)|make\s+(?:the\s+)?(?:page|doc|document)\s+smaller)\b/i.test(
      clean
    )
  ) {
    return { direction: 'out', resetBrowserZoom };
  }
  if (/\bzoom\s+in\b/i.test(clean)) {
    return { direction: 'in', resetBrowserZoom };
  }
  return null;
}
