import {
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  findBestMove,
  indexToSquare,
  parseFen,
  squareToIndex,
  toFen,
  type PromoChar,
  type SearchResult,
} from '../../shared/chess-engine';
import { visualGuide } from '../cursor';

export type ChessSiteKind = 'lichess' | 'chesscom' | 'generic' | 'none';

export interface ChessBoardState {
  hasBoard: boolean;
  site: ChessSiteKind;
  fairPlayAllowed: boolean;
  fairPlayReason?: string;
  fen: string | null;
  orientation: 'white' | 'black';
  sideToMove: 'w' | 'b';
  boardRect: { x: number; y: number; w: number; h: number } | null;
  boardEl: Element | null;
}

const UNICODE_PIECE_MAP: Record<string, string> = {
  '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♙': 'P',
  '♚': 'k', '♛': 'q', '♜': 'r', '♝': 'b', '♞': 'n', '♟': 'p',
};

function squareCenter(
  rect: { x: number; y: number; w: number; h: number },
  sq: string,
  orientation: 'white' | 'black'
): { x: number; y: number } {
  const f = sq.charCodeAt(0) - 97; // 0..7
  const r = sq.charCodeAt(1) - 49; // 0..7 (0=rank1, 7=rank8)
  const col = orientation === 'white' ? f : 7 - f;
  const row = orientation === 'white' ? 7 - r : r;
  const cellW = rect.w / 8;
  const cellH = rect.h / 8;
  return {
    x: rect.x + (col + 0.5) * cellW,
    y: rect.y + (row + 0.5) * cellH,
  };
}

function buildFenFromGrid(
  grid: string[], // length 64, 0=a8..63=h1, '' or piece char 'P','k', etc.
  sideToMove: 'w' | 'b',
  explicitEp = '-'
): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let line = '';
    for (let f = 0; f < 8; f++) {
      const ch = grid[r * 8 + f] || '';
      if (!ch) empty++;
      else {
        if (empty > 0) {
          line += String(empty);
          empty = 0;
        }
        line += ch;
      }
    }
    if (empty > 0) line += String(empty);
    rows.push(line);
  }
  let cr = '';
  if (grid[60] === 'K') {
    if (grid[63] === 'R') cr += 'K';
    if (grid[56] === 'R') cr += 'Q';
  }
  if (grid[4] === 'k') {
    if (grid[7] === 'r') cr += 'k';
    if (grid[0] === 'r') cr += 'q';
  }
  return `${rows.join('/')} ${sideToMove} ${cr || '-'} ${explicitEp} 0 1`;
}

function checkLichessFairPlay(): { allowed: boolean; reason?: string } {
  const p = location.pathname.toLowerCase();
  if (/^\/(?:training|analysis|study|editor|practice|learn|streak|storm|racer)/.test(p)) {
    return { allowed: true };
  }
  const bodyText = (document.body?.innerText || '').slice(0, 2500);
  if (/\b(?:stockfish(?:\s+level)?|ai\s+level|play\s+with\s+the\s+computer|lichess\s+ai)\b/i.test(bodyText)) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason:
      'Fair-play safeguard: VECTRA does not auto-play live games against human opponents on lichess.org. Use Analysis, Puzzles, Practice, Study, or Play with the computer instead.',
  };
}

function checkChessComFairPlay(): { allowed: boolean; reason?: string } {
  const p = location.pathname.toLowerCase();
  if (/^\/(?:play\/computer|puzzles|analysis|practice|classroom|solo-chess|lessons|drills|explorer)/.test(p)) {
    return { allowed: true };
  }
  if (document.querySelector('[data-cy*="bot"], .bot-selection, .coach-widget, .analysis-view')) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason:
      'Fair-play safeguard: VECTRA does not auto-play live games against human opponents on chess.com. Use Play vs Bots/Computer, Puzzles, Analysis, or Practice instead.',
  };
}

function readLichessBoard(): ChessBoardState | null {
  const board = document.querySelector('cg-board');
  if (!board) return null;
  const r = board.getBoundingClientRect();
  if (r.width < 120 || r.height < 120) return null;
  const wrap = board.closest('.cg-wrap');
  const orientation: 'white' | 'black' = wrap?.classList.contains('orientation-black') ? 'black' : 'white';
  const grid = new Array<string>(64).fill('');
  const cellW = r.width / 8;
  const cellH = r.height / 8;

  const lastMoveSqs: Array<{ idx: number; piece: string }> = [];
  const lastMoveEls = Array.from(board.querySelectorAll('square.last-move'));
  const lastMoveCoords = new Set<string>();
  for (const sqEl of lastMoveEls) {
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec((sqEl as HTMLElement).style.transform || '');
    if (!m) continue;
    const col = Math.round(parseFloat(m[1]!) / cellW);
    const row = Math.round(parseFloat(m[2]!) / cellH);
    if (col >= 0 && col < 8 && row >= 0 && row < 8) {
      lastMoveCoords.add(`${col},${row}`);
    }
  }

  for (const pEl of Array.from(board.querySelectorAll('piece'))) {
    const cls = pEl.className || '';
    if (/\bghost\b|\banim\b/.test(cls)) continue;
    const color = /\bwhite\b/.test(cls) ? 'w' : /\bblack\b/.test(cls) ? 'b' : '';
    const role = /\bking\b/.test(cls)
      ? 'k'
      : /\bqueen\b/.test(cls)
        ? 'q'
        : /\brook\b/.test(cls)
          ? 'r'
          : /\bbishop\b/.test(cls)
            ? 'b'
            : /\bknight\b/.test(cls)
              ? 'n'
              : /\bpawn\b/.test(cls)
                ? 'p'
                : '';
    if (!color || !role) continue;
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec((pEl as HTMLElement).style.transform || '');
    if (!m) continue;
    const col = Math.round(parseFloat(m[1]!) / cellW);
    const row = Math.round(parseFloat(m[2]!) / cellH);
    if (col < 0 || col > 7 || row < 0 || row > 7) continue;
    const f = orientation === 'white' ? col : 7 - col;
    const rankFromTop = orientation === 'white' ? row : 7 - row;
    const idx = rankFromTop * 8 + f;
    const ch = color === 'w' ? role.toUpperCase() : role;
    grid[idx] = ch;
    if (lastMoveCoords.has(`${col},${row}`)) {
      lastMoveSqs.push({ idx, piece: ch });
    }
  }

  let sideToMove: 'w' | 'b' = 'w';
  if (lastMoveSqs.length > 0) {
    // The color currently sitting on a last-move square just moved -> opposite side is to move!
    const movedColor = lastMoveSqs[0]!.piece === lastMoveSqs[0]!.piece.toUpperCase() ? 'w' : 'b';
    sideToMove = movedColor === 'w' ? 'b' : 'w';
  } else {
    const activeClock = document.querySelector('.rclock.running');
    if (activeClock) {
      sideToMove = activeClock.classList.contains('rclock-white') ? 'w' : 'b';
    }
  }

  const fp = checkLichessFairPlay();
  return {
    hasBoard: true,
    site: 'lichess',
    fairPlayAllowed: fp.allowed,
    fairPlayReason: fp.reason,
    fen: buildFenFromGrid(grid, sideToMove),
    orientation,
    sideToMove,
    boardRect: { x: r.left, y: r.top, w: r.width, h: r.height },
    boardEl: board,
  };
}

function readChessComBoard(): ChessBoardState | null {
  const board = document.querySelector('wc-chess-board, chess-board');
  if (!board) return null;
  const r = board.getBoundingClientRect();
  if (r.width < 120 || r.height < 120) return null;
  const orientation: 'white' | 'black' = board.classList.contains('flipped') ? 'black' : 'white';
  const grid = new Array<string>(64).fill('');

  const hlSquares = new Set<string>();
  for (const hl of Array.from(board.querySelectorAll('.highlight'))) {
    const m = /square-(\d)(\d)/.exec(hl.className || '');
    if (m) hlSquares.add(`${m[1]}${m[2]}`);
  }

  let movedColor: 'w' | 'b' | null = null;
  for (const pEl of Array.from(board.querySelectorAll('.piece'))) {
    const cls = pEl.className || '';
    const pm = /\b([wb])([pnbrqk])\b/.exec(cls);
    const sm = /\bsquare-(\d)(\d)\b/.exec(cls);
    if (!pm || !sm) continue;
    const f = parseInt(sm[1]!, 10) - 1; // 0..7
    const rank = parseInt(sm[2]!, 10) - 1; // 0..7
    if (f < 0 || f > 7 || rank < 0 || rank > 7) continue;
    const idx = (7 - rank) * 8 + f;
    const ch = pm[1] === 'w' ? pm[2]!.toUpperCase() : pm[2]!;
    grid[idx] = ch;
    if (hlSquares.has(`${sm[1]}${sm[2]}`)) {
      movedColor = pm[1] as 'w' | 'b';
    }
  }

  let sideToMove: 'w' | 'b' = 'w';
  if (movedColor) {
    sideToMove = movedColor === 'w' ? 'b' : 'w';
  } else {
    const turnClock = document.querySelector('.clock-player-turn');
    if (turnClock) {
      sideToMove = turnClock.classList.contains('clock-black') ? 'b' : 'w';
    }
  }

  const fp = checkChessComFairPlay();
  return {
    hasBoard: true,
    site: 'chesscom',
    fairPlayAllowed: fp.allowed,
    fairPlayReason: fp.reason,
    fen: buildFenFromGrid(grid, sideToMove),
    orientation,
    sideToMove,
    boardRect: { x: r.left, y: r.top, w: r.width, h: r.height },
    boardEl: board,
  };
}

function readGenericBoard(): ChessBoardState | null {
  // 1. Explicit data-fen attribute anywhere on a visible board element
  const fenEl = document.querySelector<HTMLElement>('[data-fen]');
  if (fenEl) {
    const rawFen = (fenEl.getAttribute('data-fen') || '').trim();
    const parsed = parseFen(rawFen);
    const r = fenEl.getBoundingClientRect();
    if (parsed && r.width >= 120 && r.height >= 120) {
      const orient: 'white' | 'black' = fenEl.getAttribute('data-orientation') === 'black' ? 'black' : 'white';
      return {
        hasBoard: true,
        site: 'generic',
        fairPlayAllowed: true,
        fen: toFen(parsed),
        orientation: orient,
        sideToMove: parsed.side === 1 ? 'w' : 'b',
        boardRect: { x: r.left, y: r.top, w: r.width, h: r.height },
        boardEl: fenEl,
      };
    }
  }

  // 2. Squares marked with data-square="a1".."h8"
  const sqEls = Array.from(document.querySelectorAll<HTMLElement>('[data-square]')).filter((el) =>
    /^[a-h][1-8]$/i.test((el.getAttribute('data-square') || '').trim())
  );
  if (sqEls.length < 64) return null;

  const grid = new Array<string>(64).fill('');
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let a1Rect: DOMRect | null = null;
  let h8Rect: DOMRect | null = null;

  for (const el of sqEls.slice(0, 64)) {
    const sq = el.getAttribute('data-square')!.trim().toLowerCase();
    const idx = squareToIndex(sq);
    if (idx < 0) continue;
    const r = el.getBoundingClientRect();
    if (r.left < minX) minX = r.left;
    if (r.top < minY) minY = r.top;
    if (r.right > maxX) maxX = r.right;
    if (r.bottom > maxY) maxY = r.bottom;
    if (sq === 'a1') a1Rect = r;
    if (sq === 'h8') h8Rect = r;

    const dp = (el.getAttribute('data-piece') || '').trim();
    if (/^[wb][PNBRQKpnbrqk]$/.test(dp)) {
      grid[idx] = dp[0] === 'w' ? dp[1]!.toUpperCase() : dp[1]!.toLowerCase();
    } else if (/^[PNBRQKpnbrqk]$/.test(dp)) {
      grid[idx] = dp;
    } else {
      const txt = (el.textContent || '').trim();
      if (txt && UNICODE_PIECE_MAP[txt]) {
        grid[idx] = UNICODE_PIECE_MAP[txt]!;
      }
    }
  }

  if (!(maxX - minX >= 120 && maxY - minY >= 120)) return null;
  const orientation: 'white' | 'black' =
    a1Rect && h8Rect && a1Rect.top < h8Rect.top ? 'black' : 'white';
  const boardContainer = sqEls[0]!.parentElement;
  const rawTurn = (boardContainer?.getAttribute('data-turn') || document.body?.getAttribute('data-turn') || 'w').toLowerCase();
  const sideToMove: 'w' | 'b' = rawTurn.startsWith('b') ? 'b' : 'w';

  return {
    hasBoard: true,
    site: 'generic',
    fairPlayAllowed: true,
    fen: buildFenFromGrid(grid, sideToMove),
    orientation,
    sideToMove,
    boardRect: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    boardEl: boardContainer,
  };
}

export function inspectChessBoard(): ChessBoardState {
  const host = location.hostname.toLowerCase();
  if (/(?:^|\.)lichess\.org$/i.test(host)) {
    const l = readLichessBoard();
    if (l) return l;
  }
  if (/(?:^|\.)chess\.com$/i.test(host)) {
    const c = readChessComBoard();
    if (c) return c;
  }
  const g = readGenericBoard();
  if (g) return g;
  return {
    hasBoard: false,
    site: 'none',
    fairPlayAllowed: false,
    fen: null,
    orientation: 'white',
    sideToMove: 'w',
    boardRect: null,
    boardEl: null,
  };
}

function dispatchBoardSquareClick(x: number, y: number, fallbackEl: Element | null): void {
  const target = (document.elementFromPoint(x, y) as Element | null) ?? fallbackEl;
  if (!target) return;
  const common = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: 1,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  };
  target.dispatchEvent(new PointerEvent('pointerdown', common));
  target.dispatchEvent(new MouseEvent('mousedown', common));
  target.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0 }));
  target.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0 }));
  target.dispatchEvent(new MouseEvent('click', { ...common, buttons: 0 }));
}

async function clickPromotionChoice(promo: PromoChar, sideToMove: 'w' | 'b', site: ChessSiteKind): Promise<void> {
  await new Promise((r) => setTimeout(r, 90));
  const colorCode = sideToMove === 'w' ? 'w' : 'b';
  const roleName = promo === 'q' ? 'queen' : promo === 'r' ? 'rook' : promo === 'b' ? 'bishop' : 'knight';
  const selectors =
    site === 'chesscom'
      ? [`.promotion-piece.${colorCode}${promo}`, `[data-cy="promotion-piece-${promo}"]`]
      : site === 'lichess'
        ? [`#promotion-choice piece.${roleName}`, `piece.${roleName}`]
        : [`[data-promo="${promo}"]`, `button[aria-label*="${roleName}" i]`];
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) {
      el.click();
      return;
    }
  }
}

export function drawChessHintArrow(board: ChessBoardState, move: SearchResult): void {
  if (!board.boardRect) return;
  const fromPt = squareCenter(board.boardRect, move.from, board.orientation);
  const toPt = squareCenter(board.boardRect, move.to, board.orientation);
  const evalTxt =
    move.mateIn !== null
      ? move.mateIn > 0
        ? `Mate in ${move.mateIn}`
        : `Mated in ${Math.abs(move.mateIn)}`
      : `${move.scoreCp >= 0 ? '+' : ''}${(move.scoreCp / 100).toFixed(2)}`;
  visualGuide.clearAnnotations();
  visualGuide.drawPath([fromPt, toPt], {
    label: `${move.san} (${evalTxt} · ${move.elapsedMs.toFixed(0)}ms)`,
    arrows: true,
  });
}

export interface ChessActionResult {
  ok: boolean;
  hasBoard: boolean;
  fairPlayBlocked?: boolean;
  fen?: string;
  move?: SearchResult;
  message: string;
}

export function computeHintOnBoard(opts?: { maxDepth?: number; timeBudgetMs?: number }): ChessActionResult {
  const board = inspectChessBoard();
  if (!board.hasBoard || !board.fen) {
    return { ok: false, hasBoard: false, message: 'No chessboard detected on this page.' };
  }
  if (!board.fairPlayAllowed) {
    return {
      ok: false,
      hasBoard: true,
      fairPlayBlocked: true,
      message: board.fairPlayReason || 'Fair-play safeguard active on this live game.',
    };
  }
  const best = findBestMove(board.fen, {
    maxDepth: opts?.maxDepth ?? 5,
    timeBudgetMs: opts?.timeBudgetMs ?? 180,
  });
  if (!best) {
    return { ok: false, hasBoard: true, fen: board.fen, message: 'No legal moves available (game may be over).' };
  }
  drawChessHintArrow(board, best);
  const evalTxt =
    best.mateIn !== null
      ? `M${best.mateIn}`
      : `${best.scoreCp >= 0 ? '+' : ''}${(best.scoreCp / 100).toFixed(2)}`;
  return {
    ok: true,
    hasBoard: true,
    fen: board.fen,
    move: best,
    message: `Best move: ${best.san} (${best.uci}) · eval ${evalTxt} · depth ${best.depth} · ${best.elapsedMs.toFixed(1)}ms${best.fromBook ? ' (book)' : ''}`,
  };
}

export async function playBestMoveOnBoard(opts?: {
  maxDepth?: number;
  timeBudgetMs?: number;
}): Promise<ChessActionResult> {
  const board = inspectChessBoard();
  if (!board.hasBoard || !board.fen || !board.boardRect) {
    return { ok: false, hasBoard: false, message: 'No chessboard detected on this page.' };
  }
  if (!board.fairPlayAllowed) {
    return {
      ok: false,
      hasBoard: true,
      fairPlayBlocked: true,
      message: board.fairPlayReason || 'Fair-play safeguard active on this live game.',
    };
  }

  const best = findBestMove(board.fen, {
    maxDepth: opts?.maxDepth ?? 5,
    timeBudgetMs: opts?.timeBudgetMs ?? 160,
  });
  if (!best) {
    return { ok: false, hasBoard: true, fen: board.fen, message: 'No legal moves available (checkmate, stalemate, or draw).' };
  }

  // Click exact source and destination squares (prefer [data-square] elements directly on generic boards)
  if (board.site === 'generic') {
    const srcEl = document.querySelector<HTMLElement>(`[data-square="${best.from}"]`);
    const dstEl = document.querySelector<HTMLElement>(`[data-square="${best.to}"]`);
    if (srcEl && dstEl) {
      srcEl.click();
      await new Promise((r) => setTimeout(r, 25));
      dstEl.click();
    } else {
      const fromPt = squareCenter(board.boardRect, best.from, board.orientation);
      const toPt = squareCenter(board.boardRect, best.to, board.orientation);
      dispatchBoardSquareClick(fromPt.x, fromPt.y, board.boardEl);
      await new Promise((r) => setTimeout(r, 30));
      dispatchBoardSquareClick(toPt.x, toPt.y, board.boardEl);
    }
  } else {
    const fromPt = squareCenter(board.boardRect, best.from, board.orientation);
    const toPt = squareCenter(board.boardRect, best.to, board.orientation);
    dispatchBoardSquareClick(fromPt.x, fromPt.y, board.boardEl);
    await new Promise((r) => setTimeout(r, 30));
    dispatchBoardSquareClick(toPt.x, toPt.y, board.boardEl);
  }

  if (best.promotion) {
    await clickPromotionChoice(best.promotion, board.sideToMove, board.site);
  }

  drawChessHintArrow(board, best);
  const evalTxt =
    best.mateIn !== null
      ? `M${best.mateIn}`
      : `${best.scoreCp >= 0 ? '+' : ''}${(best.scoreCp / 100).toFixed(2)}`;
  return {
    ok: true,
    hasBoard: true,
    fen: board.fen,
    move: best,
    message: `Played ${best.san} (${best.uci}) in ${best.elapsedMs.toFixed(1)}ms · eval ${evalTxt} · depth ${best.depth}${best.fromBook ? ' (book)' : ''}`,
  };
}

// Re-export FEN helper for unit tests
export { buildFenFromGrid, CASTLE_WK, CASTLE_WQ, CASTLE_BK, CASTLE_BQ, indexToSquare };
