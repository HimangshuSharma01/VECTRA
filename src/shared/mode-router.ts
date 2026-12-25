import { decomposeGoalIntoSteps } from './planner';
import type { AgentMode } from './types';

// Explicit user overrides to force Drive or Guide immediately
const FORCE_DRIVE_RE =
  /\b(switch to drive|drive mode|use drive|no,?\s+you do it|you do it|do it for me|just do it|take control|do it yourself|do that for me|move it yourself)\b/i;
const FORCE_GUIDE_RE =
  /\b(switch to guide|guide mode|use guide|just guide me|only show me|don'?t click)\b/i;

// Explicit execution requests that always require Drive mode (including canvas manipulation!)
const DRIVE_INTENT_RE =
  /\b(open (?:a |an |the |up |this |that )?(?:(?:\w+\s+){0,5})?(?:new (?:browser )?tab|youtube|google|github|docs|gmail|whatsapp|chatgpt|gemini|reddit|twitter|website|site|link|page|video|chat|image|picture|photo|pic|thumbnail|result|item|card|file|pdf|doc|document|untitled|maze|it)\b|in a new (?:browser )?tab\b|go to|navigate to|visit |click (?:on |the )?|double[- ]click|type |enter |fill (?:in|out)|paste |copy |write (?:the |a |some |notes|code)|compile|run (?:it|the|this)|submit |send (?:a |the )?(?:message|email|mail|prompt)|search (?:for|up)?\s|play (?:the |a |this )?(?:video|song|music)|pause (?:the )?(?:video|song|music)|mute |unmute |scroll (?:up|down|left|right)|zoom (?:in|out|reset)|split (?:the )?screen|close (?:the )?tab|switch (?:to )?tab|reload |go back|go forward|move (?:the |this |that |it |up|down|left|right)?|drag (?:the |this |that |it )?|remove |delete |erase |clear (?:the )?(?:canvas|box|circle|shape|text|input)|resize |shrink |enlarge |rotate |align |reposition |shift |pull |push |put |drop |undo\b|redo\b|duplicate |rename |edit |replace |connect |generate (?:a |an |the )?(?:image|photo|picture|painting|art|diagram|flowchart|svg|logo)|create (?:a |an |the |\d+ |two |three |four |five |six )?(?:box|boxes|diagram|flowchart|chart|tree|mind ?map|graph|shape|shapes|table|sketch|drawing|image|photo|picture|circle|ellipse|diamond)|place (?:a |an |the |\d+ |two |three |four |five |six )?(?:box|boxes|shape|shapes|arrow|arrows|label|labels|text|circle|ellipse|diamond)|make (?:a |an |the )?(?:diagram|flowchart|chart|tree|mind ?map|drawing|sketch|image|photo|box|boxes|circle|ellipse|diamond)|draw\b.{0,160}\b(?:excalidraw|canvas|paint|tldraw|miro|sketch|diagram|flowchart|chart|tree|mind ?map|box|boxes|arrow|arrows|circle|ellipse|diamond|shape|shapes|line|stroke|figure|picture|photo|image|logo|painting))/i;

// Explaining an icon/button/tool, locating text/UI, or guiding through a maze/image -> Guide mode
// Note:
// - Bare "maze" alone must NOT force Guide mode (e.g. "open an image of a maze" -> Drive).
// - Noun "circle" (e.g. "move the circle", "remove the other circle", "delete the circle") must NOT force Guide mode!
//   Only VERB "circle" (e.g. "circle the play button", "circle where India is") triggers Guide mode.
const GUIDE_QUESTION_OR_LOCATE_RE =
  /\b(point out|point to|where(?:'s| is| are)\b|locate\b|show me where|highlight\b|underline\b|mark where|find where|is written|written (?:on|in) (?:this |the )?page|what does (?:the |this |that )?.+?\bdo\b|what is (?:the |this |that )?(?:purpose|use|function) of|what(?:'s| is) (?:the |this |that )?.+?\b(?:button|icon|tool|option|menu|feature|toggle|tab|setting|switch|bar)\b|explain (?:the |this |that |what )?.+?\b(?:button|icon|tool|option|menu|feature|toggle|tab|setting|does|it)\b|give me a guide\b|guide me\b|guide through\b|guide for (?:this|that|the)\b|show me the guide\b|help me through\b|walk me through\b|teach me\b|show me how\b|(?:solve|trace|path|arrows?|guide|show)\b.{0,24}\bmaze\b|\bmaze\b.{0,24}\b(?:solution|path|arrows?|guide)\b|solve (?:this|that|it)\b|solution path\b|trace the path\b|directional arrows?\b)|(?:^\s*(?:please\s+|can you\s+|just\s+)?circle\s+(?:the|this|that|where|it)\b|\b(?:and|then|please)\s+circle\s+(?:the|this|that|where|it)\b)/i;

// Drawing a maze path overlay is a Guide overlay (unlike drawing boxes/flowcharts on Excalidraw!)
const MAZE_GUIDE_RE =
  /\b((?:solve|trace|path|arrows?|guide|show)\b.{0,24}\bmaze\b|\bmaze\b.{0,24}\b(?:solution|path|arrows?|guide)\b|solve (?:this|that|it)\b|solution path\b|trace the path\b|give me a guide\b|guide me\b|guide through\b)/i;

/**
 * Classifies a single atomic step as Drive vs Guide.
 * Returns null for neutral/ambiguous steps so the current mode is preserved.
 */
export function inferStepMode(stepText: string): AgentMode | null {
  const clean = stepText.replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  // Explicit mode switches / "No you do it" always take top priority
  if (FORCE_DRIVE_RE.test(clean)) return 'drive';
  if (FORCE_GUIDE_RE.test(clean)) return 'guide';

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
export function inferAgentModeFromPrompt(prompt: string): AgentMode | null {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  if (FORCE_DRIVE_RE.test(clean)) return 'drive';
  if (FORCE_GUIDE_RE.test(clean)) return 'guide';

  const steps = decomposeGoalIntoSteps(clean);
  if (steps.length > 1) {
    for (const step of steps) {
      const m = inferStepMode(step);
      if (m !== null) return m;
    }
  }

  return inferStepMode(clean);
}
