import { CellCoord, OjamaType, PieceType, Rotation, TetriminoType } from './types.js';

export const TETRIMINO_TYPES: TetriminoType[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
export const OJAMA_TYPES: OjamaType[] = ['OJL', 'OJJ', 'OJS', 'OJZ'];

const BASE_SHAPES: Record<PieceType, [number, number][]> = {
  // Standard 7 Tetriminos
  I: [
    [0, 0],
    [0, 1],
    [0, 2],
    [0, 3],
  ],
  O: [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ],
  T: [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, 2],
  ],
  S: [
    [0, 1],
    [0, 2],
    [1, 0],
    [1, 1],
  ],
  Z: [
    [0, 0],
    [0, 1],
    [1, 1],
    [1, 2],
  ],
  J: [
    [0, 0],
    [1, 0],
    [1, 1],
    [1, 2],
  ],
  L: [
    [0, 2],
    [1, 0],
    [1, 1],
    [1, 2],
  ],
  // White Mino (1x1 gap filler)
  W: [[0, 0]],
  // 4 Black Ojama Minos (MegaHouse official: Black L, J, S, Z)
  OJL: [
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 0],
  ],
  OJJ: [
    [0, 0],
    [1, 0],
    [1, 1],
    [1, 2],
  ],
  OJS: [
    [0, 1],
    [0, 2],
    [1, 0],
    [1, 1],
  ],
  OJZ: [
    [0, 0],
    [0, 1],
    [1, 1],
    [1, 2],
  ],
};

export interface PieceMeta {
  name: string;
  shortLabel: string;
  color: string;
  highlight: string;
  border: string;
  isOjama?: boolean;
  isWhite?: boolean;
}

export const PIECE_META: Record<PieceType, PieceMeta> = {
  I: { name: 'I-Mino', shortLabel: 'I', color: '#1aa6e8', highlight: '#7cd8ff', border: '#0b71ad' },
  O: { name: 'O-Mino', shortLabel: 'O', color: '#f7df2c', highlight: '#fff79e', border: '#c4a800' },
  T: { name: 'T-Mino', shortLabel: 'T', color: '#8f3cc9', highlight: '#ca94f5', border: '#5c1e8c' },
  S: { name: 'S-Mino', shortLabel: 'S', color: '#1db954', highlight: '#79eb9e', border: '#0f7d36' },
  Z: { name: 'Z-Mino', shortLabel: 'Z', color: '#e62253', highlight: '#ff7d9d', border: '#a30f35' },
  J: { name: 'J-Mino', shortLabel: 'J', color: '#3352b8', highlight: '#7d98f0', border: '#1d327a' },
  L: { name: 'L-Mino', shortLabel: 'L', color: '#f2871d', highlight: '#ffc27d', border: '#b85a06' },
  W: {
    name: '白ミノ (1×1 補洞)',
    shortLabel: '白',
    color: '#f5f7fc',
    highlight: '#ffffff',
    border: '#b8c4d9',
    isWhite: true,
  },
  OJL: {
    name: 'オジャマ・L型',
    shortLabel: '黑L',
    color: '#22242a',
    highlight: '#595f6e',
    border: '#0c0d10',
    isOjama: true,
  },
  OJJ: {
    name: 'オジャマ・J型',
    shortLabel: '黑J',
    color: '#22242a',
    highlight: '#595f6e',
    border: '#0c0d10',
    isOjama: true,
  },
  OJS: {
    name: 'オジャマ・S型',
    shortLabel: '黑S',
    color: '#22242a',
    highlight: '#595f6e',
    border: '#0c0d10',
    isOjama: true,
  },
  OJZ: {
    name: 'オジャマ・Z型',
    shortLabel: '黑Z',
    color: '#22242a',
    highlight: '#595f6e',
    border: '#0c0d10',
    isOjama: true,
  },
};

function rotateOnceCW(coords: [number, number][]): [number, number][] {
  // (r, c) -> (c, -r) then normalize minRow & minCol to 0
  const rotated = coords.map(([r, c]): [number, number] => [c, -r]);
  const minR = Math.min(...rotated.map(([r]) => r));
  const minC = Math.min(...rotated.map(([, c]) => c));
  return rotated.map(([r, c]) => [r - minR, c - minC]);
}

export function getPieceCells(type: PieceType, rotation: Rotation): CellCoord[] {
  let coords = BASE_SHAPES[type].map(([r, c]): [number, number] => [r, c]);
  const steps = ((rotation % 4) + 4) % 4;
  for (let i = 0; i < steps; i++) {
    coords = rotateOnceCW(coords);
  }
  return coords
    .map(([row, col]) => ({ row, col }))
    .sort((a, b) => a.row - b.row || a.col - b.col);
}

export function getPieceDimensions(type: PieceType, rotation: Rotation): { width: number; height: number } {
  const cells = getPieceCells(type, rotation);
  const maxR = Math.max(...cells.map((c) => c.row));
  const maxC = Math.max(...cells.map((c) => c.col));
  return { width: maxC + 1, height: maxR + 1 };
}
