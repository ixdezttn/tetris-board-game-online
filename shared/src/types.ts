export const BOARD_WIDTH = 8;
export const BOARD_HEIGHT = 16;
export const TOTAL_ROUNDS = 23;
export const INITIAL_WHITE_MINOS = 2;

export type TetriminoType = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
export type OjamaType = 'OJL' | 'OJJ' | 'OJS' | 'OJZ';
export type PieceType = TetriminoType | 'W' | OjamaType;
export type Rotation = 0 | 1 | 2 | 3;
export type StarVariant = 'A' | 'B';

export interface CellCoord {
  row: number;
  col: number;
}

export interface CellValue {
  type: PieceType;
  pieceId: number;
}

export type Board = (CellValue | null)[][];

export interface ScoreRun {
  startRow: number;
  length: number;
  points: number;
}

export interface ScoreBreakdown {
  total: number;
  completedRows: number[];
  runs: ScoreRun[];
}

export interface MoveSubmission {
  useHold: boolean;
  col: number;
  rotation: Rotation;
  whiteMinoCol?: number | null;
}

export interface OjamaSubmission {
  ojamaType: OjamaType;
  col: number;
  rotation: Rotation;
}

export type OjamaPool = Record<OjamaType, number>;

export type GameMode = 'ONLINE_2P' | 'VS_AI' | 'SOLO';
export type GamePhase = 'LOBBY' | 'PLAYING' | 'AI_TURN' | 'OJAMA_ATTACK' | 'GAME_OVER';

export interface AiShowcaseState {
  kind: 'MOVE' | 'OJAMA';
  pieceType: PieceType | null; // null if storing into empty HOLD
  targetCol: number;
  targetRotation: Rotation;
  useHold?: boolean;
  whiteMinoCol?: number | null;
  startedAt: number;
  stepIntervalMs: number;
}

export interface PlayerPublicState {
  id: string;
  name: string;
  slot: 0 | 1;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  board: Board;
  triggeredStars: string[];
  holdPiece: TetriminoType | null;
  whiteMinosLeft: number;
  score: ScoreBreakdown;
  overflowed: boolean;
  submittedMove: boolean;
  pendingOjamaAttacks: number;
  lastDropCells: CellCoord[];
}

export interface GameWinner {
  winnerId: string | null; // null means draw
  winnerName: string | null;
  reason: 'score' | 'overflow' | 'tiebreaker_white' | 'tiebreaker_run' | 'draw' | 'forfeit' | 'solo_complete';
}

export interface RoomPublicState {
  roomCode: string;
  mode: GameMode;
  phase: GamePhase;
  ojamaEnabled: boolean;
  starVariant: StarVariant;
  starPositions: CellCoord[];
  roundIndex: number; // 0..22
  totalRounds: number;
  playPiece: TetriminoType | null;
  nextPiece: TetriminoType | null;
  ojamaPool: OjamaPool;
  players: PlayerPublicState[];
  turnDeadline: number | null; // epoch ms
  turnTimeSeconds: number;
  ojamaAttackerIds: string[]; // players who currently need to throw ojama
  aiShowcase: AiShowcaseState | null;
  winner: GameWinner | null;
  lastEventMessage: string | null;
}
