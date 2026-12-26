import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  STAR_POSITIONS,
  STAR_VARIANTS,
  TOTAL_ROUNDS,
  applyDrop,
  calculateScore,
  chooseAiMove,
  chooseAiOjama,
  createDeck,
  createEmptyBoard,
  createInitialOjamaPool,
  getPieceCells,
  resolveWinner,
  simulateDrop,
} from './index.js';

test('deck creates 23 valid cards from 24-card pool', () => {
  const deck = createDeck();
  assert.equal(deck.length, TOTAL_ROUNDS);
});

test('rotation never mirrors S into Z', () => {
  const s0 = getPieceCells('S', 0);
  const s2 = getPieceCells('S', 2);
  const z0 = getPieceCells('Z', 0);
  assert.deepEqual(s0, s2);
  assert.notDeepEqual(s0, z0);
});

test('vertical drop lands on floor and stacks without clearing rows', () => {
  let board = createEmptyBoard();
  // Drop two horizontal I-pieces on row 15 to complete 1 full row (width 8)
  const r1 = applyDrop(board, [], 'I', 0, 0, 1);
  assert.equal(r1.valid, true);
  assert.equal(r1.overflow, false);
  const r2 = applyDrop(r1.board, r1.triggeredStars, 'I', 0, 4, 2);
  assert.equal(r2.valid, true);
  assert.equal(r2.overflow, false);

  const score1 = calculateScore(r2.board);
  assert.equal(score1.total, 1);
  assert.deepEqual(score1.completedRows, [15]);

  // Drop two more horizontal I-pieces on row 14 -> 2 contiguous rows = 4 points
  const r3 = applyDrop(r2.board, r2.triggeredStars, 'I', 0, 0, 3);
  const r4 = applyDrop(r3.board, r3.triggeredStars, 'I', 0, 4, 4);
  const score2 = calculateScore(r4.board);
  assert.equal(score2.total, 4);
  assert.deepEqual(score2.completedRows, [14, 15]);

  // Drop 3rd contiguous row -> 9 points
  const r5 = applyDrop(r4.board, r4.triggeredStars, 'I', 0, 0, 5);
  const r6 = applyDrop(r5.board, r5.triggeredStars, 'I', 0, 4, 6);
  const score3 = calculateScore(r6.board);
  assert.equal(score3.total, 9);
});

test('non-contiguous completed rows score separately', () => {
  let board = createEmptyBoard();
  // Fill row 15 completely
  board = applyDrop(board, [], 'I', 0, 0, 1).board;
  board = applyDrop(board, [], 'I', 0, 4, 2).board;
  // Row 14 partially filled (leave col 7 empty), fill row 13 completely via O/W? Just place cells directly
  for (let c = 0; c < BOARD_WIDTH; c++) {
    if (c !== 7) board[14][c] = { type: 'W', pieceId: 3 };
    board[13][c] = { type: 'W', pieceId: 4 };
  }
  const score = calculateScore(board);
  assert.equal(score.total, 2); // 1^2 + 1^2
  assert.equal(score.runs.length, 2);
});

test('star cell triggers ojama attack once', () => {
  const star = STAR_VARIANTS.A[4]; // row 12, col 6
  const board = createEmptyBoard();
  // Drop vertical I (height 4) at col 6 -> occupies rows 12,13,14,15 at col 6
  const r1 = applyDrop(board, [], 'I', 1, star.col, 1, true, STAR_VARIANTS.A);
  assert.equal(r1.newlyTriggeredStars.length, 1);
  assert.equal(r1.triggeredStars.length, 1);

  // Dropping again does not re-trigger the same star
  const r2 = applyDrop(r1.board, r1.triggeredStars, 'W', 0, star.col, 2, true, STAR_VARIANTS.A);
  assert.equal(r2.newlyTriggeredStars.length, 0);
});

test('overflow detection triggers when exceeding row 0', () => {
  let board = createEmptyBoard();
  let stars: string[] = [];
  // Stack 4 vertical I-pieces (4 * 4 = 16 rows) in col 0 -> fits exactly
  for (let i = 0; i < 4; i++) {
    const res = applyDrop(board, stars, 'I', 1, 0, i + 1);
    assert.equal(res.overflow, false);
    board = res.board;
    stars = res.triggeredStars;
  }
  // 5th piece in col 0 must overflow
  const sim = simulateDrop(board, 'W', 0, 0);
  assert.equal(sim.valid, true);
  assert.equal(sim.overflow, true);
});

test('resolveWinner makes overflow an instant loss', () => {
  const basePlayer = {
    slot: 0 as const,
    isBot: false,
    connected: true,
    ready: true,
    board: createEmptyBoard(),
    triggeredStars: [],
    holdPiece: null,
    whiteMinosLeft: 2,
    submittedMove: false,
    pendingOjamaAttacks: 0,
    lastDropCells: [],
  };
  const p1 = {
    ...basePlayer,
    id: 'p1',
    name: 'Alice',
    score: { total: 25, completedRows: [], runs: [] },
    overflowed: true,
  };
  const p2 = {
    ...basePlayer,
    id: 'p2',
    name: 'Bob',
    slot: 1 as const,
    score: { total: 4, completedRows: [], runs: [] },
    overflowed: false,
  };
  const res = resolveWinner(p1, p2);
  assert.equal(res.winnerId, 'p2');
  assert.equal(res.reason, 'overflow');
});

test('ojama covering opponent star neutralizes it without triggering attack', () => {
  const star = STAR_VARIANTS.B[4]; // row 12, col 1
  let board = createEmptyBoard();
  // Place a 1-row base at col 1 so OJL (rot 3, vertical stem on left) lands on rows 12,13,14 covering (12,1)
  board = applyDrop(board, [], 'W', 0, star.col, 1, false, STAR_VARIANTS.B).board;
  const res = applyDrop(board, [], 'OJL', 3, star.col, 2, false, STAR_VARIANTS.B);
  assert.equal(res.valid, true);
  assert.equal(res.newlyTriggeredStars.length, 0);
  assert.equal(res.neutralizedStars.length, 1);
  assert.equal(res.triggeredStars.length, 1);
});

test('AI always places piece on Round 1 even for S/Z/T pieces', () => {
  const empty = createEmptyBoard();
  for (const piece of ['I', 'O', 'T', 'S', 'Z', 'J', 'L'] as const) {
    const move = chooseAiMove(empty, [], piece, null, 2);
    assert.equal(move.useHold, false, `AI should not skip Round 1 for ${piece}`);
  }
});

test('AI chooses valid move and valid ojama', () => {
  const board = createEmptyBoard();
  const move = chooseAiMove(board, [], 'T', null, 2);
  assert.equal(move.col >= 0 && move.col < BOARD_WIDTH, true);

  const ojama = chooseAiOjama(board, createInitialOjamaPool());
  assert.ok(ojama !== null);
  assert.equal(ojama.col >= 0 && ojama.col < BOARD_WIDTH, true);
});
