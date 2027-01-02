import {
  isDirectMazeSolveRequest,
  isDocsDocumentZoomIntent,
  isGoogleDocsUrl,
} from '../../shared/docs-helpers';
import { isCanvasClearIntent, isExcalidrawUrl } from '../../shared/excalidraw';

export type InstantFastPath =
  | { kind: 'excalidraw_clear' }
  | { kind: 'docs_zoom'; direction: 'in' | 'out' | 'reset' | 'fit' | 'selection'; resetBrowserZoom: boolean }
  | { kind: 'map_zoom'; direction: 'in' | 'out' }
  | { kind: 'clear_annotations' }
  | { kind: 'solve_maze' }
  | { kind: 'video_fullscreen'; key: 'f' | 'Escape' };

const MAP_HOST_RE = /(?:^|\.)google\.[a-z.]+\/maps|maps\.google\.|openstreetmap\.org/i;
const MAP_ZOOM_RE =
  /\b(zoom\s+(?:in|out)|(?:plus|\+)\s*(?:\(\+\)\s*)?zoom|(?:minus|-)\s*(?:\(-\)\s*)?zoom)\b/i;
const MAP_ZOOM_OUT_RE = /\b(zoom\s+out|minus|\(-\))\b/i;

const CLEAR_ANNOTATIONS_RE =
  /^(?:please\s+|can\s+you\s+|could\s+you\s+|just\s+|now\s+)?(?:clear|remove|erase|hide|wipe)\s+(?:the\s+|all\s+|my\s+)?(?:screen|guides?|annotations?|highlights?|arrows?|overlays?|markings?)(?:\s+(?:please|now|for\s+me))?[.!?]*$/i;

const ENTER_FULLSCREEN_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:open|put|make|play|watch|switch|go|enter|turn\s+on|view)\s+(?:this\s+|the\s+|my\s+)?(?:youtube\s+|yt\s+)?(?:video|stream|player|it)?\s*(?:in(?:to)?|to|on)?\s*(?:a\s+)?full\s*screen(?:\s+mode)?[.!?]*$|^full\s*screen(?:\s+(?:mode|please|this\s+video|video|it))?[.!?]*$/i;

const EXIT_FULLSCREEN_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:exit|leave|close|turn\s+off|stop|quit)\s+(?:the\s+)?full\s*screen(?:\s+mode)?[.!?]*$|^un[\s-]?full\s*screen[.!?]*$/i;

export function isMapUrl(url: string | undefined | null): boolean {
  return Boolean(url && MAP_HOST_RE.test(url));
}

/**
 * Pure 0-token site fast-path classifier shared by AgentOrchestrator and tests.
 * Isolates site-specific routing rules (Excalidraw, Docs, Maps, YouTube fullscreen, guides)
 * so edits for one site cannot silently interfere with another.
 */
export function matchInstantFastPath(
  url: string | undefined | null,
  prompt: string,
  opts?: { tabAllowed?: boolean }
): InstantFastPath | null {
  const tabAllowed = opts?.tabAllowed !== false;
  const trimmed = prompt.trim();
  if (!trimmed) return null;

  if (tabAllowed && isExcalidrawUrl(url ?? '') && isCanvasClearIntent(trimmed)) {
    return { kind: 'excalidraw_clear' };
  }

  if (tabAllowed && isGoogleDocsUrl(url ?? '')) {
    const docsZoomReq = isDocsDocumentZoomIntent(trimmed);
    if (docsZoomReq) {
      return {
        kind: 'docs_zoom',
        direction: docsZoomReq.direction,
        resetBrowserZoom: Boolean(docsZoomReq.resetBrowserZoom),
      };
    }
  }

  if (tabAllowed && isMapUrl(url) && MAP_ZOOM_RE.test(trimmed)) {
    return {
      kind: 'map_zoom',
      direction: MAP_ZOOM_OUT_RE.test(trimmed) ? 'out' : 'in',
    };
  }

  if (CLEAR_ANNOTATIONS_RE.test(trimmed)) {
    return { kind: 'clear_annotations' };
  }

  if (
    tabAllowed &&
    isDirectMazeSolveRequest(trimmed, { isDrawingCanvas: isExcalidrawUrl(url ?? '') })
  ) {
    return { kind: 'solve_maze' };
  }

  if (tabAllowed) {
    if (ENTER_FULLSCREEN_RE.test(trimmed)) {
      return { kind: 'video_fullscreen', key: 'f' };
    }
    if (EXIT_FULLSCREEN_RE.test(trimmed)) {
      return { kind: 'video_fullscreen', key: 'Escape' };
    }
  }

  return null;
}
