// Zero-dependency, high-speed TypeScript chess engine (runs in ~10-150ms in browser or Node).
// Implements complete FIDE legal move generation (castling, en passant, promotions, check/mate/stalemate),
// PeSTO tapered piece-square evaluation, iterative deepening negamax alpha-beta, quiescence search,
// MVV-LVA + killer + history move ordering, 64K transposition table, and a compact opening book.
// Intended for chess puzzles, analysis boards, practice vs bots/computers, and local test boards.

export const PIECE_EMPTY = 0;
export const PIECE_PAWN = 1;
export const PIECE_KNIGHT = 2;
export const PIECE_BISHOP = 3;
export const PIECE_ROOK = 4;
export const PIECE_QUEEN = 5;
export const PIECE_KING = 6;

export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export type PromoChar = 'q' | 'r' | 'b' | 'n';

export interface ChessMove {
  from: number; // 0 = a8, 63 = h1
  to: number;
  piece: number; // signed (-6..6)
  captured: number; // signed (0 if none)
  promo: number; // unsigned 0 or 2..5
  flags: number; // 1 = ep, 2 = castle, 4 = double push
}

const FLAG_EP = 1;
const FLAG_CASTLE = 2;
const FLAG_DOUBLE_PUSH = 4;

export interface ChessState {
  board: Int8Array; // length 64, 0=a8..63=h1
  side: 1 | -1; // 1 = white, -1 = black
  castling: number;
  epSquare: number; // -1 or 0..63
  halfMove: number;
  fullMove: number;
  wKing: number;
  bKing: number;
  hashLo: number;
  hashHi: number;
}

export interface SearchResult {
  uci: string;
  san: string;
  from: string;
  to: string;
  promotion?: PromoChar;
  scoreCp: number; // from side-to-move perspective
  mateIn: number | null; // positive = winning mate in N moves, negative = losing
  depth: number;
  nodes: number;
  elapsedMs: number;
  fromBook: boolean;
  pv: string[];
}

export interface SearchOptions {
  maxDepth?: number;
  timeBudgetMs?: number;
  useBook?: boolean;
}

// ── Coordinates ─────────────────────────────────────────────────────────────

export function squareToIndex(sq: string): number {
  const s = sq.trim().toLowerCase();
  if (s.length !== 2) return -1;
  const f = s.charCodeAt(0) - 97;
  const r = s.charCodeAt(1) - 49;
  if (f < 0 || f > 7 || r < 0 || r > 7) return -1;
  return (7 - r) * 8 + f;
}

export function indexToSquare(idx: number): string {
  const f = idx & 7;
  const r = 7 - (idx >> 3);
  return String.fromCharCode(97 + f) + String.fromCharCode(49 + r);
}

function promoTypeToChar(p: number): PromoChar | undefined {
  if (p === PIECE_QUEEN) return 'q';
  if (p === PIECE_ROOK) return 'r';
  if (p === PIECE_BISHOP) return 'b';
  if (p === PIECE_KNIGHT) return 'n';
  return undefined;
}

function charToPromoType(ch: string | undefined): number {
  if (!ch) return 0;
  const c = ch.toLowerCase();
  if (c === 'q') return PIECE_QUEEN;
  if (c === 'r') return PIECE_ROOK;
  if (c === 'b') return PIECE_BISHOP;
  if (c === 'n') return PIECE_KNIGHT;
  return 0;
}

export function moveToUci(m: ChessMove): string {
  return indexToSquare(m.from) + indexToSquare(m.to) + (m.promo ? promoTypeToChar(m.promo) ?? '' : '');
}

// ── Deterministic Zobrist Hash (split into two 32-bit ints for zero BigInt GC) ──

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const rng = mulberry32(0x56454354);
const Z_PIECE_LO = new Int32Array(13 * 64);
const Z_PIECE_HI = new Int32Array(13 * 64);
for (let i = 0; i < 13 * 64; i++) {
  Z_PIECE_LO[i] = rng() | 0;
  Z_PIECE_HI[i] = rng() | 0;
}
const Z_SIDE_LO = rng() | 0;
const Z_SIDE_HI = rng() | 0;
const Z_CASTLE_LO = new Int32Array(16);
const Z_CASTLE_HI = new Int32Array(16);
for (let i = 0; i < 16; i++) {
  Z_CASTLE_LO[i] = rng() | 0;
  Z_CASTLE_HI[i] = rng() | 0;
}
const Z_EP_LO = new Int32Array(9); // file 0..7, 8 = none
const Z_EP_HI = new Int32Array(9);
for (let i = 0; i < 9; i++) {
  Z_EP_LO[i] = rng() | 0;
  Z_EP_HI[i] = rng() | 0;
}

function computeHash(s: ChessState): void {
  let lo = 0;
  let hi = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = s.board[sq]!;
    if (p !== 0) {
      const idx = (p + 6) * 64 + sq;
      lo ^= Z_PIECE_LO[idx]!;
      hi ^= Z_PIECE_HI[idx]!;
    }
  }
  if (s.side === -1) {
    lo ^= Z_SIDE_LO;
    hi ^= Z_SIDE_HI;
  }
  lo ^= Z_CASTLE_LO[s.castling]!;
  hi ^= Z_CASTLE_HI[s.castling]!;
  const epF = s.epSquare >= 0 ? s.epSquare & 7 : 8;
  lo ^= Z_EP_LO[epF]!;
  hi ^= Z_EP_HI[epF]!;
  s.hashLo = lo;
  s.hashHi = hi;
}

// ── FEN parse / serialize ───────────────────────────────────────────────────

const CHAR_TO_PIECE: Record<string, number> = {
  P: 1,
  N: 2,
  B: 3,
  R: 4,
  Q: 5,
  K: 6,
  p: -1,
  n: -2,
  b: -3,
  r: -4,
  q: -5,
  k: -6,
};

const PIECE_TO_CHAR = 'kqrbnp.PNBRQK';

export function parseFen(fen: string): ChessState | null {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const rows = parts[0]!.split('/');
  if (rows.length !== 8) return null;

  const board = new Int8Array(64);
  let wKing = -1;
  let bKing = -1;
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]!) {
      if (ch >= '1' && ch <= '8') {
        f += ch.charCodeAt(0) - 48;
      } else {
        const p = CHAR_TO_PIECE[ch];
        if (p === undefined || f > 7) return null;
        const sq = r * 8 + f;
        board[sq] = p;
        if (p === PIECE_KING) wKing = sq;
        if (p === -PIECE_KING) bKing = sq;
        f++;
      }
    }
    if (f !== 8) return null;
  }
  if (wKing === -1 || bKing === -1) return null;

  const side: 1 | -1 = parts[1] === 'b' ? -1 : 1;
  let castling = 0;
  const cr = parts[2] ?? '-';
  if (cr.includes('K')) castling |= CASTLE_WK;
  if (cr.includes('Q')) castling |= CASTLE_WQ;
  if (cr.includes('k')) castling |= CASTLE_BK;
  if (cr.includes('q')) castling |= CASTLE_BQ;

  const epStr = parts[3] ?? '-';
  const epSquare = epStr === '-' ? -1 : squareToIndex(epStr);
  const halfMove = Math.max(0, parseInt(parts[4] ?? '0', 10) || 0);
  const fullMove = Math.max(1, parseInt(parts[5] ?? '1', 10) || 1);

  const st: ChessState = {
    board,
    side,
    castling,
    epSquare,
    halfMove,
    fullMove,
    wKing,
    bKing,
    hashLo: 0,
    hashHi: 0,
  };
  computeHash(st);
  return st;
}

export function toFen(s: ChessState): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let empty = 0;
    let line = '';
    for (let f = 0; f < 8; f++) {
      const p = s.board[r * 8 + f]!;
      if (p === 0) empty++;
      else {
        if (empty > 0) {
          line += String(empty);
          empty = 0;
        }
        line += PIECE_TO_CHAR[p + 6]!;
      }
    }
    if (empty > 0) line += String(empty);
    rows.push(line);
  }
  let cr = '';
  if (s.castling & CASTLE_WK) cr += 'K';
  if (s.castling & CASTLE_WQ) cr += 'Q';
  if (s.castling & CASTLE_BK) cr += 'k';
  if (s.castling & CASTLE_BQ) cr += 'q';
  return `${rows.join('/')} ${s.side === 1 ? 'w' : 'b'} ${cr || '-'} ${
    s.epSquare >= 0 ? indexToSquare(s.epSquare) : '-'
  } ${s.halfMove} ${s.fullMove}`;
}

export function positionKey(s: ChessState): string {
  // Board + side + castling + ep (used for opening book lookup)
  return toFen(s).split(' ').slice(0, 4).join(' ');
}

// ── PeSTO Tapered Evaluation Tables (White perspective, index 0=a8..63=h1) ──

const MG_VALUE = [0, 82, 337, 365, 477, 1025, 0];
const EG_VALUE = [0, 94, 281, 297, 512, 936, 0];
const PHASE_INC = [0, 0, 1, 1, 2, 4, 0];

const MG_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0,
  98, 134, 61, 95, 68, 126, 34, -11,
  -6, 7, 26, 31, 65, 56, 25, -20,
  -14, 13, 6, 21, 23, 12, 17, -23,
  -27, -2, -5, 12, 17, 6, 10, -25,
  -26, -4, -4, -10, 3, 3, 33, -12,
  -35, -1, -20, -23, -15, 24, 38, -22,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const EG_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0,
  178, 173, 158, 134, 147, 132, 165, 187,
  94, 100, 85, 67, 56, 53, 82, 84,
  32, 24, 13, 5, -2, 4, 17, 17,
  13, 9, -3, -7, -7, -8, 3, -1,
  4, 7, -6, 1, 0, -5, -1, -8,
  13, 8, 8, 10, 13, 0, 2, -7,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const MG_KNIGHT = [
  -167, -89, -34, -49, 61, -97, -15, -107,
  -73, -41, 72, 36, 23, 62, 7, -17,
  -47, 60, 37, 65, 84, 129, 73, 44,
  -9, 17, 19, 53, 37, 69, 18, 22,
  -13, 4, 16, 13, 28, 19, 21, -8,
  -23, -9, 12, 10, 19, 17, 25, -16,
  -29, -53, -12, -3, -1, 18, -14, -19,
  -105, -21, -58, -33, -17, -28, -19, -23,
];
const EG_KNIGHT = [
  -58, -38, -13, -28, -31, -27, -63, -99,
  -25, -8, -25, -2, -9, -25, -24, -52,
  -24, -20, 10, 9, -1, -9, -19, -41,
  -17, 3, 22, 22, 22, 11, 8, -18,
  -18, -6, 16, 25, 16, 17, 4, -18,
  -23, -3, -1, 15, 10, -3, -20, -22,
  -42, -20, -10, -5, -2, -20, -23, -44,
  -29, -51, -23, -15, -22, -18, -50, -64,
];
const MG_BISHOP = [
  -29, 4, -82, -37, -25, -42, 7, -8,
  -26, 16, -18, -13, 30, 59, 18, -47,
  -16, 37, 43, 40, 35, 50, 37, -2,
  -4, 5, 19, 50, 37, 37, 7, -2,
  -6, 13, 13, 26, 34, 12, 10, 4,
  0, 15, 15, 15, 14, 27, 18, 10,
  4, 15, 16, 0, 7, 21, 33, 1,
  -33, -3, -14, -21, -13, -12, -39, -21,
];
const EG_BISHOP = [
  -14, -21, -11, -8, -7, -9, -17, -24,
  -8, -4, 7, -12, -3, -13, -4, -14,
  2, -8, 0, -1, -2, 6, 0, 4,
  -3, 9, 12, 9, 14, 10, 3, 2,
  -6, 3, 13, 19, 7, 10, -3, -9,
  -12, -3, 8, 10, 13, 3, -7, -15,
  -14, -18, -7, -1, 4, -9, -15, -27,
  -23, -9, -23, -5, -9, -16, -5, -17,
];
const MG_ROOK = [
  32, 42, 32, 51, 63, 9, 31, 43,
  27, 32, 58, 62, 80, 67, 26, 44,
  -5, 19, 26, 36, 17, 45, 61, 16,
  -24, -11, 7, 26, 24, 35, -8, -20,
  -36, -26, -12, -1, 9, -7, 6, -23,
  -45, -25, -16, -17, 3, 0, -5, -33,
  -44, -16, -20, -9, -1, 11, -6, -71,
  -19, -13, 1, 17, 16, 7, -37, -26,
];
const EG_ROOK = [
  13, 10, 18, 15, 12, 12, 8, 5,
  11, 13, 13, 11, -3, 3, 8, 3,
  7, 7, 7, 5, 4, -3, -5, -3,
  4, 3, 13, 1, 2, 1, -1, 2,
  3, 5, 8, 4, -5, -6, -8, -11,
  -4, 0, -5, -1, -7, -12, -8, -16,
  -6, -6, 0, 2, -9, -9, -11, -3,
  -9, 2, 3, -1, -5, -13, 4, -20,
];
const MG_QUEEN = [
  -28, 0, 29, 12, 59, 44, 43, 45,
  -24, -39, -5, 1, -16, 57, 28, 54,
  -13, -17, 7, 8, 29, 56, 47, 57,
  -27, -27, -16, -16, -1, 17, -2, 1,
  -9, -26, -9, -10, -2, -4, 3, -3,
  -14, 2, -11, -2, -5, 2, 14, 5,
  -35, -8, 11, 2, 8, 15, -3, 1,
  -1, -18, -9, 10, -15, -25, -31, -50,
];
const EG_QUEEN = [
  -9, 22, 22, 27, 27, 19, 10, 20,
  -17, 20, 32, 41, 58, 25, 30, 0,
  -20, 6, 9, 49, 47, 35, 19, 9,
  3, 22, 24, 45, 57, 40, 57, 36,
  -18, 28, 19, 47, 31, 34, 39, 23,
  -16, -27, 15, 6, 9, 17, 10, 5,
  -22, -23, -30, -16, -16, -23, -36, -32,
  -33, -28, -22, -43, -5, -32, -20, -41,
];
const MG_KING = [
  -65, 23, 16, -15, -56, -34, 2, 13,
  29, -1, -20, -7, -8, -4, -38, -29,
  -9, 24, 2, -16, -20, 6, 22, -22,
  -17, -20, -12, -27, -30, -25, -14, -36,
  -49, -1, -27, -39, -46, -44, -33, -51,
  -14, -14, -22, -46, -44, -30, -15, -27,
  1, 7, -8, -64, -43, -16, 9, 8,
  -15, 36, 12, -54, 8, -28, 24, 14,
];
const EG_KING = [
  -74, -35, -18, -18, -11, 15, 4, -17,
  -12, 17, 14, 17, 17, 38, 23, 11,
  10, 17, 23, 15, 20, 45, 44, 13,
  -8, 22, 24, 27, 26, 33, 26, 3,
  -18, -4, 21, 24, 27, 23, 9, -11,
  -19, -3, 11, 21, 23, 16, 7, -9,
  -27, -11, 4, 13, 14, 4, -5, -17,
  -53, -34, -21, -11, -28, -14, -24, -43,
];

const MG_PST = [
  [],
  MG_PAWN,
  MG_KNIGHT,
  MG_BISHOP,
  MG_ROOK,
  MG_QUEEN,
  MG_KING,
];
const EG_PST = [
  [],
  EG_PAWN,
  EG_KNIGHT,
  EG_BISHOP,
  EG_ROOK,
  EG_QUEEN,
  EG_KING,
];

// Fast combined tables: indexed by [piece+6][sq]
const MG_TABLE = Array.from({ length: 13 }, (_, pi) => {
  const arr = new Int16Array(64);
  const p = pi - 6;
  const pt = Math.abs(p);
  if (pt === 0) return arr;
  for (let sq = 0; sq < 64; sq++) {
    const mirror = p > 0 ? sq : sq ^ 56;
    arr[sq] = (MG_VALUE[pt]! + MG_PST[pt]![mirror]!) * (p > 0 ? 1 : -1);
  }
  return arr;
});
const EG_TABLE = Array.from({ length: 13 }, (_, pi) => {
  const arr = new Int16Array(64);
  const p = pi - 6;
  const pt = Math.abs(p);
  if (pt === 0) return arr;
  for (let sq = 0; sq < 64; sq++) {
    const mirror = p > 0 ? sq : sq ^ 56;
    arr[sq] = (EG_VALUE[pt]! + EG_PST[pt]![mirror]!) * (p > 0 ? 1 : -1);
  }
  return arr;
});

function evaluate(s: ChessState): number {
  let mg = 0;
  let eg = 0;
  let phase = 0;
  let wBishops = 0;
  let bBishops = 0;
  const b = s.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq]!;
    if (p === 0) continue;
    const pi = p + 6;
    mg += MG_TABLE[pi]![sq]!;
    eg += EG_TABLE[pi]![sq]!;
    const pt = p > 0 ? p : -p;
    phase += PHASE_INC[pt]!;
    if (p === PIECE_BISHOP) wBishops++;
    else if (p === -PIECE_BISHOP) bBishops++;
  }
  if (wBishops >= 2) {
    mg += 32;
    eg += 48;
  }
  if (bBishops >= 2) {
    mg -= 32;
    eg -= 48;
  }
  const mgPhase = phase > 24 ? 24 : phase;
  const egPhase = 24 - mgPhase;
  const score = Math.trunc((mg * mgPhase + eg * egPhase) / 24);
  return s.side === 1 ? score : -score;
}

// ── Attack Detection ────────────────────────────────────────────────────────

const KNIGHT_OFFS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
] as const;
const KING_OFFS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
] as const;
const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;
const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

export function isSquareAttacked(s: ChessState, sq: number, bySide: 1 | -1): boolean {
  const b = s.board;
  const r = sq >> 3;
  const f = sq & 7;

  // Pawns attacking sq
  const pawnDir = bySide === 1 ? 1 : -1; // white pawns attack upward (from row r+1)
  const pr = r + pawnDir;
  if (pr >= 0 && pr <= 7) {
    const attacker = bySide * PIECE_PAWN;
    if (f > 0 && b[pr * 8 + f - 1] === attacker) return true;
    if (f < 7 && b[pr * 8 + f + 1] === attacker) return true;
  }

  // Knights
  const knight = bySide * PIECE_KNIGHT;
  for (let i = 0; i < 8; i++) {
    const nr = r + KNIGHT_OFFS[i]![0];
    const nf = f + KNIGHT_OFFS[i]![1];
    if (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7 && b[nr * 8 + nf] === knight) return true;
  }

  // King
  const king = bySide * PIECE_KING;
  for (let i = 0; i < 8; i++) {
    const nr = r + KING_OFFS[i]![0];
    const nf = f + KING_OFFS[i]![1];
    if (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7 && b[nr * 8 + nf] === king) return true;
  }

  // Diagonals (Bishop / Queen)
  const bishop = bySide * PIECE_BISHOP;
  const queen = bySide * PIECE_QUEEN;
  for (let i = 0; i < 4; i++) {
    const dr = BISHOP_DIRS[i]![0];
    const df = BISHOP_DIRS[i]![1];
    let nr = r + dr;
    let nf = f + df;
    while (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7) {
      const p = b[nr * 8 + nf]!;
      if (p !== 0) {
        if (p === bishop || p === queen) return true;
        break;
      }
      nr += dr;
      nf += df;
    }
  }

  // Orthogonals (Rook / Queen)
  const rook = bySide * PIECE_ROOK;
  for (let i = 0; i < 4; i++) {
    const dr = ROOK_DIRS[i]![0];
    const df = ROOK_DIRS[i]![1];
    let nr = r + dr;
    let nf = f + df;
    while (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7) {
      const p = b[nr * 8 + nf]!;
      if (p !== 0) {
        if (p === rook || p === queen) return true;
        break;
      }
      nr += dr;
      nf += df;
    }
  }

  return false;
}

export function isInCheck(s: ChessState, side: 1 | -1 = s.side): boolean {
  const kSq = side === 1 ? s.wKing : s.bKing;
  return isSquareAttacked(s, kSq, (side * -1) as 1 | -1);
}

// ── Make / Unmake ───────────────────────────────────────────────────────────

interface UndoEntry {
  castling: number;
  epSquare: number;
  halfMove: number;
  fullMove: number;
  wKing: number;
  bKing: number;
  hashLo: number;
  hashHi: number;
  capturedSq: number;
}

function makeMove(s: ChessState, m: ChessMove, undo: UndoEntry): void {
  const b = s.board;
  undo.castling = s.castling;
  undo.epSquare = s.epSquare;
  undo.halfMove = s.halfMove;
  undo.fullMove = s.fullMove;
  undo.wKing = s.wKing;
  undo.bKing = s.bKing;
  undo.hashLo = s.hashLo;
  undo.hashHi = s.hashHi;
  undo.capturedSq = m.to;

  let lo = s.hashLo;
  let hi = s.hashHi;

  // Remove old castling & ep hashes
  lo ^= Z_CASTLE_LO[s.castling]!;
  hi ^= Z_CASTLE_HI[s.castling]!;
  const oldEpF = s.epSquare >= 0 ? s.epSquare & 7 : 8;
  lo ^= Z_EP_LO[oldEpF]!;
  hi ^= Z_EP_HI[oldEpF]!;

  // Remove moving piece from `from`
  const piFrom = (m.piece + 6) * 64 + m.from;
  lo ^= Z_PIECE_LO[piFrom]!;
  hi ^= Z_PIECE_HI[piFrom]!;
  b[m.from] = 0;

  // Handle capture
  if (m.flags & FLAG_EP) {
    const capSq = m.to + (s.side === 1 ? 8 : -8);
    undo.capturedSq = capSq;
    const capIdx = (m.captured + 6) * 64 + capSq;
    lo ^= Z_PIECE_LO[capIdx]!;
    hi ^= Z_PIECE_HI[capIdx]!;
    b[capSq] = 0;
  } else if (m.captured !== 0) {
    const capIdx = (m.captured + 6) * 64 + m.to;
    lo ^= Z_PIECE_LO[capIdx]!;
    hi ^= Z_PIECE_HI[capIdx]!;
  }

  // Place moving/promoted piece on `to`
  const placed = m.promo ? s.side * m.promo : m.piece;
  b[m.to] = placed;
  const piTo = (placed + 6) * 64 + m.to;
  lo ^= Z_PIECE_LO[piTo]!;
  hi ^= Z_PIECE_HI[piTo]!;

  // Update king pos & castling rook
  if (m.piece === PIECE_KING) s.wKing = m.to;
  else if (m.piece === -PIECE_KING) s.bKing = m.to;

  if (m.flags & FLAG_CASTLE) {
    let rFrom = 0;
    let rTo = 0;
    if (m.to === 62) { rFrom = 63; rTo = 61; }      // e1g1
    else if (m.to === 58) { rFrom = 56; rTo = 59; } // e1c1
    else if (m.to === 6) { rFrom = 7; rTo = 5; }    // e8g8
    else if (m.to === 2) { rFrom = 0; rTo = 3; }    // e8c8
    const rp = b[rFrom]!;
    b[rFrom] = 0;
    b[rTo] = rp;
    const riFrom = (rp + 6) * 64 + rFrom;
    const riTo = (rp + 6) * 64 + rTo;
    lo ^= Z_PIECE_LO[riFrom]! ^ Z_PIECE_LO[riTo]!;
    hi ^= Z_PIECE_HI[riFrom]! ^ Z_PIECE_HI[riTo]!;
  }

  // Update castling rights
  let cr = s.castling;
  if (m.from === 60 || m.to === 60) cr &= ~(CASTLE_WK | CASTLE_WQ);
  if (m.from === 63 || m.to === 63) cr &= ~CASTLE_WK;
  if (m.from === 56 || m.to === 56) cr &= ~CASTLE_WQ;
  if (m.from === 4 || m.to === 4) cr &= ~(CASTLE_BK | CASTLE_BQ);
  if (m.from === 7 || m.to === 7) cr &= ~CASTLE_BK;
  if (m.from === 0 || m.to === 0) cr &= ~CASTLE_BQ;
  s.castling = cr;

  // En passant square
  s.epSquare = m.flags & FLAG_DOUBLE_PUSH ? (m.from + m.to) >> 1 : -1;

  // Clocks & side
  const isPawn = m.piece === PIECE_PAWN || m.piece === -PIECE_PAWN;
  s.halfMove = isPawn || m.captured !== 0 ? 0 : s.halfMove + 1;
  if (s.side === -1) s.fullMove++;
  s.side = (s.side * -1) as 1 | -1;

  // Add new castling, ep & side hashes
  lo ^= Z_CASTLE_LO[s.castling]! ^ Z_SIDE_LO;
  hi ^= Z_CASTLE_HI[s.castling]! ^ Z_SIDE_HI;
  const newEpF = s.epSquare >= 0 ? s.epSquare & 7 : 8;
  lo ^= Z_EP_LO[newEpF]!;
  hi ^= Z_EP_HI[newEpF]!;
  s.hashLo = lo;
  s.hashHi = hi;
}

function unmakeMove(s: ChessState, m: ChessMove, undo: UndoEntry): void {
  const b = s.board;
  s.side = (s.side * -1) as 1 | -1;
  s.castling = undo.castling;
  s.epSquare = undo.epSquare;
  s.halfMove = undo.halfMove;
  s.fullMove = undo.fullMove;
  s.wKing = undo.wKing;
  s.bKing = undo.bKing;
  s.hashLo = undo.hashLo;
  s.hashHi = undo.hashHi;

  b[m.from] = m.piece;
  if (m.flags & FLAG_EP) {
    b[m.to] = 0;
    b[undo.capturedSq] = m.captured;
  } else {
    b[m.to] = m.captured;
  }

  if (m.flags & FLAG_CASTLE) {
    let rFrom = 0;
    let rTo = 0;
    if (m.to === 62) { rFrom = 63; rTo = 61; }
    else if (m.to === 58) { rFrom = 56; rTo = 59; }
    else if (m.to === 6) { rFrom = 7; rTo = 5; }
    else if (m.to === 2) { rFrom = 0; rTo = 3; }
    b[rFrom] = b[rTo]!;
    b[rTo] = 0;
  }
}

// ── Legal Move Generation ───────────────────────────────────────────────────

function generatePseudoMoves(s: ChessState, capturesOnly = false): ChessMove[] {
  const b = s.board;
  const side = s.side;
  const enemy = (side * -1) as 1 | -1;
  const moves: ChessMove[] = [];

  const pushPromo = (from: number, to: number, piece: number, captured: number) => {
    moves.push({ from, to, piece, captured, promo: PIECE_QUEEN, flags: 0 });
    moves.push({ from, to, piece, captured, promo: PIECE_ROOK, flags: 0 });
    moves.push({ from, to, piece, captured, promo: PIECE_BISHOP, flags: 0 });
    moves.push({ from, to, piece, captured, promo: PIECE_KNIGHT, flags: 0 });
  };

  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq]!;
    if (p === 0 || (side === 1 ? p < 0 : p > 0)) continue;
    const pt = p > 0 ? p : -p;
    const r = sq >> 3;
    const f = sq & 7;

    if (pt === PIECE_PAWN) {
      const dir = side === 1 ? -1 : 1;
      const startRow = side === 1 ? 6 : 1;
      const promoRow = side === 1 ? 0 : 7;
      const nr = r + dir;
      if (nr >= 0 && nr <= 7) {
        // Forward pushes
        const fwd = nr * 8 + f;
        if (b[fwd] === 0) {
          if (nr === promoRow) {
            pushPromo(sq, fwd, p, 0);
          } else if (!capturesOnly) {
            moves.push({ from: sq, to: fwd, piece: p, captured: 0, promo: 0, flags: 0 });
            if (r === startRow) {
              const fwd2 = (r + 2 * dir) * 8 + f;
              if (b[fwd2] === 0) {
                moves.push({
                  from: sq,
                  to: fwd2,
                  piece: p,
                  captured: 0,
                  promo: 0,
                  flags: FLAG_DOUBLE_PUSH,
                });
              }
            }
          }
        }
        // Captures + En Passant
        for (const df of [-1, 1]) {
          const nf = f + df;
          if (nf < 0 || nf > 7) continue;
          const capSq = nr * 8 + nf;
          const tgt = b[capSq]!;
          if (tgt !== 0 && (side === 1 ? tgt < 0 : tgt > 0)) {
            if (nr === promoRow) pushPromo(sq, capSq, p, tgt);
            else moves.push({ from: sq, to: capSq, piece: p, captured: tgt, promo: 0, flags: 0 });
          } else if (capSq === s.epSquare) {
            moves.push({
              from: sq,
              to: capSq,
              piece: p,
              captured: enemy * PIECE_PAWN,
              promo: 0,
              flags: FLAG_EP,
            });
          }
        }
      }
      continue;
    }

    if (pt === PIECE_KNIGHT) {
      for (let i = 0; i < 8; i++) {
        const nr = r + KNIGHT_OFFS[i]![0];
        const nf = f + KNIGHT_OFFS[i]![1];
        if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
        const to = nr * 8 + nf;
        const tgt = b[to]!;
        if (tgt === 0) {
          if (!capturesOnly) moves.push({ from: sq, to, piece: p, captured: 0, promo: 0, flags: 0 });
        } else if (side === 1 ? tgt < 0 : tgt > 0) {
          moves.push({ from: sq, to, piece: p, captured: tgt, promo: 0, flags: 0 });
        }
      }
      continue;
    }

    if (pt === PIECE_KING) {
      for (let i = 0; i < 8; i++) {
        const nr = r + KING_OFFS[i]![0];
        const nf = f + KING_OFFS[i]![1];
        if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
        const to = nr * 8 + nf;
        const tgt = b[to]!;
        if (tgt === 0) {
          if (!capturesOnly) moves.push({ from: sq, to, piece: p, captured: 0, promo: 0, flags: 0 });
        } else if (side === 1 ? tgt < 0 : tgt > 0) {
          moves.push({ from: sq, to, piece: p, captured: tgt, promo: 0, flags: 0 });
        }
      }
      if (!capturesOnly) {
        if (side === 1 && sq === 60) {
          if (
            (s.castling & CASTLE_WK) &&
            b[61] === 0 &&
            b[62] === 0 &&
            b[63] === PIECE_ROOK &&
            !isSquareAttacked(s, 60, -1) &&
            !isSquareAttacked(s, 61, -1) &&
            !isSquareAttacked(s, 62, -1)
          ) {
            moves.push({ from: 60, to: 62, piece: p, captured: 0, promo: 0, flags: FLAG_CASTLE });
          }
          if (
            (s.castling & CASTLE_WQ) &&
            b[59] === 0 &&
            b[58] === 0 &&
            b[57] === 0 &&
            b[56] === PIECE_ROOK &&
            !isSquareAttacked(s, 60, -1) &&
            !isSquareAttacked(s, 59, -1) &&
            !isSquareAttacked(s, 58, -1)
          ) {
            moves.push({ from: 60, to: 58, piece: p, captured: 0, promo: 0, flags: FLAG_CASTLE });
          }
        } else if (side === -1 && sq === 4) {
          if (
            (s.castling & CASTLE_BK) &&
            b[5] === 0 &&
            b[6] === 0 &&
            b[7] === -PIECE_ROOK &&
            !isSquareAttacked(s, 4, 1) &&
            !isSquareAttacked(s, 5, 1) &&
            !isSquareAttacked(s, 6, 1)
          ) {
            moves.push({ from: 4, to: 6, piece: p, captured: 0, promo: 0, flags: FLAG_CASTLE });
          }
          if (
            (s.castling & CASTLE_BQ) &&
            b[3] === 0 &&
            b[2] === 0 &&
            b[1] === 0 &&
            b[0] === -PIECE_ROOK &&
            !isSquareAttacked(s, 4, 1) &&
            !isSquareAttacked(s, 3, 1) &&
            !isSquareAttacked(s, 2, 1)
          ) {
            moves.push({ from: 4, to: 2, piece: p, captured: 0, promo: 0, flags: FLAG_CASTLE });
          }
        }
      }
      continue;
    }

    // Sliders (Bishop, Rook, Queen)
    const dirs =
      pt === PIECE_BISHOP
        ? BISHOP_DIRS
        : pt === PIECE_ROOK
          ? ROOK_DIRS
          : [...BISHOP_DIRS, ...ROOK_DIRS];
    for (let i = 0; i < dirs.length; i++) {
      const dr = dirs[i]![0];
      const df = dirs[i]![1];
      let nr = r + dr;
      let nf = f + df;
      while (nr >= 0 && nr <= 7 && nf >= 0 && nf <= 7) {
        const to = nr * 8 + nf;
        const tgt = b[to]!;
        if (tgt === 0) {
          if (!capturesOnly) moves.push({ from: sq, to, piece: p, captured: 0, promo: 0, flags: 0 });
        } else {
          if (side === 1 ? tgt < 0 : tgt > 0) {
            moves.push({ from: sq, to, piece: p, captured: tgt, promo: 0, flags: 0 });
          }
          break;
        }
        nr += dr;
        nf += df;
      }
    }
  }

  return moves;
}

export function getLegalMoves(s: ChessState): ChessMove[] {
  const pseudo = generatePseudoMoves(s, false);
  const legal: ChessMove[] = [];
  const undo: UndoEntry = {
    castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
    wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
  };
  const moverSide = s.side;
  for (let i = 0; i < pseudo.length; i++) {
    const m = pseudo[i]!;
    makeMove(s, m, undo);
    if (!isInCheck(s, moverSide)) {
      legal.push(m);
    }
    unmakeMove(s, m, undo);
  }
  return legal;
}

export function applyUciMove(s: ChessState, uci: string): boolean {
  const clean = uci.trim().toLowerCase();
  if (clean.length < 4) return false;
  const from = squareToIndex(clean.slice(0, 2));
  const to = squareToIndex(clean.slice(2, 4));
  const promo = charToPromoType(clean[4]);
  const legal = getLegalMoves(s);
  const hit = legal.find((m) => m.from === from && m.to === to && (m.promo === promo || (!promo && m.promo === PIECE_QUEEN)));
  if (!hit) return false;
  const undo: UndoEntry = {
    castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
    wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
  };
  makeMove(s, hit, undo);
  return true;
}

export function moveToSan(s: ChessState, m: ChessMove, allLegal?: ChessMove[]): string {
  const legal = allLegal ?? getLegalMoves(s);
  if (m.flags & FLAG_CASTLE) {
    const base = m.to > m.from ? 'O-O' : 'O-O-O';
    return base + getCheckSuffix(s, m);
  }
  const pt = Math.abs(m.piece);
  const letter = ['', '', 'N', 'B', 'R', 'Q', 'K'][pt]!;
  let disambig = '';
  if (pt !== PIECE_PAWN) {
    const peers = legal.filter(
      (o) => o.from !== m.from && o.to === m.to && o.piece === m.piece
    );
    if (peers.length > 0) {
      const sameFile = peers.some((o) => (o.from & 7) === (m.from & 7));
      const sameRank = peers.some((o) => (o.from >> 3) === (m.from >> 3));
      const fromSq = indexToSquare(m.from);
      if (!sameFile) disambig = fromSq[0]!;
      else if (!sameRank) disambig = fromSq[1]!;
      else disambig = fromSq;
    }
  }
  const isCap = m.captured !== 0;
  const capStr = isCap ? (pt === PIECE_PAWN ? `${indexToSquare(m.from)[0]}x` : 'x') : '';
  const promoStr = m.promo ? `=${(promoTypeToChar(m.promo) ?? 'q').toUpperCase()}` : '';
  return `${letter}${disambig}${capStr}${indexToSquare(m.to)}${promoStr}${getCheckSuffix(s, m)}`;
}

function getCheckSuffix(s: ChessState, m: ChessMove): string {
  const undo: UndoEntry = {
    castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
    wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
  };
  makeMove(s, m, undo);
  let suffix = '';
  if (isInCheck(s, s.side)) {
    suffix = getLegalMoves(s).length === 0 ? '#' : '+';
  }
  unmakeMove(s, m, undo);
  return suffix;
}

export function getGameStatus(s: ChessState): 'playing' | 'checkmate' | 'stalemate' | 'draw' {
  if (s.halfMove >= 100) return 'draw';
  if (getLegalMoves(s).length === 0) {
    return isInCheck(s, s.side) ? 'checkmate' : 'stalemate';
  }
  return 'playing';
}

export function perft(s: ChessState, depth: number): number {
  if (depth === 0) return 1;
  const legal = getLegalMoves(s);
  if (depth === 1) return legal.length;
  const undo: UndoEntry = {
    castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
    wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
  };
  let nodes = 0;
  for (let i = 0; i < legal.length; i++) {
    makeMove(s, legal[i]!, undo);
    nodes += perft(s, depth - 1);
    unmakeMove(s, legal[i]!, undo);
  }
  return nodes;
}

// ── Compact Master Opening Book (< 1ms instant theory moves) ────────────────

const OPENING_BOOK: Record<string, string[]> = {
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -': ['e2e4', 'd2d4'],
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3': ['c7c5', 'e7e5', 'c7c6'],
  'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3': ['g8f6', 'd7d5'],
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6': ['g1f3'],
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -': ['b8c6'],
  'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -': ['f1b5', 'f1c4'],
  'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq -': ['a7a6', 'g8f6'],
  'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq -': ['f8c5', 'g8f6'],
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6': ['g1f3'],
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -': ['d7d6', 'b8c6', 'e7e6'],
  'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq d6': ['c2c4'],
  'rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR b KQkq c3': ['e7e6', 'c7c6'],
  'rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq -': ['c2c4', 'g1f3'],
  'rnbqkb1r/pppppppp/5n2/8/2PP4/8/PP2PPPP/RNBQKBNR b KQkq c3': ['e7e6', 'g7g6'],
  'rnbqkbnr/pp2pppp/2p5/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -': ['d2d4'],
  'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -': ['d2d4'],
};

// ── Transposition Table & Search ────────────────────────────────────────────

const TT_SIZE = 1 << 16; // 65,536 entries
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 0;
const TT_LOWER = 1;
const TT_UPPER = 2;
const MATE_SCORE = 30_000;
const INF = 32_000;

const ttHashLo = new Int32Array(TT_SIZE);
const ttHashHi = new Int32Array(TT_SIZE);
const ttDepth = new Int8Array(TT_SIZE);
const ttFlag = new Int8Array(TT_SIZE);
const ttScore = new Int16Array(TT_SIZE);
const ttMove = new Int32Array(TT_SIZE); // packed: from | (to << 6) | (promo << 12)

function packMove(m: ChessMove): number {
  return m.from | (m.to << 6) | (m.promo << 12);
}

const MVV_VICTIM = [0, 100, 320, 330, 500, 900, 10000];

function scoreMove(
  m: ChessMove,
  ttBest: number,
  killer0: number,
  killer1: number,
  history: Int32Array
): number {
  const packed = packMove(m);
  if (packed === ttBest) return 10_000_000;
  if (m.captured !== 0) {
    const vic = MVV_VICTIM[Math.abs(m.captured)]!;
    const att = Math.abs(m.piece);
    return 1_000_000 + vic * 10 - att;
  }
  if (m.promo !== 0) return 900_000 + MVV_VICTIM[m.promo]!;
  if (packed === killer0) return 800_000;
  if (packed === killer1) return 750_000;
  return history[(m.piece > 0 ? 0 : 64 * 64) + m.from * 64 + m.to] ?? 0;
}

function orderMoves(
  moves: ChessMove[],
  ttBest: number,
  killer0: number,
  killer1: number,
  history: Int32Array
): void {
  const scores = new Int32Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    scores[i] = scoreMove(moves[i]!, ttBest, killer0, killer1, history);
  }
  for (let i = 1; i < moves.length; i++) {
    const keyM = moves[i]!;
    const keyS = scores[i]!;
    let j = i - 1;
    while (j >= 0 && scores[j]! < keyS) {
      moves[j + 1] = moves[j]!;
      scores[j + 1] = scores[j]!;
      j--;
    }
    moves[j + 1] = keyM;
    scores[j + 1] = keyS;
  }
}

function extractPv(s: ChessState, maxLen = 8): string[] {
  const pv: string[] = [];
  const undos: Array<{ m: ChessMove; u: UndoEntry }> = [];
  const seen = new Set<string>();
  for (let i = 0; i < maxLen; i++) {
    const key = `${s.hashLo}:${s.hashHi}`;
    if (seen.has(key)) break;
    seen.add(key);
    const ti = (s.hashLo ^ s.hashHi) & TT_MASK;
    if (ttHashLo[ti] !== s.hashLo || ttHashHi[ti] !== s.hashHi || ttMove[ti] === 0) break;
    const packed = ttMove[ti]!;
    const from = packed & 63;
    const to = (packed >> 6) & 63;
    const promo = (packed >> 12) & 7;
    const hit = getLegalMoves(s).find((m) => m.from === from && m.to === to && m.promo === promo);
    if (!hit) break;
    pv.push(moveToUci(hit));
    const u: UndoEntry = {
      castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
      wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
    };
    makeMove(s, hit, u);
    undos.push({ m: hit, u });
  }
  for (let i = undos.length - 1; i >= 0; i--) {
    unmakeMove(s, undos[i]!.m, undos[i]!.u);
  }
  return pv;
}

/**
 * Finds the best legal move for a FEN position in milliseconds using iterative deepening
 * negamax alpha-beta + quiescence search + PeSTO tapered evaluation + transposition table.
 */
export function findBestMove(fen: string, opts: SearchOptions = {}): SearchResult | null {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const s = parseFen(fen);
  if (!s) return null;

  const legal = getLegalMoves(s);
  if (legal.length === 0) return null;

  const useBook = opts.useBook !== false;
  if (useBook) {
    const bookChoices = OPENING_BOOK[positionKey(s)];
    if (bookChoices && bookChoices.length > 0) {
      const pick = bookChoices[0]!;
      const hit = legal.find((m) => moveToUci(m) === pick);
      if (hit) {
        const elapsedMs = Math.max(0.1, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs);
        const promo = hit.promo ? promoTypeToChar(hit.promo) : undefined;
        return {
          uci: moveToUci(hit),
          san: moveToSan(s, hit, legal),
          from: indexToSquare(hit.from),
          to: indexToSquare(hit.to),
          ...(promo ? { promotion: promo } : {}),
          scoreCp: 20,
          mateIn: null,
          depth: 0,
          nodes: 1,
          elapsedMs,
          fromBook: true,
          pv: [moveToUci(hit)],
        };
      }
    }
  }

  const maxDepth = Math.max(1, Math.min(8, opts.maxDepth ?? 5));
  const timeBudgetMs = Math.max(15, Math.min(3000, opts.timeBudgetMs ?? 180));
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const deadline = startMs + timeBudgetMs;

  const killers = Array.from({ length: 32 }, () => [0, 0] as [number, number]);
  const history = new Int32Array(2 * 64 * 64);
  let nodes = 0;
  let aborted = false;

  const checkTime = () => {
    if ((nodes & 2047) === 0 && now() >= deadline) {
      aborted = true;
    }
  };

  const quiesce = (alpha: number, beta: number, ply: number): number => {
    nodes++;
    checkTime();
    if (aborted) return 0;

    const inChk = isInCheck(s, s.side);
    if (!inChk) {
      const stand = evaluate(s);
      if (stand >= beta) return beta;
      if (stand > alpha) alpha = stand;
    }
    if (ply >= 24) return evaluate(s);

    const moves = generatePseudoMoves(s, !inChk);
    orderMoves(moves, 0, 0, 0, history);
    const undo: UndoEntry = {
      castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
      wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
    };
    let legalCount = 0;
    const moverSide = s.side;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]!;
      makeMove(s, m, undo);
      if (isInCheck(s, moverSide)) {
        unmakeMove(s, m, undo);
        continue;
      }
      legalCount++;
      const score = -quiesce(-beta, -alpha, ply + 1);
      unmakeMove(s, m, undo);
      if (aborted) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    if (inChk && legalCount === 0) return -MATE_SCORE + ply;
    return alpha;
  };

  const negamax = (depth: number, alpha: number, beta: number, ply: number): number => {
    nodes++;
    checkTime();
    if (aborted) return 0;

    if (s.halfMove >= 100) return 0;

    const inChk = isInCheck(s, s.side);
    if (inChk && ply < 18) depth++; // check extension

    if (depth <= 0) {
      return quiesce(alpha, beta, ply);
    }

    const alphaOrig = alpha;
    const ti = (s.hashLo ^ s.hashHi) & TT_MASK;
    let ttBest = 0;
    if (ttHashLo[ti] === s.hashLo && ttHashHi[ti] === s.hashHi) {
      ttBest = ttMove[ti]!;
      if (ttDepth[ti]! >= depth && ply > 0) {
        let ttVal = ttScore[ti]!;
        if (ttVal > MATE_SCORE - 100) ttVal -= ply;
        else if (ttVal < -MATE_SCORE + 100) ttVal += ply;
        const flag = ttFlag[ti]!;
        if (flag === TT_EXACT) return ttVal;
        if (flag === TT_LOWER && ttVal >= beta) return ttVal;
        if (flag === TT_UPPER && ttVal <= alpha) return ttVal;
      }
    }

    const moves = generatePseudoMoves(s, false);
    const kPair = killers[ply < 32 ? ply : 31]!;
    orderMoves(moves, ttBest, kPair[0], kPair[1], history);

    let bestScore = -INF;
    let bestMove: ChessMove | null = null;
    let legalCount = 0;
    const moverSide = s.side;
    const undo: UndoEntry = {
      castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
      wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
    };

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]!;
      makeMove(s, m, undo);
      if (isInCheck(s, moverSide)) {
        unmakeMove(s, m, undo);
        continue;
      }
      legalCount++;
      const score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      unmakeMove(s, m, undo);
      if (aborted) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
      }
      if (score > alpha) {
        alpha = score;
      }
      if (alpha >= beta) {
        if (m.captured === 0 && m.promo === 0) {
          const packed = packMove(m);
          if (kPair[0] !== packed) {
            kPair[1] = kPair[0];
            kPair[0] = packed;
          }
          const hIdx = (moverSide > 0 ? 0 : 64 * 64) + m.from * 64 + m.to;
          history[hIdx] = Math.min(200_000, history[hIdx]! + depth * depth);
        }
        break;
      }
    }

    if (legalCount === 0) {
      return inChk ? -MATE_SCORE + ply : 0;
    }

    // Store in TT
    let storeScore = bestScore;
    if (storeScore > MATE_SCORE - 100) storeScore += ply;
    else if (storeScore < -MATE_SCORE + 100) storeScore -= ply;
    ttHashLo[ti] = s.hashLo;
    ttHashHi[ti] = s.hashHi;
    ttDepth[ti] = depth;
    ttScore[ti] = storeScore;
    ttFlag[ti] = bestScore <= alphaOrig ? TT_UPPER : bestScore >= beta ? TT_LOWER : TT_EXACT;
    if (bestMove) ttMove[ti] = packMove(bestMove);

    return bestScore;
  };

  let bestMove = legal[0]!;
  let bestScore = -INF;
  let completedDepth = 0;

  for (let d = 1; d <= maxDepth; d++) {
    aborted = false;
    const ti = (s.hashLo ^ s.hashHi) & TT_MASK;
    const ttBest = ttHashLo[ti] === s.hashLo && ttHashHi[ti] === s.hashHi ? ttMove[ti]! : packMove(bestMove);
    orderMoves(legal, ttBest, killers[0]![0], killers[0]![1], history);

    let iterBest = legal[0]!;
    let iterScore = -INF;
    let alpha = -INF;
    const beta = INF;
    const undo: UndoEntry = {
      castling: 0, epSquare: -1, halfMove: 0, fullMove: 1,
      wKing: 0, bKing: 0, hashLo: 0, hashHi: 0, capturedSq: 0,
    };

    for (let i = 0; i < legal.length; i++) {
      const m = legal[i]!;
      makeMove(s, m, undo);
      const score = -negamax(d - 1, -beta, -alpha, 1);
      unmakeMove(s, m, undo);
      if (aborted) break;
      if (score > iterScore) {
        iterScore = score;
        iterBest = m;
      }
      if (score > alpha) alpha = score;
    }

    if (!aborted) {
      bestMove = iterBest;
      bestScore = iterScore;
      completedDepth = d;
      ttHashLo[ti] = s.hashLo;
      ttHashHi[ti] = s.hashHi;
      ttDepth[ti] = d;
      ttScore[ti] = iterScore;
      ttFlag[ti] = TT_EXACT;
      ttMove[ti] = packMove(iterBest);
      // Stop immediately once a forced mate is found!
      if (Math.abs(bestScore) > MATE_SCORE - 100) break;
    }
    if (now() >= deadline) break;
  }

  const elapsedMs = Math.max(0.1, now() - startMs);
  let mateIn: number | null = null;
  if (Math.abs(bestScore) > MATE_SCORE - 200) {
    const plies = MATE_SCORE - Math.abs(bestScore);
    const moves = Math.max(1, Math.ceil(plies / 2));
    mateIn = bestScore > 0 ? moves : -moves;
  }
  const promo = bestMove.promo ? promoTypeToChar(bestMove.promo) : undefined;
  return {
    uci: moveToUci(bestMove),
    san: moveToSan(s, bestMove, legal),
    from: indexToSquare(bestMove.from),
    to: indexToSquare(bestMove.to),
    ...(promo ? { promotion: promo } : {}),
    scoreCp: bestScore,
    mateIn,
    depth: Math.max(1, completedDepth),
    nodes,
    elapsedMs,
    fromBook: false,
    pv: extractPv(s, 8),
  };
}

/**
 * Natural command detector for fast 0-token chess actions ("play chess", "play the best move",
 * "beat the bot", "solve this chess puzzle", "chess hint", "best move in <FEN>").
 */
export type ChessPromptIntent =
  | { kind: 'fen'; fen: string }
  | { kind: 'hint' }
  | { kind: 'play_one' }
  | { kind: 'auto_play' };

export function parseChessCommand(prompt: string): ChessPromptIntent | null {
  const clean = prompt.trim();
  if (!clean) return null;

  // Explicit FEN analysis anywhere (no chess board tab required)
  const fenMatch =
    /((?:[prnbqkPRNBQK1-8]{1,8}\/){7}[prnbqkPRNBQK1-8]{1,8}\s+[wb](?:\s+[KQkq-]+)?(?:\s+(?:[a-h][36]|-))?(?:\s+\d+\s+\d+)?)/.exec(
      clean
    );
  if (fenMatch?.[1]) {
    return { kind: 'fen', fen: fenMatch[1].trim() };
  }

  if (/\b(?:chess\s+hint|show\s+(?:me\s+)?the\s+best\s+(?:chess\s+)?move|best\s+chess\s+move|what(?:'s|\s+is)\s+the\s+best\s+move(?:\s+here)?)\b/i.test(clean)) {
    return { kind: 'hint' };
  }
  if (
    /\b(?:play\s+(?:this\s+|the\s+)?(?:whole\s+|full\s+)?chess(?:\s+game)?|auto[\s-]?play\s+chess|beat\s+(?:this|the)\s+(?:chess\s+)?(?:bot|computer|ai|stockfish)|keep\s+playing\s+chess|finish\s+(?:this|the)\s+(?:chess\s+)?(?:game|puzzle)|solve\s+(?:this|the)\s+chess\s+puzzle)\b/i.test(
      clean
    )
  ) {
    return { kind: 'auto_play' };
  }
  if (
    /\b(?:play\s+(?:the\s+|a\s+)?(?:best\s+)?(?:chess\s+)?move|make\s+(?:the\s+|a\s+)?(?:best\s+)?(?:chess\s+)?move|play\s+chess|next\s+chess\s+move|chess\s+move|your\s+(?:chess\s+)?move)\b/i.test(
      clean
    )
  ) {
    return { kind: 'play_one' };
  }
  return null;
}
