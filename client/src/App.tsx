import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  BOARD_WIDTH,
  GameMode,
  MoveSubmission,
  OJAMA_TYPES,
  OjamaSubmission,
  OjamaType,
  PIECE_META,
  RoomPublicState,
  Rotation,
  applyDrop,
  getPieceDimensions,
  simulateDrop,
} from '@tetris-bg/shared';
import {
  Bot,
  Check,
  Clock,
  Copy,
  Flame,
  LogOut,
  RotateCcw,
  RotateCw,
  ShieldAlert,
  Sparkles,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BoardView, GhostPreview } from './components/BoardView';
import { MiniPiece } from './components/MiniPiece';
import { sound } from './sound';

function getOrCreateSessionId(): string {
  const key = 'tetris_bg_session_id';
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `p_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

export default function App() {
  const sessionId = useMemo(() => getOrCreateSessionId(), []);
  const socketRef = useRef<Socket | null>(null);

  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomPublicState | null>(null);
  const [playerName, setPlayerName] = useState(() => localStorage.getItem('tetris_bg_name') || '玩家');
  const [joinCode, setJoinCode] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').toUpperCase();
  });
  const [turnTimeSeconds, setTurnTimeSeconds] = useState(60);
  const [ojamaEnabled, setOjamaEnabled] = useState(true);
  const [muted, setMuted] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Local interactive turn state (PLAYING phase)
  const [col, setCol] = useState(2);
  const [rotation, setRotation] = useState<Rotation>(0);
  const [useHold, setUseHold] = useState(false);
  const [whiteMinoMode, setWhiteMinoMode] = useState(false);

  // Local interactive state (OJAMA_ATTACK phase)
  const [ojamaType, setOjamaType] = useState<OjamaType>('OJL');
  const [ojamaCol, setOjamaCol] = useState(2);
  const [ojamaRotation, setOjamaRotation] = useState<Rotation>(0);

  // Live animated AI preview state (movement & rotation showcase)
  const [aiAnimFrame, setAiAnimFrame] = useState<{
    kind: 'MOVE' | 'OJAMA';
    col: number;
    rotation: Rotation;
    showWhite: boolean;
  } | null>(null);

  // Countdown tick
  const [nowMs, setNowMs] = useState(Date.now());
  const prevPhaseRef = useRef<string | null>(null);
  const prevRoundRef = useRef<number>(-1);
  const prevAiShowcaseRef = useRef<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  useEffect(() => {
    localStorage.setItem('tetris_bg_name', playerName);
  }, [playerName]);

  useEffect(() => {
    const socket = io({
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('room_state', (state: RoomPublicState) => {
      setRoom(state);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  // Timer tick
  useEffect(() => {
    if (!room?.turnDeadline) return;
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [room?.turnDeadline]);

  const me = useMemo(
    () => room?.players.find((p) => p.id === sessionId) ?? null,
    [room, sessionId]
  );
  const opponent = useMemo(
    () => room?.players.find((p) => p.id !== sessionId) ?? null,
    [room, sessionId]
  );

  // Reset local controls when entering a new round or phase, and play audio cues
  useEffect(() => {
    if (!room) return;
    const prevPhase = prevPhaseRef.current;
    const prevRound = prevRoundRef.current;

    if (room.phase === 'PLAYING' && (prevRound !== room.roundIndex || prevPhase !== 'PLAYING')) {
      setUseHold(false);
      setWhiteMinoMode(false);
      setRotation(0);
      setCol(2);
      if (prevPhase === 'PLAYING' || prevPhase === 'OJAMA_ATTACK') {
        sound.drop();
      }
    }

    if (room.phase === 'OJAMA_ATTACK' && prevPhase !== 'OJAMA_ATTACK') {
      sound.starTrigger();
      // Select first available ojama type
      const firstAvail = OJAMA_TYPES.find((t) => room.ojamaPool[t] > 0);
      if (firstAvail) setOjamaType(firstAvail);
      setOjamaRotation(0);
      setOjamaCol(2);
    }

    if (room.phase === 'GAME_OVER' && prevPhase !== 'GAME_OVER') {
      sound.win();
    }

    // Play landing sound right when AI showcase finishes and commits drop
    const hadShowcase = prevAiShowcaseRef.current;
    const hasShowcase = Boolean(room.aiShowcase);
    if (hadShowcase && !hasShowcase) {
      if (room.phase === 'OJAMA_ATTACK') {
        sound.ojamaHit();
      } else {
        sound.drop();
      }
    }
    prevAiShowcaseRef.current = hasShowcase;

    prevPhaseRef.current = room.phase;
    prevRoundRef.current = room.roundIndex;
  }, [room]);

  // Animate AI step-by-step rotation and column movement when room.aiShowcase is active
  useEffect(() => {
    const showcase = room?.aiShowcase;
    if (!showcase) {
      setAiAnimFrame(null);
      return;
    }

    const timers: number[] = [];
    const { kind, pieceType, targetCol, targetRotation, whiteMinoCol, stepIntervalMs } = showcase;

    if (!pieceType) {
      // Storing into empty HOLD
      setAiAnimFrame({ kind, col: 0, rotation: 0, showWhite: whiteMinoCol != null });
      return;
    }

    const frames: { col: number; rotation: Rotation; showWhite: boolean; soundKind: 'rotate' | 'click' | 'none' }[] = [];
    const startCol = Math.min(2, BOARD_WIDTH - getPieceDimensions(pieceType, 0).width);

    if (whiteMinoCol != null) {
      frames.push({ col: startCol, rotation: 0, showWhite: true, soundKind: 'click' });
    }

    // Initial appearance at center
    let curCol = startCol;
    let curRot: Rotation = 0;
    frames.push({ col: curCol, rotation: curRot, showWhite: whiteMinoCol != null, soundKind: 'none' });

    // Step rotations
    for (let r = 1; r <= targetRotation; r++) {
      curRot = r as Rotation;
      const maxC = BOARD_WIDTH - getPieceDimensions(pieceType, curRot).width;
      curCol = Math.min(curCol, maxC);
      frames.push({ col: curCol, rotation: curRot, showWhite: whiteMinoCol != null, soundKind: 'rotate' });
    }

    // Step columns toward targetCol
    while (curCol !== targetCol) {
      curCol += curCol < targetCol ? 1 : -1;
      frames.push({ col: curCol, rotation: curRot, showWhite: whiteMinoCol != null, soundKind: 'click' });
    }

    const introDelay = kind === 'MOVE' ? 360 : 280;
    frames.forEach((frame, idx) => {
      const id = window.setTimeout(() => {
        setAiAnimFrame({
          kind,
          col: frame.col,
          rotation: frame.rotation,
          showWhite: frame.showWhite,
        });
        if (frame.soundKind === 'rotate') sound.rotate();
        else if (frame.soundKind === 'click') sound.click();
      }, introDelay + idx * stepIntervalMs);
      timers.push(id);
    });

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [room?.aiShowcase]);

  // Determine active piece to drop in PLAYING phase
  const isStoringIntoEmptyHold = Boolean(useHold && me && me.holdPiece === null);
  const activeMainPiece = useMemo(() => {
    if (!room?.playPiece || !me) return null;
    if (useHold) {
      return me.holdPiece; // null if storing into empty hold
    }
    return room.playPiece;
  }, [room?.playPiece, me, useHold]);

  // Keep col clamped within valid bounds for current piece & rotation (or 1-wide White Block)
  useEffect(() => {
    if (whiteMinoMode) {
      const maxCol = BOARD_WIDTH - 1;
      if (col > maxCol) setCol(maxCol);
      return;
    }
    if (!activeMainPiece) return;
    const { width } = getPieceDimensions(activeMainPiece, rotation);
    const maxCol = BOARD_WIDTH - width;
    if (col > maxCol) setCol(maxCol);
  }, [whiteMinoMode, activeMainPiece, rotation, col]);

  useEffect(() => {
    const { width } = getPieceDimensions(ojamaType, ojamaRotation);
    const maxCol = BOARD_WIDTH - width;
    if (ojamaCol > maxCol) setOjamaCol(maxCol);
  }, [ojamaType, ojamaRotation, ojamaCol]);

  // Compute preview ghosts on my board (White Mino replaces the main piece when whiteMinoMode is active)
  const myPreviews = useMemo((): {
    whiteGhost: GhostPreview | null;
    mainGhost: GhostPreview | null;
    willOverflow: boolean;
  } => {
    if (!room || room.phase !== 'PLAYING' || !me || me.submittedMove) {
      return { whiteGhost: null, mainGhost: null, willOverflow: false };
    }

    if (whiteMinoMode && room.ojamaEnabled && me.whiteMinosLeft > 0) {
      const clampedWCol = Math.min(BOARD_WIDTH - 1, Math.max(0, col));
      const hoverW = simulateDrop(me.board, 'W', 0, clampedWCol);
      return {
        whiteGhost: hoverW.valid ? { type: 'W', cells: hoverW.cells, overflow: hoverW.overflow } : null,
        mainGhost: null,
        willOverflow: hoverW.overflow,
      };
    }

    if (!activeMainPiece) {
      return { whiteGhost: null, mainGhost: null, willOverflow: false };
    }

    const { width } = getPieceDimensions(activeMainPiece, rotation);
    const clampedCol = Math.max(0, Math.min(BOARD_WIDTH - width, col));
    const sim = simulateDrop(me.board, activeMainPiece, rotation, clampedCol);

    return {
      whiteGhost: null,
      mainGhost: sim.valid
        ? { type: activeMainPiece, cells: sim.cells, overflow: sim.overflow }
        : null,
      willOverflow: sim.overflow,
    };
  }, [room, me, whiteMinoMode, activeMainPiece, rotation, col]);

  // Compute AI animated preview ghosts (on opponent's board for MOVE, or on my board for OJAMA)
  const aiMovePreviews = useMemo((): { whiteGhost: GhostPreview | null; mainGhost: GhostPreview | null } => {
    const sc = room?.aiShowcase;
    if (!sc || sc.kind !== 'MOVE' || !aiAnimFrame || !opponent) {
      return { whiteGhost: null, mainGhost: null };
    }
    let workingBoard = opponent.board;
    let whiteGhost: GhostPreview | null = null;
    if (aiAnimFrame.showWhite && sc.whiteMinoCol != null) {
      const wSim = simulateDrop(workingBoard, 'W', 0, sc.whiteMinoCol);
      if (wSim.valid) {
        whiteGhost = { type: 'W', cells: wSim.cells, overflow: wSim.overflow };
        workingBoard = applyDrop(workingBoard, opponent.triggeredStars, 'W', 0, sc.whiteMinoCol, 0, false).board;
      }
    }
    if (!sc.pieceType) {
      return { whiteGhost, mainGhost: null };
    }
    const { width } = getPieceDimensions(sc.pieceType, aiAnimFrame.rotation);
    const clampedCol = Math.max(0, Math.min(BOARD_WIDTH - width, aiAnimFrame.col));
    const sim = simulateDrop(workingBoard, sc.pieceType, aiAnimFrame.rotation, clampedCol);
    return {
      whiteGhost,
      mainGhost: sim.valid ? { type: sc.pieceType, cells: sim.cells, overflow: sim.overflow } : null,
    };
  }, [room?.aiShowcase, aiAnimFrame, opponent]);

  const aiOjamaOnMePreview = useMemo((): GhostPreview | null => {
    const sc = room?.aiShowcase;
    if (!sc || sc.kind !== 'OJAMA' || !aiAnimFrame || !me || !sc.pieceType) return null;
    const { width } = getPieceDimensions(sc.pieceType, aiAnimFrame.rotation);
    const clampedCol = Math.max(0, Math.min(BOARD_WIDTH - width, aiAnimFrame.col));
    const sim = simulateDrop(me.board, sc.pieceType, aiAnimFrame.rotation, clampedCol);
    return sim.valid ? { type: sc.pieceType, cells: sim.cells, overflow: sim.overflow } : null;
  }, [room?.aiShowcase, aiAnimFrame, me]);

  // Compute Ojama preview on opponent's board
  const isMyOjamaTurn = Boolean(
    room && room.phase === 'OJAMA_ATTACK' && me && room.ojamaAttackerIds.includes(me.id)
  );

  const ojamaPreview = useMemo((): GhostPreview | null => {
    if (!isMyOjamaTurn || !opponent || !room) return null;
    if (room.ojamaPool[ojamaType] <= 0) return null;
    const { width } = getPieceDimensions(ojamaType, ojamaRotation);
    const clampedCol = Math.max(0, Math.min(BOARD_WIDTH - width, ojamaCol));
    const sim = simulateDrop(opponent.board, ojamaType, ojamaRotation, clampedCol);
    if (!sim.valid) return null;
    return { type: ojamaType, cells: sim.cells, overflow: sim.overflow };
  }, [isMyOjamaTurn, opponent, room, ojamaType, ojamaRotation, ojamaCol]);

  // Actions
  const handleCreateRoom = (mode: GameMode) => {
    socketRef.current?.emit(
      'create_room',
      { sessionId, playerName, mode, turnTimeSeconds, ojamaEnabled },
      (res: { ok: boolean; roomCode?: string; state?: RoomPublicState; error?: string }) => {
        if (!res?.ok) {
          showToast(res?.error || '建立房間失敗');
          return;
        }
        if (res.state) setRoom(res.state);
        if (mode === 'ONLINE_2P' && res.roomCode) {
          const url = new URL(window.location.href);
          url.searchParams.set('room', res.roomCode);
          window.history.replaceState({}, '', url.toString());
        }
      }
    );
  };

  const handleJoinRoom = () => {
    if (!joinCode.trim()) {
      showToast('請輸入 4 碼房號');
      return;
    }
    socketRef.current?.emit(
      'join_room',
      { sessionId, roomCode: joinCode.trim().toUpperCase(), playerName },
      (res: { ok: boolean; state?: RoomPublicState; error?: string }) => {
        if (!res?.ok) {
          showToast(res?.error || '加入房間失敗');
          return;
        }
        if (res.state) setRoom(res.state);
      }
    );
  };

  const handleLeaveRoom = () => {
    socketRef.current?.emit('leave_room');
    setRoom(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  };

  const handleToggleReady = () => {
    if (!me) return;
    sound.click();
    socketRef.current?.emit('set_ready', { ready: !me.ready });
  };

  const handleSubmitMove = useCallback((overrideCol?: number) => {
    if (!room || room.phase !== 'PLAYING' || !me || me.submittedMove) return;

    const targetCol = overrideCol !== undefined ? overrideCol : col;

    if (whiteMinoMode && room.ojamaEnabled && me.whiteMinosLeft > 0) {
      const clampedWCol = Math.max(0, Math.min(BOARD_WIDTH - 1, targetCol));
      const move: MoveSubmission = {
        useHold: false,
        col: 0,
        rotation: 0,
        whiteMinoCol: clampedWCol,
      };
      sound.drop();
      socketRef.current?.emit('submit_move', move, (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) showToast(res?.error || '落子失敗');
      });
      return;
    }

    const clampedCol = activeMainPiece
      ? Math.max(0, Math.min(BOARD_WIDTH - getPieceDimensions(activeMainPiece, rotation).width, targetCol))
      : 0;

    const move: MoveSubmission = {
      useHold,
      col: clampedCol,
      rotation,
      whiteMinoCol: null,
    };

    sound.drop();
    socketRef.current?.emit('submit_move', move, (res: { ok: boolean; error?: string }) => {
      if (!res?.ok) showToast(res?.error || '落子失敗');
    });
  }, [room, me, whiteMinoMode, col, activeMainPiece, rotation, useHold, showToast]);

  const handleSubmitOjama = useCallback((overrideCol?: number) => {
    if (!isMyOjamaTurn || !room) return;
    if (room.ojamaPool[ojamaType] <= 0) {
      showToast('請選擇還有剩餘數量的干擾方塊');
      return;
    }
    const targetCol = overrideCol !== undefined ? overrideCol : ojamaCol;
    const { width } = getPieceDimensions(ojamaType, ojamaRotation);
    const clampedCol = Math.max(0, Math.min(BOARD_WIDTH - width, targetCol));
    const payload: OjamaSubmission = {
      ojamaType,
      col: clampedCol,
      rotation: ojamaRotation,
    };
    sound.ojamaHit();
    socketRef.current?.emit('submit_ojama', payload, (res: { ok: boolean; error?: string }) => {
      if (!res?.ok) showToast(res?.error || '干擾投擲失敗');
    });
  }, [isMyOjamaTurn, room, ojamaType, ojamaRotation, ojamaCol, showToast]);

  const handleRematch = () => {
    sound.click();
    socketRef.current?.emit('rematch');
  };

  const handleCopyInvite = () => {
    if (!room) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', room.roomCode);
    navigator.clipboard.writeText(url.toString()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!room || !me) return;

      if (room.phase === 'PLAYING' && !me.submittedMove) {
        const pieceW = whiteMinoMode
          ? 1
          : activeMainPiece
            ? getPieceDimensions(activeMainPiece, rotation).width
            : 1;
        const maxC = BOARD_WIDTH - pieceW;

        if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          e.preventDefault();
          sound.click();
          setCol((c) => Math.max(0, c - 1));
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          sound.click();
          setCol((c) => Math.min(maxC, c + 1));
        } else if (e.key === 'ArrowUp' || e.key === 'r' || e.key === 'R' || e.key === 'x' || e.key === 'X') {
          e.preventDefault();
          if (!whiteMinoMode && activeMainPiece) {
            sound.rotate();
            setRotation((r) => (((r + 1) % 4) as Rotation));
          }
        } else if (e.key === 'z' || e.key === 'Z') {
          e.preventDefault();
          if (!whiteMinoMode && activeMainPiece) {
            sound.rotate();
            setRotation((r) => (((r + 3) % 4) as Rotation));
          }
        } else if (e.key === 'c' || e.key === 'C' || e.key === 'Shift') {
          e.preventDefault();
          sound.click();
          setWhiteMinoMode(false);
          setUseHold((h) => !h);
        } else if (e.key === 'b' || e.key === 'B') {
          e.preventDefault();
          if (room.ojamaEnabled && me.whiteMinosLeft > 0) {
            sound.click();
            setUseHold(false);
            setWhiteMinoMode((w) => !w);
          }
        } else if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          handleSubmitMove();
        }
      } else if (isMyOjamaTurn) {
        const { width } = getPieceDimensions(ojamaType, ojamaRotation);
        const maxC = BOARD_WIDTH - width;
        if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          e.preventDefault();
          sound.click();
          setOjamaCol((c) => Math.max(0, c - 1));
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          sound.click();
          setOjamaCol((c) => Math.min(maxC, c + 1));
        } else if (e.key === 'ArrowUp' || e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          sound.rotate();
          setOjamaRotation((r) => (((r + 1) % 4) as Rotation));
        } else if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          handleSubmitOjama();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    room,
    me,
    whiteMinoMode,
    activeMainPiece,
    rotation,
    isMyOjamaTurn,
    ojamaType,
    ojamaRotation,
    handleSubmitMove,
    handleSubmitOjama,
  ]);

  const secondsLeft = room?.turnDeadline
    ? Math.max(0, Math.ceil((room.turnDeadline - nowMs) / 1000))
    : null;

  const toggleMute = () => {
    sound.muted = !muted;
    setMuted(!muted);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">T</div>
          <div>
            <h1>俄羅斯方塊桌遊 Online</h1>
            <span>8×16 實體桌遊規則 ・ 連續滿列平方計分 ・ 干擾互害</span>
          </div>
        </div>
        <div className="topbar-actions">
          <span
            className="status-pill"
            style={{
              background: connected ? 'rgba(16,185,129,0.18)' : 'rgba(244,63,94,0.2)',
              color: connected ? '#6ee7b7' : '#fda4af',
            }}
          >
            {connected ? '● 已連線' : '○ 連線中...'}
          </span>
          <button className="btn" onClick={toggleMute} title="音效開關">
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            {muted ? '靜音' : '音效'}
          </button>
          {room && (
            <button className="btn" onClick={handleLeaveRoom}>
              <LogOut size={15} /> 離開房間
            </button>
          )}
        </div>
      </header>

      {/* ==================== HOME SCREEN ==================== */}
      {!room && (
        <div className="home-grid">
          <section className="card">
            <h2>開始遊戲</h2>
            <div className="input-row">
              <input
                className="text-input"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="輸入您的暱稱"
                maxLength={16}
              />
              <select
                className="text-input"
                style={{ maxWidth: 145 }}
                value={turnTimeSeconds}
                onChange={(e) => setTurnTimeSeconds(Number(e.target.value))}
                title="每回合思考限時"
              >
                <option value={30}>限時 30 秒</option>
                <option value={60}>限時 60 秒</option>
                <option value={90}>限時 90 秒</option>
                <option value={0}>不限時間</option>
              </select>
              <select
                className="text-input"
                style={{ maxWidth: 215 }}
                value={ojamaEnabled ? 'on' : 'off'}
                onChange={(e) => setOjamaEnabled(e.target.value === 'on')}
                title="選擇遊戲版本"
              >
                <option value="on">正常版（含干擾＋白方塊＋暫存）</option>
                <option value="off">傳統版（無干擾・無白方塊・僅暫存）</option>
              </select>
            </div>

            <div className="mode-buttons">
              <button
                className="mode-card"
                onClick={() => handleCreateRoom('ONLINE_2P')}
                disabled={!connected}
              >
                <strong>
                  <Users size={16} style={{ verticalAlign: 'text-bottom' }} /> 建立 2 人對戰房
                </strong>
                <small>產生 4 碼房號與邀請連結，與朋友即時連線對決</small>
              </button>

              <button
                className="mode-card"
                onClick={() => handleCreateRoom('VS_AI')}
                disabled={!connected}
              >
                <strong>
                  <Bot size={16} style={{ verticalAlign: 'text-bottom' }} /> 挑戰 AI 對手
                </strong>
                <small>立即開局！內建策略 AI，含完整干擾方塊攻防</small>
              </button>

              <button
                className="mode-card"
                onClick={() => handleCreateRoom('SOLO')}
                disabled={!connected}
              >
                <strong>
                  <User size={16} style={{ verticalAlign: 'text-bottom' }} /> 單人練習模式
                </strong>
                <small>23 回合純粹高分挑戰，熟悉直落與連列計分</small>
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--panel-border)', paddingTop: 14 }}>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>
                已有朋友的房號？直接輸入加入：
              </div>
              <div className="input-row" style={{ marginBottom: 0 }}>
                <input
                  className="text-input"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="輸入 4 碼房號（例如 A7K2）"
                  maxLength={6}
                  onKeyDown={(e) => e.key === 'Enter' && handleJoinRoom()}
                />
                <button className="btn btn-primary" onClick={handleJoinRoom} disabled={!connected}>
                  加入房間
                </button>
              </div>
            </div>
          </section>

          <section className="card">
            <h2>桌遊規則速覽</h2>
            <ul className="rules-list">
              <li>
                <strong>8×16 透明立盤・不消行</strong>：雙方每回合同步取得相同的方塊卡（24 張抽 23 張），從頂部垂直落下且<strong>不可鏡像翻轉</strong>，排滿橫列後不會消除。
              </li>
              <li>
                <strong>連續滿列平方計分</strong>：相鄰的滿列越多倍數越高！1 列 <strong>1 分</strong>、連續 2 列 <strong>4 分</strong>、連續 3 列 <strong>9 分</strong>、連續 4 列 <strong>16 分</strong>（n²）。
              </li>
              <li>
                <strong>★ 黑色干擾方塊</strong>：落下的方塊首次覆蓋盤面上的 <strong>★</strong> 格位時，可挑選一顆黑色干擾塊，<strong>自由指定形狀、旋轉與欄位</strong>投入對手盤面！
              </li>
              <li>
                <strong>兩種版本</strong>：<strong>正常版</strong>包含干擾方塊、2 顆 1×1 白方塊（使用時取代當回合主方塊）與 <code>HOLD</code> 暫存；<strong>傳統版</strong>無干擾方塊與白方塊，僅保留 <code>HOLD</code> 暫存純粹比拼連列高分。
              </li>
              <li>
                <strong>爆頂直接落敗</strong>：任何方塊超出頂部紅線即立即結束，爆頂方直接判負！
              </li>
            </ul>
          </section>
        </div>
      )}

      {/* ==================== LOBBY SCREEN ==================== */}
      {room && room.phase === 'LOBBY' && (
        <div className="card lobby-box">
          <h2>等待對手加入</h2>
          <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
            版本：{room.ojamaEnabled ? '正常版（含干擾＋白方塊＋HOLD）' : '傳統版（無干擾・無白方塊・僅 HOLD）'} ｜ 思考限時：
            {room.turnTimeSeconds > 0 ? `${room.turnTimeSeconds} 秒` : '不限時'}
          </div>
          <div style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 4 }}>
            將以下房號或邀請連結傳給朋友即可開始 2 人對戰
          </div>
          <div className="room-code-pill">
            <span>{room.roomCode}</span>
          </div>
          <div>
            <button className="btn btn-primary" onClick={handleCopyInvite}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? '已複製邀請連結！' : '複製邀請連結'}
            </button>
          </div>

          <div className="lobby-players">
            {[0, 1].map((slot) => {
              const p = room.players.find((pl) => pl.slot === slot);
              return (
                <div key={slot} className={`lobby-slot ${p?.ready ? 'ready' : ''}`}>
                  <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>
                    {p ? p.name : '等待玩家加入...'}
                  </div>
                  <div style={{ fontSize: 13, color: p?.ready ? '#6ee7b7' : 'var(--text-muted)' }}>
                    {!p ? '空位' : p.ready ? '✓ 已準備就緒' : '尚未準備'}
                  </div>
                </div>
              );
            })}
          </div>

          {me && (
            <button
              className={`btn ${me.ready ? '' : 'btn-emerald'}`}
              style={{ padding: '12px 28px', fontSize: 15 }}
              onClick={handleToggleReady}
              disabled={room.players.length < 2}
            >
              {room.players.length < 2
                ? '等待第 2 位玩家加入...'
                : me.ready
                  ? '取消準備'
                  : '我準備好了！'}
            </button>
          )}
        </div>
      )}

      {/* ==================== GAME ARENA ==================== */}
      {room && room.phase !== 'LOBBY' && me && (
        <>
          <div
            className={`event-banner ${
              room.phase === 'OJAMA_ATTACK' ? 'ojama' : room.phase === 'AI_TURN' ? 'ai-turn' : ''
            }`}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {room.phase === 'OJAMA_ATTACK' ? (
                <Flame size={18} color="#fb7185" />
              ) : room.phase === 'AI_TURN' ? (
                <Bot size={18} color="#38bdf8" />
              ) : (
                <Sparkles size={17} color="#38bdf8" />
              )}
              <span>{room.lastEventMessage || `第 ${room.roundIndex + 1} 回合`}</span>
            </div>
            {secondsLeft !== null && room.phase !== 'GAME_OVER' && (
              <span className={`timer-badge ${secondsLeft <= 8 ? 'urgent' : ''}`}>
                <Clock size={14} /> {secondsLeft}s
              </span>
            )}
          </div>

          <div className={`arena ${room.mode === 'SOLO' ? 'solo' : ''}`}>
            {/* LEFT: MY BOARD */}
            <section className={`player-panel ${aiOjamaOnMePreview ? 'attack-target' : ''}`}>
              <div className="player-header">
                <div className="player-name">
                  <span>{me.name}（你）</span>
                  {me.overflowed ? (
                    <span className="status-pill overflow">爆頂</span>
                  ) : aiOjamaOnMePreview ? (
                    <span className="status-pill overflow">被 AI 瞄準中！</span>
                  ) : room.phase === 'AI_TURN' ? (
                    <span className="status-pill locked">已落子</span>
                  ) : room.phase === 'PLAYING' && me.submittedMove ? (
                    <span className="status-pill locked">已鎖定</span>
                  ) : isMyOjamaTurn ? (
                    <span className="status-pill attacking">發動干擾中！</span>
                  ) : (
                    <span className="status-pill">操作中</span>
                  )}
                </div>
                <div className="score-chip">
                  {me.score.total}
                  <small>分</small>
                </div>
              </div>

              <BoardView
                board={me.board}
                starPositions={room.starPositions}
                triggeredStars={me.triggeredStars}
                completedRows={me.score.completedRows}
                lastDropCells={me.lastDropCells}
                ghost={aiOjamaOnMePreview || myPreviews.mainGhost}
                secondaryGhost={aiOjamaOnMePreview ? null : myPreviews.whiteGhost}
                interactive={room.phase === 'PLAYING' && !me.submittedMove}
                hoverCol={room.phase === 'PLAYING' && !me.submittedMove ? col : null}
                onHoverCol={(c) => {
                  const w = whiteMinoMode
                    ? 1
                    : activeMainPiece
                      ? getPieceDimensions(activeMainPiece, rotation).width
                      : 1;
                  setCol(Math.min(BOARD_WIDTH - w, Math.max(0, c)));
                }}
                onClickCol={(c) => {
                  if (room.phase !== 'PLAYING' || me.submittedMove) return;
                  const w = whiteMinoMode
                    ? 1
                    : activeMainPiece
                      ? getPieceDimensions(activeMainPiece, rotation).width
                      : 1;
                  setCol(Math.min(BOARD_WIDTH - w, Math.max(0, c)));
                }}
                onDoubleClickCol={(c) => {
                  if (room.phase !== 'PLAYING' || me.submittedMove) return;
                  const w = whiteMinoMode
                    ? 1
                    : activeMainPiece
                      ? getPieceDimensions(activeMainPiece, rotation).width
                      : 1;
                  const clamped = Math.min(BOARD_WIDTH - w, Math.max(0, c));
                  setCol(clamped);
                  handleSubmitMove(clamped);
                }}
                onRightClick={() => {
                  if (room.phase === 'PLAYING' && !me.submittedMove && !whiteMinoMode && activeMainPiece) {
                    sound.rotate();
                    setRotation((r) => (((r + 1) % 4) as Rotation));
                  }
                }}
              />

              <div className="runs-strip">
                {me.score.runs.length === 0 ? (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>尚無完成列</span>
                ) : (
                  me.score.runs.map((run, idx) => (
                    <span key={idx} className="run-badge">
                      {run.length} 連列 +{run.points}
                    </span>
                  ))
                )}
              </div>

              {/* AI TURN STATUS BAR (prevents layout shift) */}
              {room.phase === 'AI_TURN' && (
                <div className="controls-bar">
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      textAlign: 'center',
                      fontSize: 13.5,
                      fontWeight: 600,
                      color: '#7dd3fc',
                      background: 'rgba(14, 165, 233, 0.12)',
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                    }}
                  >
                    🤖 輪到 AI 對手行動中，請觀看右側盤面擺放...
                  </div>
                </div>
              )}

              {/* PLAYER CONTROLS */}
              {room.phase === 'PLAYING' && (
                <div className="controls-bar">
                  <div className="controls-row">
                    <button
                      className="btn"
                      disabled={me.submittedMove || whiteMinoMode || !activeMainPiece}
                      onClick={() => {
                        sound.rotate();
                        setRotation((r) => (((r + 3) % 4) as Rotation));
                      }}
                      title="逆時針旋轉 (Z)"
                    >
                      <RotateCcw size={14} /> 左轉
                    </button>
                    <button
                      className="btn"
                      disabled={me.submittedMove || whiteMinoMode || !activeMainPiece}
                      onClick={() => {
                        sound.rotate();
                        setRotation((r) => (((r + 1) % 4) as Rotation));
                      }}
                      title="順時針旋轉 (↑ / R / 右鍵)"
                    >
                      <RotateCw size={14} /> 右轉
                    </button>
                    <button
                      className={`btn ${useHold ? 'btn-amber' : ''}`}
                      disabled={me.submittedMove}
                      onClick={() => {
                        sound.click();
                        setWhiteMinoMode(false);
                        setUseHold((h) => !h);
                      }}
                      title="HOLD 暫存/交換 (C)"
                    >
                      HOLD {me.holdPiece ? `(${me.holdPiece})` : '(空)'}
                    </button>
                    {room.ojamaEnabled && (
                      <button
                        className={`btn ${whiteMinoMode ? 'btn-amber' : ''}`}
                        disabled={me.submittedMove || me.whiteMinosLeft <= 0}
                        onClick={() => {
                          sound.click();
                          setUseHold(false);
                          setWhiteMinoMode((w) => !w);
                        }}
                        title="使用 1×1 白方塊取代本回合方塊 (B)"
                      >
                        {whiteMinoMode
                          ? '取消使用白方塊'
                          : `使用白方塊 ×${me.whiteMinosLeft}`}
                      </button>
                    )}
                  </div>

                  <button
                    className={`btn ${myPreviews.willOverflow ? 'btn-danger' : 'btn-primary'}`}
                    style={{ width: '100%', padding: '11px 16px', fontSize: 15 }}
                    disabled={me.submittedMove}
                    onClick={() => handleSubmitMove()}
                  >
                    {me.submittedMove
                      ? '已鎖定落子，等待對手...'
                      : myPreviews.willOverflow
                        ? '⚠️ 警告：此落點將會爆頂判負！'
                        : whiteMinoMode
                          ? '確認使用白方塊取代本回合方塊 (Space)'
                          : isStoringIntoEmptyHold
                            ? '確認將方塊暫存至 HOLD（本回合跳過）'
                            : '鎖定落子 (Space)'}
                  </button>
                </div>
              )}
            </section>

            {/* CENTER: TABLETOP HUB (MegaHouse Official Cards Style) */}
            <aside className="center-hub">
              {/* Official MegaHouse NEXT -> PLAY Game Board */}
              <div className="mh-gameboard">
                <div className="mh-gameboard-top">
                  <span>第 {Math.min(room.roundIndex + 1, room.totalRounds)} / {room.totalRounds} 回合</span>
                  <span className="mh-variant-tag">
                    {room.ojamaEnabled
                      ? room.mode === 'SOLO'
                        ? '正常版'
                        : `正常版・盤面 ${room.starVariant}`
                      : '傳統版'}
                  </span>
                </div>
                <div className="mh-progress-track">
                  <div
                    className="mh-progress-fill"
                    style={{
                      width: `${(Math.min(room.roundIndex + 1, room.totalRounds) / room.totalRounds) * 100}%`,
                    }}
                  />
                </div>

                <div className="mh-next-play-row">
                  <div className="mh-slot-col">
                    <div className="mh-slot-label">NEXT</div>
                    <div className="mh-white-window">
                      <MiniPiece type={room.nextPiece} cellSize={13} />
                    </div>
                  </div>
                  <div className="mh-arrow">▶</div>
                  <div className="mh-slot-col">
                    <div className="mh-slot-label active">PLAY</div>
                    <div className="mh-white-window active">
                      <MiniPiece type={room.playPiece} cellSize={14} />
                    </div>
                  </div>
                </div>
              </div>

              {/* Official MegaHouse HOLD & White Block Card */}
              <div className="mh-hold-card">
                {room.ojamaEnabled ? (
                  <>
                    <div className="mh-hold-header">單格白方塊（剩餘 ×{me.whiteMinosLeft}）</div>
                    <div className="mh-white-slots">
                      {[0, 1].map((idx) => (
                        <div key={idx} className="mh-small-white-slot">
                          {idx < me.whiteMinosLeft ? (
                            <MiniPiece type="W" cellSize={16} />
                          ) : (
                            <span style={{ fontSize: 10, color: '#94a3b8' }}>已用</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="mh-hold-header" style={{ color: '#93c5fd', fontSize: 11 }}>
                    傳統版無白方塊
                  </div>
                )}
                <div className="mh-hold-header" style={{ marginTop: 10 }}>HOLD 暫存</div>
                <div className="mh-white-window" style={{ minHeight: 62 }}>
                  <MiniPiece type={me.holdPiece} cellSize={14} />
                </div>
              </div>

              {room.mode !== 'SOLO' && room.ojamaEnabled && (
                <div className="hub-card ojama-tray">
                  <div className="hub-title">
                    <span>
                      <ShieldAlert size={13} style={{ verticalAlign: 'text-bottom' }} /> 黑色干擾方塊池
                    </span>
                    <span>
                      剩 {OJAMA_TYPES.reduce((s, t) => s + room.ojamaPool[t], 0)} / 16
                    </span>
                  </div>

                  <div className="ojama-picker">
                    {OJAMA_TYPES.map((t) => {
                      const count = room.ojamaPool[t];
                      const selected = isMyOjamaTurn && ojamaType === t;
                      return (
                        <button
                          key={t}
                          className={`ojama-option ${selected ? 'selected' : ''}`}
                          disabled={!isMyOjamaTurn || count <= 0}
                          onClick={() => {
                            sound.click();
                            setOjamaType(t);
                            setOjamaRotation(0);
                          }}
                        >
                          <MiniPiece type={t} cellSize={11} />
                          <span>
                            {PIECE_META[t].shortLabel} ×{count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {isMyOjamaTurn && (
                    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 12, color: '#be123c', fontWeight: 700, textAlign: 'center' }}>
                        剩餘干擾次數：{me.pendingOjamaAttacks} — 請在右側對手盤面選欄位！
                      </div>
                      <div className="controls-row">
                        <button
                          className="btn"
                          onClick={() => {
                            sound.rotate();
                            setOjamaRotation((r) => (((r + 1) % 4) as Rotation));
                          }}
                        >
                          <RotateCw size={14} /> 旋轉干擾塊
                        </button>
                      </div>
                      <button className="btn btn-danger" onClick={() => handleSubmitOjama()}>
                        {ojamaPreview?.overflow
                          ? '💀 投擲干擾塊（將使對手爆頂！）'
                          : '💥 確認投擲干擾塊 (Space)'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="hub-card" style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
                <strong style={{ color: 'var(--text-main)', display: 'block', marginBottom: 4 }}>操作與快捷鍵</strong>
                盤面雙擊 / Space 落子 ｜ 右鍵 / ↑ / R 旋轉 ｜ ← / → 移動 ｜ C 切換 HOLD ｜ B 使用白方塊
              </div>
            </aside>

            {/* RIGHT: OPPONENT BOARD */}
            {room.mode !== 'SOLO' && opponent && (
              <section
                className={`player-panel ${
                  isMyOjamaTurn ? 'attack-target' : room.phase === 'AI_TURN' ? 'ai-active' : ''
                }`}
              >
                <div className="player-header">
                  <div className="player-name">
                    <span>{opponent.name}</span>
                    {opponent.overflowed ? (
                      <span className="status-pill overflow">爆頂</span>
                    ) : !opponent.connected && !opponent.isBot ? (
                      <span className="status-pill overflow">斷線中</span>
                    ) : room.phase === 'AI_TURN' ? (
                      <span className="status-pill attacking">🤖 AI 擺放中...</span>
                    ) : room.phase === 'PLAYING' && opponent.submittedMove ? (
                      <span className="status-pill locked">已鎖定</span>
                    ) : room.phase === 'OJAMA_ATTACK' && room.ojamaAttackerIds.includes(opponent.id) ? (
                      <span className="status-pill attacking">正在瞄準你！</span>
                    ) : (
                      <span className="status-pill">{opponent.isBot ? '等待你落子' : '思考中'}</span>
                    )}
                  </div>
                  <div className="score-chip">
                    {opponent.score.total}
                    <small>分</small>
                  </div>
                </div>

                <BoardView
                  board={opponent.board}
                  starPositions={room.starPositions}
                  triggeredStars={opponent.triggeredStars}
                  completedRows={opponent.score.completedRows}
                  lastDropCells={opponent.lastDropCells}
                  ghost={isMyOjamaTurn ? ojamaPreview : aiMovePreviews.mainGhost}
                  secondaryGhost={isMyOjamaTurn ? null : aiMovePreviews.whiteGhost}
                  interactive={isMyOjamaTurn}
                  hoverCol={isMyOjamaTurn ? ojamaCol : null}
                  onHoverCol={(c) => {
                    const w = getPieceDimensions(ojamaType, ojamaRotation).width;
                    setOjamaCol(Math.min(BOARD_WIDTH - w, Math.max(0, c)));
                  }}
                  onClickCol={(c) => {
                    if (!isMyOjamaTurn) return;
                    const w = getPieceDimensions(ojamaType, ojamaRotation).width;
                    setOjamaCol(Math.min(BOARD_WIDTH - w, Math.max(0, c)));
                  }}
                  onDoubleClickCol={(c) => {
                    if (!isMyOjamaTurn) return;
                    const w = getPieceDimensions(ojamaType, ojamaRotation).width;
                    const clamped = Math.min(BOARD_WIDTH - w, Math.max(0, c));
                    setOjamaCol(clamped);
                    handleSubmitOjama(clamped);
                  }}
                  onRightClick={() => {
                    if (isMyOjamaTurn) {
                      sound.rotate();
                      setOjamaRotation((r) => (((r + 1) % 4) as Rotation));
                    }
                  }}
                />

                <div className="runs-strip">
                  {opponent.score.runs.length === 0 ? (
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>尚無完成列</span>
                  ) : (
                    opponent.score.runs.map((run, idx) => (
                      <span key={idx} className="run-badge">
                        {run.length} 連列 +{run.points}
                      </span>
                    ))
                  )}
                </div>

                <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-muted)' }}>
                  HOLD：{opponent.holdPiece || '空'}
                  {room.ojamaEnabled && ` ｜ 白方塊剩餘：${opponent.whiteMinosLeft}`}
                </div>
                {room.phase === 'AI_TURN' && room.aiShowcase?.pieceType === null && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '6px 12px',
                      borderRadius: 8,
                      fontSize: 12,
                      fontWeight: 700,
                      color: '#fde68a',
                      background: 'rgba(251, 191, 36, 0.16)',
                      border: '1px solid rgba(251, 191, 36, 0.45)',
                    }}
                  >
                    📦 AI 將本回合方塊存入 HOLD
                  </div>
                )}
              </section>
            )}
          </div>
        </>
      )}

      {/* ==================== GAME OVER MODAL ==================== */}
      {room && room.phase === 'GAME_OVER' && room.winner && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <Trophy size={42} color="#fbbf24" style={{ marginBottom: 8 }} />
            <h2>
              {room.mode === 'SOLO'
                ? room.winner.reason === 'overflow'
                  ? '挑戰失敗（爆頂）'
                  : '單人練習完成！'
                : room.winner.winnerId === null
                  ? '平手！'
                  : room.winner.winnerId === sessionId
                    ? '🎉 你獲勝了！'
                    : `${room.winner.winnerName} 獲勝！`}
            </h2>
            <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>
              {room.winner.reason === 'overflow' && '勝負原因：有玩家方塊超出頂部警戒線（爆頂判負）'}
              {room.winner.reason === 'score' && '勝負原因：23 回合結束，總分較高者獲勝'}
              {room.winner.reason === 'tiebreaker_white' && '勝負原因：總分相同，剩餘白方塊較多者獲勝'}
              {room.winner.reason === 'tiebreaker_run' && '勝負原因：總分與白方塊相同，最長連續滿列勝出'}
              {room.winner.reason === 'draw' && '雙方勢均力敵，完全平手！'}
              {room.winner.reason === 'solo_complete' && '恭喜完成全部 23 回合！'}
            </div>

            <div
              className="final-scores"
              style={room.mode === 'SOLO' ? { gridTemplateColumns: '1fr' } : undefined}
            >
              {room.players.map((p) => (
                <div
                  key={p.id}
                  className={`final-score-box ${room.winner?.winnerId === p.id ? 'winner' : ''}`}
                >
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>{p.name}</div>
                  <div style={{ fontSize: 28, fontWeight: 900, color: '#fde047' }}>
                    {p.score.total} <small style={{ fontSize: 13 }}>分</small>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                    {p.overflowed ? '💀 爆頂' : `完成 ${p.score.completedRows.length} 列`} ・ 剩餘白方塊{' '}
                    {p.whiteMinosLeft}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              <button className="btn btn-primary" onClick={handleRematch}>
                再戰一場
              </button>
              <button className="btn" onClick={handleLeaveRoom}>
                返回大廳
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="error-toast">{toast}</div>}
    </div>
  );
}
