import React from 'react';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  Board,
  CellCoord,
  PIECE_META,
  PieceType,
  STAR_POSITIONS,
  getStarKeySet,
  starKey,
} from '@tetris-bg/shared';

export interface GhostPreview {
  type: PieceType;
  cells: CellCoord[];
  overflow: boolean;
}

interface BoardViewProps {
  board: Board;
  starPositions?: CellCoord[];
  triggeredStars: string[];
  completedRows: number[];
  lastDropCells: CellCoord[];
  ghost?: GhostPreview | null;
  secondaryGhost?: GhostPreview | null;
  interactive?: boolean;
  hoverCol?: number | null;
  onHoverCol?: (col: number) => void;
  onClickCol?: (col: number) => void;
  onDoubleClickCol?: (col: number) => void;
  onRightClick?: () => void;
  compact?: boolean;
}

const StarburstIcon: React.FC<{ spent: boolean }> = ({ spent }) => (
  <svg
    className={`star-marker-svg ${spent ? 'spent' : ''}`}
    viewBox="0 0 24 24"
    width="17"
    height="17"
    aria-hidden="true"
  >
    <path
      fill="currentColor"
      d="M12 1.5l1.9 4.7 4.7-2.2-1.4 4.9 5.1 1.1-4.1 3.1 3.1 4.2-5.1-.5.2 5.2-4.4-3.2-4.4 3.2.2-5.2-5.1.5 3.1-4.2-4.1-3.1 5.1-1.1-1.4-4.9 4.7 2.2z"
    />
  </svg>
);

export const BoardView: React.FC<BoardViewProps> = ({
  board,
  starPositions = STAR_POSITIONS,
  triggeredStars,
  completedRows,
  lastDropCells,
  ghost,
  secondaryGhost,
  interactive = false,
  hoverCol = null,
  onHoverCol,
  onClickCol,
  onDoubleClickCol,
  onRightClick,
  compact = false,
}) => {
  const starKeySet = getStarKeySet(starPositions);
  const starTriggeredSet = new Set(triggeredStars);
  const completedRowSet = new Set(completedRows);
  const lastDropSet = new Set(lastDropCells.map((c) => `${c.row},${c.col}`));

  const ghostMap = new Map<string, { type: PieceType; overflow: boolean }>();
  if (secondaryGhost) {
    for (const c of secondaryGhost.cells) {
      if (c.row >= 0 && c.row < BOARD_HEIGHT) {
        ghostMap.set(`${c.row},${c.col}`, {
          type: secondaryGhost.type,
          overflow: secondaryGhost.overflow,
        });
      }
    }
  }
  if (ghost) {
    for (const c of ghost.cells) {
      if (c.row >= 0 && c.row < BOARD_HEIGHT) {
        ghostMap.set(`${c.row},${c.col}`, {
          type: ghost.type,
          overflow: ghost.overflow,
        });
      }
    }
  }

  return (
    <div className="board-stand">
      <div className="board-acrylic-shell">
        <div className="board-top-line" title="頂部警戒線：超出此線即判負" />
        <div
          className={`board-grid ${interactive ? 'interactive' : ''}`}
          style={compact ? ({ '--cell-size': '26px' } as React.CSSProperties) : undefined}
          onContextMenu={(e) => {
            if (interactive && onRightClick) {
              e.preventDefault();
              onRightClick();
            }
          }}
        >
          {Array.from({ length: BOARD_HEIGHT }).map((_, row) =>
            Array.from({ length: BOARD_WIDTH }).map((__, col) => {
              const cell = board[row][col];
              const key = starKey(row, col);
              const isStar = starKeySet.has(key);
              const isStarSpent = starTriggeredSet.has(key);
              const isRowComplete = completedRowSet.has(row);
              const isNewlyDropped = lastDropSet.has(`${row},${col}`);
              const ghostCell = ghostMap.get(`${row},${col}`);

              const meta = cell ? PIECE_META[cell.type] : null;
              const ghostMeta = ghostCell ? PIECE_META[ghostCell.type] : null;

              return (
                <div
                  key={`${row}-${col}`}
                  className={`board-cell ${isRowComplete ? 'row-complete' : ''} ${
                    interactive && hoverCol === col ? 'col-hover' : ''
                  }`}
                  onMouseEnter={() => interactive && onHoverCol?.(col)}
                  onClick={() => interactive && onClickCol?.(col)}
                  onDoubleClick={() => interactive && onDoubleClickCol?.(col)}
                >
                  {isStar && (
                    <div className="star-marker">
                      <StarburstIcon spent={isStarSpent} />
                    </div>
                  )}

                  {cell && meta && (
                    <div
                      className={`acrylic-block ${meta.isOjama ? 'ojama' : ''} ${
                        meta.isWhite ? 'white-mino' : ''
                      } ${isNewlyDropped ? 'newly-dropped' : ''}`}
                      style={
                        {
                          '--blk-color': meta.color,
                          '--blk-highlight': meta.highlight,
                          '--blk-border': meta.border,
                        } as React.CSSProperties
                      }
                    />
                  )}

                  {!cell && ghostCell && ghostMeta && (
                    <div
                      className={`ghost-block ${ghostCell.overflow ? 'overflow-warn' : ''}`}
                      style={{
                        borderColor: ghostMeta.border,
                        backgroundColor: `${ghostMeta.color}55`,
                      }}
                    />
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Iconic MegaHouse Cobalt Blue Plastic Base */}
      <div className="board-blue-base">
        <div className="base-clamp left" />
        <div className="base-bar" />
        <div className="base-clamp right" />
      </div>
    </div>
  );
};
