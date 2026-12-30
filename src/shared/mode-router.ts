import { isCodingProblemUrl } from './coding';
import { decomposeGoalIntoSteps } from './planner';
import type { AgentMode } from './types';

// Explicit user overrides to force Drive or Guide immediately
const FORCE_DRIVE_RE =
  /\b((?:switch|change|go|flip|set|turn|put)\s+(?:yourself\s+|it\s+|mode\s+|back\s+|from\s+guide\s+)?(?:to\s+(?:the\s+)?|on\s+|into\s+(?:the\s+)?)?drive(?:\s+mode)?|enable\s+drive(?:\s+mode)?|back\s+to\s+drive(?:\s+mode)?|drive\s+mode|use\s+drive|no,?\s+you\s+do\s+it|you\s+do\s+it|do\s+it\s+for\s+me|just\s+do\s+it|take\s+control|do\s+it\s+yourself|do\s+that\s+for\s+me|move\s+it\s+yourself)\b/gi;
const FORCE_GUIDE_RE =
  /\b((?:switch|change|go|flip|set|turn|put)\s+(?:yourself\s+|it\s+|mode\s+|back\s+|from\s+drive\s+)?(?:to\s+(?:the\s+)?|on\s+|into\s+(?:the\s+)?)?guide(?:\s+mode)?|enable\s+guide(?:\s+mode)?|back\s+to\s+guide(?:\s+mode)?|guide\s+mode|use\s+guide|just\s+guide\s+me|only\s+show\s+me|don'?t\s+click)\b/gi;

// Explicit execution requests that always require Drive mode (including canvas manipulation!)
const DRIVE_INTENT_RE =
  /\b((?:open|launch|pull up|bring up) (?:a |an |the |up |this |that )?(?:(?:\w+\s+){0,5})?(?:new (?:browser )?tab|youtube|google|github|docs|gmail|whatsapp|chatgpt|gemini|reddit|twitter|excalidraw|excali draw|tldraw|miro|photopea|threejs|draw\.io|diagrams\.net|mermaid|dillinger|stackedit|codepen|jsfiddle|regex101|website|site|link|page|video|chat|image|picture|photo|pic|thumbnail|result|item|card|file|pdf|doc|document|untitled|maze|editor|it)\b|in a new (?:browser )?tab\b|go to|navigate to|visit |click (?:on |the )?|double[- ]click|type |enter |fill (?:in|out)|paste |copy |write (?:the |a |some |notes|code)|compile|run (?:it|the|this)|submit |send (?:a |the )?(?:message|email|mail|prompt)|search (?:for|up)?\s|play (?:the |a |this )?(?:video|song|music)|pause (?:the )?(?:video|song|music)|mute |unmute |scroll (?:up|down|left|right)|zoom (?:in|out|reset)|split (?:the )?(?:screen|clip)|close (?:the )?tab|switch (?:to )?tab|reload |go back|go forward|move (?:the |this |that |it |up|down|left|right)?|drag (?:the |this |that |it )?|remove |delete |erase |clear (?:the )?(?:canvas|box|circle|shape|text|input)|resize |shrink |enlarge |rotate |scale |extrude |render |crop |trim |cut (?:the |this )|merge (?:the |cells?)|format (?:the |cell|row|column|paragraph)|bold |italicize |underline |filter |sort |export |publish |save |reorder |recolor |apply (?:a |the )?(?:filter|effect|transition|blur)|add (?:a |the )?(?:layer|slide|row|column|caption|transition|mesh)|fix (?:the )?typo|indent |comment out|refactor |align |reposition |shift |pull |push |put |drop |undo\b|redo\b|duplicate |rename |edit |replace |connect |generate (?:a |an |the )?(?:image|photo|picture|painting|art|diagram|flowchart|svg|logo)|create (?:a |an |the |\d+ |two |three |four |five |six )?(?:box|boxes|diagram|flowchart|chart|tree|mind ?map|graph|shape|shapes|table|sketch|drawing|image|photo|picture|circle|ellipse|diamond|layer|slide|scene|mesh)|place (?:a |an |the |\d+ |two |three |four |five |six )?(?:box|boxes|shape|shapes|arrow|arrows|label|labels|text|circle|ellipse|diamond)|make (?:a |an |the )?(?:diagram|flowchart|chart|tree|mind ?map|drawing|sketch|image|photo|box|boxes|circle|ellipse|diamond)|draw\b.{0,160}\b(?:excalidraw|canvas|paint|tldraw|miro|sketch|diagram|flowchart|chart|tree|mind ?map|box|boxes|arrow|arrows|circle|ellipse|diamond|shape|shapes|line|stroke|figure|picture|photo|image|logo|painting))/i;

// Explaining an icon/button/tool, locating text/UI, or guiding through a maze/image/video -> Guide mode
const GUIDE_QUESTION_OR_LOCATE_RE =
  /\b(point out|point to|point at|where(?:'s| is| are)\b|locate\b|show me where|highlight\b|underline\b|mark (?:where|it|this|that|the)\b|mark\b.{0,40}\bfor me\b|draw a (?:box|circle|ring|border|arrow) (?:around|on|at)\b|put a (?:box|circle|ring|arrow|marker) (?:around|on|at)\b|find where|is written|written (?:on|in) (?:this |the )?page|what does (?:the |this |that )?.+?\bdo\b|what is (?:the |this |that )?(?:purpose|use|function) of|what(?:'s| is) (?:the |this |that )?.+?\b(?:button|icon|tool|option|menu|feature|toggle|tab|setting|switch|bar)\b|explain (?:the |this |that |what )?.+?\b(?:button|icon|tool|option|menu|feature|toggle|tab|setting|does|it)\b|give me a guide\b|guide me\b|guide through\b|guide for (?:this|that|the)\b|show me the guide\b|help me through\b|walk me through\b|teach me\b|show me how\b|(?:solve|trace|path|arrows?|guide|show)\b.{0,24}\bmaze\b|\bmaze\b.{0,24}\b(?:solution|path|arrows?|guide)\b|solve (?:this|that|it)\b|solution path\b|trace the path\b|directional arrows?\b)|(?:^\s*(?:please\s+|can you\s+|just\s+)?circle\s+(?:the|this|that|where|it)\b|\b(?:and|then|please)\s+circle\s+(?:the|this|that|where|it)\b)/i;

// Drawing a maze path overlay is a Guide overlay (unlike drawing boxes/flowcharts on Excalidraw!)
const MAZE_GUIDE_RE =
  /\b((?:solve|trace|path|arrows?|guide|show)\b.{0,24}\bmaze\b|\bmaze\b.{0,24}\b(?:solution|path|arrows?|guide)\b|solve (?:this|that|it)\b|solution path\b|trace the path\b|give me a guide\b|guide me\b|guide through\b)/i;

const PURE_MODE_SWITCH_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:(?:switch|change|go|flip|set|turn|put)\s+(?:yourself\s+|it\s+|mode\s+|back\s+)?(?:from\s+(?:guide|drive)(?:\s+mode)?\s+)?(?:to\s+(?:the\s+)?|on\s+|into\s+(?:the\s+)?)?|enable\s+|use\s+|back\s+to\s+)?(drive|guide)(?:\s+mode)?(?:\s+(?:please|now|mode|thanks|thank\s+you))?$/i;

function lastMatchEnd(re: RegExp, text: string): number {
  re.lastIndex = 0;
  let lastEnd = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    lastEnd = m.index + m[0].length;
    if (m[0].length === 0) break;
  }
  return lastEnd;
}

function matchExplicitModeOverride(text: string): AgentMode | null {
  const driveEnd = lastMatchEnd(FORCE_DRIVE_RE, text);
  const guideEnd = lastMatchEnd(FORCE_GUIDE_RE, text);
  if (driveEnd === -1 && guideEnd === -1) return null;
  return guideEnd > driveEnd ? 'guide' : 'drive';
}

/**
 * Detects standalone mode-switch commands with no follow-up task, e.g.:
 *   "switch to guide", "switch from drive to guide", "drive mode", "enable guide mode"
 * Returns null if the prompt also asks to execute an action ("switch to drive and open YouTube").
 */
export function resolvePureModeSwitchIntent(prompt: string): AgentMode | null {
  const clean = prompt
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/[.!?,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  const m = PURE_MODE_SWITCH_RE.exec(clean);
  if (!m?.[1]) return null;
  return m[1].toLowerCase() === 'guide' ? 'guide' : 'drive';
}

const CODING_SOLVE_RE =
  /\b(leetcode|neetcode|hackerrank|codeforces|geeksforgeeks|codewars|atcoder|codechef|coding\s+problem|algorithm(?:ic)?\s+problem|dsa\s+problem|(?:easy|medium|hard)\s+(?:leetcode\s+)?problem|solve\s+(?:this|the)\s+(?:coding|algorithm|leetcode|dp|graph|tree|medium|hard|easy)\s+problem|solve\s+(?:this|the)\s+problem\s+in\s+(?:python|python3|c\+\+|cpp|java|javascript|typescript|go|rust|c#|kotlin|swift))\b/i;

/**
 * Classifies a single atomic step as Drive vs Guide.
 * Returns null for neutral/ambiguous steps so the current mode is preserved.
 */
export function inferStepMode(stepText: string, contextUrl?: string): AgentMode | null {
  const clean = stepText.replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  // Explicit mode switches / "No you do it" always take top priority (and respect "from X to Y" order!)
  const explicit = matchExplicitModeOverride(clean);
  if (explicit) return explicit;

  // Coding/LeetCode "solve this" / "solve this problem" must ALWAYS execute in Drive mode (never Guide!)
  if (
    !/\b(maze|labyrinth)\b/i.test(clean) &&
    (CODING_SOLVE_RE.test(clean) ||
      (isCodingProblemUrl(contextUrl) && /\bsolve\b/i.test(clean) && !/\bexplain|walk me through|teach me|guide me\b/i.test(clean)))
  ) {
    return 'drive';
  }

  const wantsDrive = DRIVE_INTENT_RE.test(clean);
  const wantsGuide = GUIDE_QUESTION_OR_LOCATE_RE.test(clean);
  const isExplicitActionStart =
    /^\s*(?:please\s+|just\s+|now\s+)?(?:open|go to|navigate to|visit|search (?:for|up)|switch to|close|reload|move|drag|remove|delete|erase|resize|rotate|undo|redo|duplicate|rename|edit|replace|click|type|paste|copy|scroll|zoom)\b/i.test(
      clean
    ) ||
    /\bin a new (?:browser )?tab\b/i.test(clean);

  // Explicit execution/manipulation steps ALWAYS run in Drive (even if "maze" or "circle" appears as the object!)
  if (isExplicitActionStart) {
    return 'drive';
  }

  // Diagram / box / flowchart / arrow drawing on a canvas is Drive (NOT a Guide overlay),
  // unless the step specifically asks to trace/solve/guide through a maze.
  if (
    !MAZE_GUIDE_RE.test(clean) &&
    /\b(draw|create|place|make|generate)\b.{0,120}\b(box|boxes|diagram|flowchart|chart|tree|mind ?map|arrow|arrows|shape|shapes|circle|ellipse|diamond|excalidraw|canvas|svg|image|photo|picture|painting|logo)\b/i.test(
      clean
    )
  ) {
    return 'drive';
  }

  // Questions / locate / explain / guide-through / maze overlay -> Guide
  if (wantsGuide) {
    return 'guide';
  }

  if (wantsDrive) {
    return 'drive';
  }

  return null;
}

/**
 * Automatically selects the STARTING mode (Drive vs Guide) from the user's request.
 * For compound multi-step requests (e.g. "Open Google Docs, open the first doc, and solve the maze"),
 * uses the FIRST actionable step's mode so later Guide steps never block earlier Drive steps.
 * VECTRA then switches dynamically between Drive <-> Guide on each step during execution.
 */
export function inferAgentModeFromPrompt(prompt: string, contextUrl?: string): AgentMode | null {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const explicit = matchExplicitModeOverride(clean);
  if (explicit) return explicit;

  const steps = decomposeGoalIntoSteps(clean);
  if (steps.length > 1) {
    for (const step of steps) {
      const m = inferStepMode(step, contextUrl);
      if (m !== null) return m;
    }
  }

  return inferStepMode(clean, contextUrl);
}
