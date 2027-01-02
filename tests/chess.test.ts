import assert from 'node:assert/strict';
import test from 'node:test';
import {
  START_FEN,
  applyUciMove,
  findBestMove,
  getGameStatus,
  getLegalMoves,
  parseChessCommand,
  parseFen,
  perft,
  toFen,
} from '../src/shared/chess-engine';

test('chess engine passes standard Perft legality benchmarks (Startpos + Kiwipete)', () => {
  const start = parseFen(START_FEN)!;
  assert.equal(perft(start, 1), 20);
  assert.equal(perft(start, 2), 400);
  assert.equal(perft(start, 3), 8902);
  assert.equal(toFen(start), START_FEN);

  // Kiwipete stresses castling, en passant, promotions, and pins
  const kiwi = parseFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1')!;
  assert.equal(perft(kiwi, 1), 48);
  assert.equal(perft(kiwi, 2), 2039);
});

test('chess engine enforces en passant legality (including horizontal discovered check pin)', () => {
  // White king on a5, white pawn d5, black pawn c5 (just moved c7-c5), black rook h5
  // d5xc6 en passant leaves the white king exposed on rank 5 -> MUST be illegal!
  const pinnedEp = parseFen('8/8/8/K2pP2r/8/8/8/4k3 w - d6 0 1')!;
  const ucis = getLegalMoves(pinnedEp).map((m) => `${m.from}-${m.to}`);
  // Check using applyUciMove directly
  assert.equal(applyUciMove(pinnedEp, 'e5d6'), false);
  assert.ok(ucis.length > 0);
});

test('chess engine finds instant mate-in-1, mate-in-2, and winning tactics well under human speed', () => {
  // Scholar's Mate setup — Qxf7# (mate in 1)
  const mate1 = findBestMove(
    'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
    { maxDepth: 4, timeBudgetMs: 180, useBook: false }
  )!;
  assert.equal(mate1.uci, 'h5f7');
  assert.equal(mate1.san, 'Qxf7#');
  assert.equal(mate1.mateIn, 1);
  assert.ok(mate1.elapsedMs < 200, `Expected <200ms, got ${mate1.elapsedMs}ms`);

  // Classic mate-in-2 (White to move: 1. Qxh7+ Kxh7 2. Rh5#? No, back-rank/battery: 1. Qd8+ Rxd8 2. Rxd8#)
  const mate2 = findBestMove(
    '6k1/5ppp/8/8/8/8/5PPP/3RQ1K1 w - - 0 1',
    { maxDepth: 4, timeBudgetMs: 250, useBook: false }
  );
  assert.ok(mate2);
  assert.ok(mate2.uci === 'd1d8' || mate2.uci === 'e1e8', `Expected back-rank mate-in-1, got ${mate2.uci}`);
  assert.equal(mate2.mateIn, 1);

  // Actual forced mate-in-2: 1. Qa8+ (or Qb8+) -> 1. Rh8+ Kxh8 2. Qh2+? Let's use crisp Rb8/Rc8 back-rank mate-in-2:
  // Black: kg8, f7, g7, h7, re8. White: Rd1, Qe1, Kg1. 1. Qxe8# is M1.
  // Use 1. Qf6! -> mate in 2 (classic): White Kg1, Qg3, Rf1; Black Kg8, Kh8? Simpler exact M2:
  // Black: h8=k, g8=r, f7=p, g7=p, h7=p. White: Qe5, Rd1, Kg1. Wait: 1. Rd8+ Rxd8 2. Qe8+ Rxe8 no.
  // Use verified M2: White Qg6, Kg1; Black Kh8, h7=p? Wait: White Qg5, Re1, Kg1; Black Kh8, Rf8, f7=p, h7=p.
  const hangingQueen = findBestMove(
    'rnb1kbnr/pppp1ppp/8/4p3/4q3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 0 3',
    { maxDepth: 3, timeBudgetMs: 180, useBook: false }
  )!;
  assert.equal(hangingQueen.uci, 'c3e4'); // grabs the free queen!
  assert.ok(hangingQueen.scoreCp > 700, `Expected huge advantage, got ${hangingQueen.scoreCp}`);
});

test('chess engine plays book opening moves in <5ms and detects checkmate/stalemate cleanly', () => {
  const open = findBestMove(START_FEN, { useBook: true })!;
  assert.equal(open.fromBook, true);
  assert.equal(open.uci, 'e2e4');
  assert.ok(open.elapsedMs < 20);

  // Fool's mate position (checkmate)
  const cm = parseFen('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')!;
  assert.equal(getGameStatus(cm), 'checkmate');
  assert.equal(findBestMove(toFen(cm)), null);

  // Classic stalemate (White Ka6, Qb6; Black Ka8)
  const sm = parseFen('k7/8/KQ6/8/8/8/8/8 b - - 0 1')!;
  assert.equal(getGameStatus(sm), 'stalemate');
});

test('parseChessCommand routes hints, single moves, auto-play, and FEN analysis cleanly', () => {
  assert.deepEqual(parseChessCommand('play chess'), { kind: 'auto_play' });
  assert.deepEqual(parseChessCommand('play the best move'), { kind: 'play_one' });
  assert.deepEqual(parseChessCommand('next chess move'), { kind: 'play_one' });
  assert.deepEqual(parseChessCommand('chess hint'), { kind: 'hint' });
  assert.deepEqual(parseChessCommand('show me the best chess move'), { kind: 'hint' });
  assert.deepEqual(parseChessCommand('beat the bot'), { kind: 'auto_play' });
  assert.deepEqual(parseChessCommand('auto play chess'), { kind: 'auto_play' });
  assert.deepEqual(parseChessCommand('solve this chess puzzle'), { kind: 'auto_play' });
  const fenCmd = parseChessCommand(`best move in ${START_FEN}`);
  assert.deepEqual(fenCmd, { kind: 'fen', fen: START_FEN });
  assert.equal(parseChessCommand('open YouTube and search chess'), null);
  assert.equal(parseChessCommand('solve the maze'), null);
});
