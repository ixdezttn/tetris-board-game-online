import React from 'react';
import { PIECE_META, PieceType, Rotation, getPieceCells, getPieceDimensions } from '@tetris-bg/shared';

interface MiniPieceProps {
  type: PieceType | null;
  rotation?: Rotation;
  cellSize?: number;
}

export const MiniPiece: React.FC<MiniPieceProps> = ({ type, rotation = 0, cellSize = 15 }) => {
  if (!type) {
    return (
      <div className="mini-piece-grid" style={{ color: '#94a3b8', fontSize: 12, fontWeight: 600 }}>
        空
      </div>
    );
  }

  const cells = getPieceCells(type, rotation);
  const { width, height } = getPieceDimensions(type, rotation);
  const meta = PIECE_META[type];
  const cellSet = new Set(cells.map((c) => `${c.row},${c.col}`));

  return (
    <div
      className="mini-piece-grid"
      style={{
        gridTemplateColumns: `repeat(${width}, ${cellSize}px)`,
        gridTemplateRows: `repeat(${height}, ${cellSize}px)`,
      }}
    >
      {Array.from({ length: height }).map((_, r) =>
        Array.from({ length: width }).map((__, c) => {
          const filled = cellSet.has(`${r},${c}`);
          return (
            <div
              key={`${r}-${c}`}
              className={`mini-cell ${filled ? 'filled' : ''}`}
              style={
                filled
                  ? ({
                      width: cellSize,
                      height: cellSize,
                      '--blk-color': meta.color,
                      '--blk-highlight': meta.highlight,
                      '--blk-border': meta.border,
                    } as React.CSSProperties)
                  : { width: cellSize, height: cellSize }
              }
            />
          );
        })
      )}
    </div>
  );
};
