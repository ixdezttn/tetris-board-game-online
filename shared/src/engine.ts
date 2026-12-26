import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  Board,
  CellCoord,
  GameWinner,
  MoveSubmission,
  OjamaPool,
  OjamaSubmission,
  OjamaType,
  PieceType,
  PlayerPublicState,
  Rotation,
  ScoreBreakdown,
  ScoreRun,
  StarVariant,
  TOTAL_ROUNDS,
  TetriminoType,
} from './types.js';
import { OJAMA_TYPES, TETRIMINO_TYPES, getPieceCells, getPieceDimensions } from './pieces.js';

/**
 * Two official MegaHouse transparent field ★ (starburst) layout variants:
 * Variant A: front-facing acrylic board (exact coordinates from official close-up)
 * Variant B: back-facing (horizontally mirrored: col -> 7 - col)
 */
export const STAR_VARIANTS: Record<StarVariant, CellCoord[]> = {
  A: [
    { row: 3, col: 1 },
    { row: 4, col: 6 },
    { row: 8, col: 4 },
    { row: 11, col: 2 },
    { row: 12, col: 6 },
  ],
  B: [
    { row: 3, col: 6 },
    { row: 4, col: 1 },
    { row: 8, col: 3 },
    { row: 11, col: 5 },
    { row: 12, col: 1 },
  ],
};

// Default export for convenience
export const STAR_POSITIONS: CellCoord[] = STAR_VARIANTS.A;

export function starKey(row: number, col: number): string {
  return `${row},${col}`;
}

export function getStarKeySet(starPositions: CellCoord[]): Set<string> {
  return new Set(starPositions.map((s) => starKey(s.row, s.col)));
}

export const STAR_KEY_SET = getStarKeySet(STAR_POSITIONS);

export function pickRandomStarVariant(rng: () => number = Math.random): StarVariant {
  return rng() < 0.5 ? 'A' : 'B';
}

export function createEmptyBoard(): Board {
  return Array.from({ length: BOARD_HEIGHT }, () => Array.from({ length: BOARD_WIDTH }, () => null));
}

export function cloneBoard(board: Board): Board {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

export function createInitialOjamaPool(): OjamaPool {
  return {
    OJL: 4,
    OJJ: 4,
    OJS: 4,
    OJZ: 4,
  };
}

export function hasRemainingOjama(pool: OjamaPool): boolean {
  return OJAMA_TYPES.some((t) => pool[t] > 0);
}

/**
 * Generates a 24-card deck (3 of each of the 7 standard Tetriminos + 3 random distinct extras),
 * shuffles it, and removes 1 card face-down, leaving 23 cards for the match.
 */
export function createDeck(rng: () => number = Math.random): TetriminoType[] {
  const deck: TetriminoType[] = [];
  for (const t of TETRIMINO_TYPES) {
    deck.push(t, t, t);
  }
  // Pick 3 distinct extra cards to reach 24
  const extras = [...TETRIMINO_TYPES];
  for (let i = extras.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [extras[i], extras[j]] = [extras[j], extras[i]];
  }
  deck.push(extras[0], extras[1], extras[2]);

  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  // Remove 1 card face-down -> 23 rounds
  return deck.slice(0, TOTAL_ROUNDS);
}

export interface DropSimulation {
  valid: boolean;
  landingRow: number;
  cells: CellCoord[];
  overflow: boolean;
}

/**
 * Simulates a strict vertical tabletop drop from above the top of the 8x16 board.
 * Pieces cannot tuck into overhangs.
 */
export function simulateDrop(
  board: Board,
  type: PieceType,
  rotation: Rotation,
  col: number
): DropSimulation {
  const shape = getPieceCells(type, rotation);
  const { width, height } = getPieceDimensions(type, rotation);

  if (!Number.isInteger(col) || col < 0 || col + width > BOARD_WIDTH) {
    return { valid: false, landingRow: -height, cells: [], overflow: false };
  }

  const canPlaceAt = (topRow: number): boolean => {
    for (const c of shape) {
      const r = topRow + c.row;
      const x = col + c.col;
      if (r >= BOARD_HEIGHT) return false;
      if (r >= 0 && board[r][x] !== null) return false;
    }
    return true;
  };

  let topRow = -height;
  while (canPlaceAt(topRow + 1)) {
    topRow++;
  }

  const cells = shape.map((c) => ({ row: topRow + c.row, col: col + c.col }));
  const overflow = cells.some((c) => c.row < 0);

  return {
    valid: true,
    landingRow: topRow,
    cells,
    overflow,
  };
}

export interface ApplyDropResult {
  valid: boolean;
  board: Board;
  triggeredStars: string[];
  newlyTriggeredStars: string[];
  neutralizedStars: string[];
  cells: CellCoord[];
  overflow: boolean;
}

export function applyDrop(
  board: Board,
  triggeredStars: string[],
  type: PieceType,
  rotation: Rotation,
  col: number,
  pieceId: number,
  canTriggerStars: boolean = true,
  starPositions: CellCoord[] = STAR_POSITIONS
): ApplyDropResult {
  const sim = simulateDrop(board, type, rotation, col);
  if (!sim.valid) {
    return {
      valid: false,
      board: cloneBoard(board),
      triggeredStars: [...triggeredStars],
      newlyTriggeredStars: [],
      neutralizedStars: [],
      cells: [],
      overflow: false,
    };
  }

  const nextBoard = cloneBoard(board);
  const starKeySet = getStarKeySet(starPositions);
  const starSet = new Set(triggeredStars);
  const newlyTriggeredStars: string[] = [];
  const neutralizedStars: string[] = [];

  for (const c of sim.cells) {
    if (c.row >= 0 && c.row < BOARD_HEIGHT) {
      nextBoard[c.row][c.col] = { type, pieceId };
      const key = starKey(c.row, c.col);
      if (starKeySet.has(key) && !starSet.has(key)) {
        starSet.add(key);
        if (canTriggerStars) {
          newlyTriggeredStars.push(key);
        } else {
          // Ojama covers opponent's star: neutralize it without granting an attack
          neutralizedStars.push(key);
        }
      }
    }
  }

  return {
    valid: true,
    board: nextBoard,
    triggeredStars: Array.from(starSet),
    newlyTriggeredStars,
    neutralizedStars,
    cells: sim.cells.filter((c) => c.row >= 0),
    overflow: sim.overflow,
  };
}

/**
 * Tabletop scoring: completed rows stay on the board.
 * Each contiguous run of n completed rows awards n^2 points (1, 4, 9, 16...).
 */
export function calculateScore(board: Board): ScoreBreakdown {
  const completedRows: number[] = [];
  for (let r = 0; r < BOARD_HEIGHT; r++) {
    if (board[r].every((cell) => cell !== null)) {
      completedRows.push(r);
    }
  }

  const runs: ScoreRun[] = [];
  let total = 0;

  let i = 0;
  while (i < completedRows.length) {
    const startRow = completedRows[i];
    let length = 1;
    while (i + length < completedRows.length && completedRows[i + length] === startRow + length) {
      length++;
    }
    const points = length * length;
    runs.push({ startRow, length, points });
    total += points;
    i += length;
  }

  return { total, completedRows, runs };
}

export function resolveWinner(p1: PlayerPublicState, p2: PlayerPublicState): GameWinner {
  // Decision #1: Overflow is an instant loss (if only one player overflowed)
  if (p1.overflowed && !p2.overflowed) {
    return { winnerId: p2.id, winnerName: p2.name, reason: 'overflow' };
  }
  if (p2.overflowed && !p1.overflowed) {
    return { winnerId: p1.id, winnerName: p1.name, reason: 'overflow' };
  }

  // Otherwise compare total score
  if (p1.score.total > p2.score.total) {
    return { winnerId: p1.id, winnerName: p1.name, reason: 'score' };
  }
  if (p2.score.total > p1.score.total) {
    return { winnerId: p2.id, winnerName: p2.name, reason: 'score' };
  }

  // Tiebreaker 1: remaining White Minos
  if (p1.whiteMinosLeft > p2.whiteMinosLeft) {
    return { winnerId: p1.id, winnerName: p1.name, reason: 'tiebreaker_white' };
  }
  if (p2.whiteMinosLeft > p1.whiteMinosLeft) {
    return { winnerId: p2.id, winnerName: p2.name, reason: 'tiebreaker_white' };
  }

  // Tiebreaker 2: longest contiguous completed run
  const maxRun1 = p1.score.runs.reduce((m, r) => Math.max(m, r.length), 0);
  const maxRun2 = p2.score.runs.reduce((m, r) => Math.max(m, r.length), 0);
  if (maxRun1 > maxRun2) {
    return { winnerId: p1.id, winnerName: p1.name, reason: 'tiebreaker_run' };
  }
  if (maxRun2 > maxRun1) {
    return { winnerId: p2.id, winnerName: p2.name, reason: 'tiebreaker_run' };
  }

  return { winnerId: null, winnerName: null, reason: 'draw' };
}

// ============================================================
// Heuristic AI for VS_AI mode and timeout fallback
// ============================================================

function evaluateBoardHeuristic(board: Board, newlyTriggeredStars: number): number {
  const score = calculateScore(board).total;

  // Column heights & holes
  const heights: number[] = [];
  let holes = 0;
  for (let c = 0; c < BOARD_WIDTH; c++) {
    let top = BOARD_HEIGHT;
    for (let r = 0; r < BOARD_HEIGHT; r++) {
      if (board[r][c] !== null) {
        top = r;
        break;
      }
    }
    const h = BOARD_HEIGHT - top;
    heights.push(h);
    for (let r = top + 1; r < BOARD_HEIGHT; r++) {
      if (board[r][c] === null) holes++;
    }
  }

  let bumpiness = 0;
  for (let c = 0; c < BOARD_WIDTH - 1; c++) {
    bumpiness += Math.abs(heights[c] - heights[c + 1]);
  }
  const maxHeight = Math.max(...heights);

  // Near-complete rows (7/8 filled) are valuable
  let nearComplete = 0;
  for (let r = 0; r < BOARD_HEIGHT; r++) {
    const filled = board[r].filter((cell) => cell !== null).length;
    if (filled === BOARD_WIDTH - 1) nearComplete++;
  }

  return (
    score * 12 +
    newlyTriggeredStars * 9 +
    nearComplete * 2.5 -
    holes * 6.5 -
    bumpiness * 1.1 -
    maxHeight * 1.6 -
    (maxHeight >= 13 ? (maxHeight - 12) * 15 : 0)
  );
}

export function chooseAiMove(
  board: Board,
  triggeredStars: string[],
  playPiece: TetriminoType,
  holdPiece: TetriminoType | null,
  whiteMinosLeft: number,
  starPositions: CellCoord[] = STAR_POSITIONS
): MoveSubmission {
  let bestMove: MoveSubmission = { useHold: false, col: 0, rotation: 0, whiteMinoCol: null };
  let bestVal = -Infinity;

  const tryMainPiece = (
    baseBoard: Board,
    baseStars: string[],
    piece: TetriminoType,
    useHold: boolean,
    whiteMinoCol: number | null,
    bonusPenalty: number
  ) => {
    for (let rot = 0 as Rotation; rot < 4; rot = (rot + 1) as Rotation) {
      const { width } = getPieceDimensions(piece, rot);
      for (let col = 0; col <= BOARD_WIDTH - width; col++) {
        const res = applyDrop(baseBoard, baseStars, piece, rot, col, 999, true, starPositions);
        if (!res.valid) continue;
        const val = res.overflow
          ? -100000
          : evaluateBoardHeuristic(res.board, res.newlyTriggeredStars.length) - bonusPenalty;
        if (val > bestVal) {
          bestVal = val;
          bestMove = { useHold, col, rotation: rot, whiteMinoCol };
        }
      }
    }
  };

  // Option 1: Drop PLAY piece directly
  tryMainPiece(board, triggeredStars, playPiece, false, null, 0);

  // Option 2: Swap with HOLD piece if available
  if (holdPiece !== null) {
    tryMainPiece(board, triggeredStars, holdPiece, true, null, 0.5);
  } else {
    // Only store into empty HOLD (skipping a drop) if the board already has substantial blocks
    // and dropping playPiece would be catastrophically bad (e.g. near overflow or multiple deep holes).
    const filledCells = board.reduce((acc, row) => acc + row.filter((c) => c !== null).length, 0);
    if (filledCells >= 16) {
      const skipVal = evaluateBoardHeuristic(board, 0) - 22.0;
      if (skipVal > bestVal) {
        bestVal = skipVal;
        bestMove = { useHold: true, col: 0, rotation: 0, whiteMinoCol: null };
      }
    }
  }

  // Option 3: Try using 1 White Mino to REPLACE the main piece this turn (only in modes where White Minos are enabled)
  if (whiteMinosLeft > 0) {
    for (let wCol = 0; wCol < BOARD_WIDTH; wCol++) {
      const wRes = applyDrop(board, triggeredStars, 'W', 0, wCol, 998, true, starPositions);
      if (!wRes.valid || wRes.overflow) continue;
      // Only spend a White Mino if it directly increases score (completes a row)
      const beforeScore = calculateScore(board).total;
      const afterScore = calculateScore(wRes.board).total;
      if (afterScore > beforeScore) {
        const val = evaluateBoardHeuristic(wRes.board, wRes.newlyTriggeredStars.length) - 4.0;
        if (val > bestVal) {
          bestVal = val;
          bestMove = { useHold: false, col: 0, rotation: 0, whiteMinoCol: wCol };
        }
      }
    }
  }

  return bestMove;
}

export function chooseAiOjama(opponentBoard: Board, ojamaPool: OjamaPool): OjamaSubmission | null {
  const available = OJAMA_TYPES.filter((t) => ojamaPool[t] > 0);
  if (available.length === 0) return null;

  let best: OjamaSubmission = { ojamaType: available[0], col: 0, rotation: 0 };
  let worstForOpponent = Infinity;

  for (const ojamaType of available) {
    for (let rot = 0 as Rotation; rot < 4; rot = (rot + 1) as Rotation) {
      const { width } = getPieceDimensions(ojamaType, rot);
      for (let col = 0; col <= BOARD_WIDTH - width; col++) {
        const res = applyDrop(opponentBoard, [], ojamaType, rot, col, 999, false);
        if (!res.valid) continue;
        // If we can cause opponent overflow, take it immediately!
        if (res.overflow) {
          return { ojamaType, col, rotation: rot };
        }
        const oppVal = evaluateBoardHeuristic(res.board, 0);
        if (oppVal < worstForOpponent) {
          worstForOpponent = oppVal;
          best = { ojamaType, col, rotation: rot };
        }
      }
    }
  }

  return best;
}
