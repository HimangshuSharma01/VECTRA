const ACTION_VERB_RE =
  /\b(?:click|press|tap|open|launch|pull\s+up|bring\s+up|go\s+to|navigate|visit|scroll|pan|type\s+["'\w]|fill\s+in|fill\s+out|select\s+the|submit|send\s+(?:the\s+|this\s+|an?\s+)?(?:email|mail|message|msg|dm|reply|file|photo|image|pdf)|attach|paste|upload|draw|solve|run\s+(?:the\s+|this\s+|my\s+)?(?:code|tests?|workflow|macro)|delete|remove|download|copy\s+(?:the\s+|this\s+)?image|split\s+(?:the\s+)?(?:screen|tab|clip)|zoom|play\s+|pause\s+|close\s+tab|switch\s+(?:the\s+)?tab|switch\s+(?:back\s+)?to|jump\s+to|focus\s+(?:the|on)|head\s+(?:back\s+)?to|bring\s+me\s+(?:back\s+)?to|take\s+me\s+(?:back\s+)?to|turn\s+(?:on|off)|enable\s+|disable\s+|highlight|point\s+to|guide\s+me|show\s+me\s+where|put\s+|move\s+|drag|bind\s+|map\s+|remember\s+|save\s+(?:what|the|this|my)|store\s+that|insert|create\s+a\s+new\s+tab|new\s+tab|reload|refresh|edit|trim|crop|cut\s+(?:the|this)|merge|format|bold|italic|underline|rename|replace|filter|sort|export|publish|duplicate|reorder|resize|recolor|render|extrude|rotate|add\s+(?:a\s+)?(?:layer|slide|row|column|caption|transition|mesh)|fix\s+typo|indent|comment\s+out|refactor|schedule\s+(?:a|the|this))\b/i;

const CONVERSATIONAL_START_RE =
  /^(?:(?:hey|hi|hello|yo|please|can\s+you|could\s+you|would\s+you|vectra|tell\s+me)\s+)*(?:what(?:\s+is|'s|\s+are|\s+was|\s+were|\s+does|\s+percentage|\s+percent|\s+kind)?|who(?:\s+is|'s|\s+are|\s+was)?|when(?:\s+is|\s+was|\s+did)?|why(?:\s+is|\s+does|\s+did|\s+are|\s+can't|\s+won't)?|how\s+(?:does|do|did|is|are|can|could|should|would|much|many|long|often|to|come)|does\s+this|do\s+these|do\s+i\s+have|is\s+this|is\s+there|are\s+these|are\s+there|can\s+this|which\s+(?:video|one|module|part|topic|chapter|section|option|model|language|tab)|explain|compare|contrast|define|meaning\s+of|difference\s+between|pros\s+and\s+cons|summarize|summary\s+of|tl;?dr|teach\s+me|help\s+me\s+understand|give\s+me\s+(?:an?\s+)?(?:idea|ideas|example|examples|explanation|overview|breakdown|list|roadmap|notes|summary)|write\s+(?:me\s+)?(?:an?\s+)?(?:essay|poem|story|letter|caption|bio|explanation|summary|answer|script|speech)|draft\s+(?:an?\s+)?(?:email|reply|message|post|essay|letter)|review\s+this|analyze\s+this|analyse\s+this|check\s+if\s+this|percentage\s+of)\b/i;

const EXPLICIT_PAGE_MUTATION_RE =
  /\b(?:on\s+(?:this|the)\s+(?:page|canvas|site|screen|tab|excalidraw)|in\s+(?:the\s+)?(?:text\s*box|input|editor|compose|gmail|whatsapp|docs?)|into\s+(?:a|the)\s+(?:text\s*box|input|email|compose|editor))\b/i;

const ATTACHMENT_SEND_RE =
  /\b(?:send|attach|upload|paste|drop|put|insert)\b/i;

/**
 * Distinguishes general chatbot / page-Q&A prompts ("does this playlist cover my ML syllabus?",
 * "what is backpropagation?", "explain this PDF") from browser automation tasks ("click Submit",
 * "open YouTube and play music", "draw a flowchart on Excalidraw").
 */
export function isConversationalQuery(
  prompt: string,
  opts?: { hasAttachments?: boolean }
): boolean {
  const clean = prompt.trim().replace(/\s+/g, ' ');
  if (!clean) return false;

  // Never hijack explicit skill/workflow invocations that include action verbs
  if (opts?.hasAttachments && ATTACHMENT_SEND_RE.test(clean)) return false;
  if (EXPLICIT_PAGE_MUTATION_RE.test(clean) && ACTION_VERB_RE.test(clean)) return false;

  // Explicit browser/DOM mutation commands stay in Drive/Guide agent loop
  if (ACTION_VERB_RE.test(clean)) {
    // Allow natural questions asking ABOUT a feature/concept without ordering a click
    // e.g. "How does open source work?" or "What is a copy constructor?" or "Why did it delete?"
    const pureConceptualQuestion =
      /^(?:why\s+did\s+you|what\s+did\s+you|how\s+come|what|who|when|why|how\s+(?:does|do|did|is|are|much|many)|does\s+this|do\s+i\s+have|is\s+this|is\s+there|are\s+there|explain|define|compare|difference\s+between)\b/i.test(
        clean
      ) &&
      !/\b(?:and\s+)?(?:please\s+)?(?:click\s+(?!that|it\b)|open\s+a\s+new\s+tab|send\s+(?:it|the|this)|attach|paste|upload|draw|solve)\b/i.test(
        clean
      ) &&
      !/^(?:why\s+did\s+you|what\s+did\s+you)\b/i.test(clean)
        ? !/\b(?:and\s+then|now\s+click|go\s+ahead\s+and)\b/i.test(clean)
        : /^(?:why\s+did\s+you|what\s+did\s+you|how\s+come)\b/i.test(clean);
    if (!pureConceptualQuestion) return false;
  }

  if (CONVERSATIONAL_START_RE.test(clean)) return true;

  // Standalone questions ending with '?' with no action verbs
  if (clean.endsWith('?') && clean.length >= 6) return true;

  // Attached file + descriptive question (e.g., "what is this?", "explain this")
  if (opts?.hasAttachments && /\b(?:what|explain|read|summarize|identify|describe|help)\b/i.test(clean)) {
    return true;
  }

  return false;
}
