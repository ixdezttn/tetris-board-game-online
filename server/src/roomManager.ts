import {
  AiShowcaseState,
  Board,
  CellCoord,
  GameMode,
  GamePhase,
  GameWinner,
  INITIAL_WHITE_MINOS,
  MoveSubmission,
  OjamaPool,
  OjamaSubmission,
  PlayerPublicState,
  RoomPublicState,
  STAR_VARIANTS,
  StarVariant,
  TOTAL_ROUNDS,
  TetriminoType,
  applyDrop,
  calculateScore,
  chooseAiMove,
  chooseAiOjama,
  createDeck,
  createEmptyBoard,
  createInitialOjamaPool,
  hasRemainingOjama,
  pickRandomStarVariant,
  resolveWinner,
} from '@tetris-bg/shared';

interface InternalPlayer {
  id: string; // sessionId
  socketId: string | null;
  name: string;
  slot: 0 | 1;
  isBot: boolean;
  connected: boolean;
  ready: boolean;
  board: Board;
  triggeredStars: string[];
  holdPiece: TetriminoType | null;
  whiteMinosLeft: number;
  overflowed: boolean;
  pendingMove: MoveSubmission | null;
  pendingOjamaAttacks: number;
  lastDropCells: CellCoord[];
}

interface InternalRoom {
  roomCode: string;
  mode: GameMode;
  phase: GamePhase;
  ojamaEnabled: boolean;
  starVariant: StarVariant;
  deck: TetriminoType[];
  roundIndex: number;
  ojamaPool: OjamaPool;
  players: InternalPlayer[];
  turnTimeSeconds: number;
  turnDeadline: number | null;
  turnTimer: NodeJS.Timeout | null;
  botTimers: NodeJS.Timeout[];
  pieceCounter: number;
  aiShowcase: AiShowcaseState | null;
  winner: GameWinner | null;
  lastEventMessage: string | null;
  updatedAt: number;
}

export type RoomStateBroadcaster = (roomCode: string, state: RoomPublicState) => void;

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!existing.has(code)) return code;
  }
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

function createInternalPlayer(
  id: string,
  socketId: string | null,
  name: string,
  slot: 0 | 1,
  isBot: boolean
): InternalPlayer {
  return {
    id,
    socketId,
    name: name.trim().slice(0, 16) || (slot === 0 ? '玩家 1' : '玩家 2'),
    slot,
    isBot,
    connected: true,
    ready: isBot,
    board: createEmptyBoard(),
    triggeredStars: [],
    holdPiece: null,
    whiteMinosLeft: INITIAL_WHITE_MINOS,
    overflowed: false,
    pendingMove: null,
    pendingOjamaAttacks: 0,
    lastDropCells: [],
  };
}

export class RoomManager {
  private rooms = new Map<string, InternalRoom>();
  private socketToRoom = new Map<string, { roomCode: string; playerId: string }>();
  private broadcast: RoomStateBroadcaster;

  constructor(broadcast: RoomStateBroadcaster) {
    this.broadcast = broadcast;
    // Periodic cleanup of stale rooms (> 2 hours inactive)
    setInterval(() => {
      const now = Date.now();
      for (const [code, room] of this.rooms.entries()) {
        if (now - room.updatedAt > 2 * 60 * 60 * 1000) {
          this.clearRoomTimers(room);
          this.rooms.delete(code);
        }
      }
    }, 10 * 60 * 1000).unref();
  }

  private clearRoomTimers(room: InternalRoom) {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    for (const t of room.botTimers) clearTimeout(t);
    room.botTimers = [];
  }

  public getPublicState(roomCode: string): RoomPublicState | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    return this.toPublicState(room);
  }

  private toPublicState(room: InternalRoom): RoomPublicState {
    const playPiece =
      room.phase === 'PLAYING' || room.phase === 'AI_TURN' || room.phase === 'OJAMA_ATTACK'
        ? room.deck[room.roundIndex] ?? null
        : null;
    const nextPiece =
      room.phase === 'PLAYING' || room.phase === 'AI_TURN' || room.phase === 'OJAMA_ATTACK'
        ? room.deck[room.roundIndex + 1] ?? null
        : null;

    const players: PlayerPublicState[] = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      slot: p.slot,
      isBot: p.isBot,
      connected: p.connected,
      ready: p.ready,
      board: p.board,
      triggeredStars: p.triggeredStars,
      holdPiece: p.holdPiece,
      whiteMinosLeft: p.whiteMinosLeft,
      score: calculateScore(p.board),
      overflowed: p.overflowed,
      submittedMove: p.pendingMove !== null,
      pendingOjamaAttacks: p.pendingOjamaAttacks,
      lastDropCells: p.lastDropCells,
    }));

    const ojamaAttackerIds =
      room.phase === 'OJAMA_ATTACK'
        ? room.players.filter((p) => p.pendingOjamaAttacks > 0).map((p) => p.id)
        : [];

    return {
      roomCode: room.roomCode,
      mode: room.mode,
      phase: room.phase,
      ojamaEnabled: room.ojamaEnabled,
      starVariant: room.starVariant,
      starPositions: room.ojamaEnabled && room.mode !== 'SOLO' ? STAR_VARIANTS[room.starVariant] : [],
      roundIndex: room.roundIndex,
      totalRounds: TOTAL_ROUNDS,
      playPiece,
      nextPiece,
      ojamaPool: { ...room.ojamaPool },
      players,
      turnDeadline: room.turnDeadline,
      turnTimeSeconds: room.turnTimeSeconds,
      ojamaAttackerIds,
      aiShowcase: room.aiShowcase,
      winner: room.winner,
      lastEventMessage: room.lastEventMessage,
    };
  }

  private emitRoom(room: InternalRoom) {
    room.updatedAt = Date.now();
    this.broadcast(room.roomCode, this.toPublicState(room));
  }

  public createRoom(
    socketId: string,
    sessionId: string,
    playerName: string,
    mode: GameMode,
    turnTimeSeconds: number = 60,
    ojamaEnabled: boolean = true
  ): { roomCode: string; state: RoomPublicState } {
    this.leaveCurrentRoom(socketId);

    const roomCode = generateRoomCode(new Set(this.rooms.keys()));
    const host = createInternalPlayer(sessionId, socketId, playerName || '玩家 1', 0, false);
    const players: InternalPlayer[] = [host];

    if (mode === 'VS_AI') {
      players.push(createInternalPlayer(`bot-${roomCode}`, null, 'AI 對手', 1, true));
    }

    const clampedTurnTime = mode === 'SOLO' ? 0 : Math.max(0, Math.min(180, turnTimeSeconds));

    const room: InternalRoom = {
      roomCode,
      mode,
      phase: 'LOBBY',
      ojamaEnabled,
      starVariant: pickRandomStarVariant(),
      deck: [],
      roundIndex: 0,
      ojamaPool: createInitialOjamaPool(),
      players,
      turnTimeSeconds: clampedTurnTime,
      turnDeadline: null,
      turnTimer: null,
      botTimers: [],
      pieceCounter: 1,
      aiShowcase: null,
      winner: null,
      lastEventMessage:
        mode === 'ONLINE_2P'
          ? `房間 ${roomCode} 已建立，等待對手加入...`
          : mode === 'VS_AI'
            ? '與 AI 對戰開始！'
            : '單人練習模式開始！',
      updatedAt: Date.now(),
    };

    this.rooms.set(roomCode, room);
    this.socketToRoom.set(socketId, { roomCode, playerId: sessionId });

    // Start immediately for VS_AI and SOLO
    if (mode === 'VS_AI' || mode === 'SOLO') {
      host.ready = true;
      this.startMatch(room);
    }

    return { roomCode, state: this.toPublicState(room) };
  }

  public joinRoom(
    socketId: string,
    sessionId: string,
    roomCodeInput: string,
    playerName: string
  ): { ok: true; roomCode: string; state: RoomPublicState } | { ok: false; error: string } {
    const roomCode = roomCodeInput.trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, error: '找不到此房號，請確認後重試。' };
    }

    // Check reconnection by sessionId
    const existing = room.players.find((p) => p.id === sessionId);
    if (existing) {
      this.leaveCurrentRoom(socketId);
      existing.socketId = socketId;
      existing.connected = true;
      if (playerName.trim()) existing.name = playerName.trim().slice(0, 16);
      this.socketToRoom.set(socketId, { roomCode, playerId: sessionId });
      room.lastEventMessage = `${existing.name} 已重新連線。`;
      this.emitRoom(room);
      return { ok: true, roomCode, state: this.toPublicState(room) };
    }

    if (room.mode !== 'ONLINE_2P') {
      return { ok: false, error: '此房間為單人或 AI 對戰房間，無法加入。' };
    }
    if (room.players.length >= 2) {
      return { ok: false, error: '房間已滿（2/2）。' };
    }

    this.leaveCurrentRoom(socketId);
    const guest = createInternalPlayer(sessionId, socketId, playerName || '玩家 2', 1, false);
    room.players.push(guest);
    this.socketToRoom.set(socketId, { roomCode, playerId: sessionId });
    room.lastEventMessage = `${guest.name} 加入了房間！雙方按下準備即可開局。`;
    this.emitRoom(room);

    return { ok: true, roomCode, state: this.toPublicState(room) };
  }

  public setReady(socketId: string, ready: boolean): { ok: boolean; error?: string } {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return { ok: false, error: '尚未加入房間' };
    const room = this.rooms.get(ref.roomCode);
    if (!room) return { ok: false, error: '房間不存在' };
    if (room.phase !== 'LOBBY') return { ok: false, error: '遊戲已開始' };

    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player) return { ok: false, error: '找不到玩家' };

    player.ready = ready;
    if (room.players.length === 2 && room.players.every((p) => p.ready)) {
      this.startMatch(room);
    } else {
      room.lastEventMessage = `${player.name} ${ready ? '已準備就緒' : '取消了準備'}。`;
      this.emitRoom(room);
    }
    return { ok: true };
  }

  public rematch(socketId: string): { ok: boolean; error?: string } {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return { ok: false, error: '尚未加入房間' };
    const room = this.rooms.get(ref.roomCode);
    if (!room) return { ok: false, error: '房間不存在' };
    if (room.phase !== 'GAME_OVER') return { ok: false, error: '對局尚未結束' };

    if (room.mode === 'VS_AI' || room.mode === 'SOLO') {
      this.startMatch(room);
      return { ok: true };
    }

    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player) return { ok: false, error: '找不到玩家' };

    // Return to lobby with this player ready, or start if both ready
    room.phase = 'LOBBY';
    room.winner = null;
    for (const p of room.players) {
      p.ready = p.id === player.id;
    }
    room.lastEventMessage = `${player.name} 發起再戰！等待雙方準備...`;
    this.emitRoom(room);
    return { ok: true };
  }

  private startMatch(room: InternalRoom) {
    this.clearRoomTimers(room);
    room.starVariant = pickRandomStarVariant();
    room.deck = createDeck();
    room.roundIndex = 0;
    room.ojamaPool = createInitialOjamaPool();
    room.winner = null;
    room.aiShowcase = null;
    room.pieceCounter = 1;

    for (const p of room.players) {
      p.board = createEmptyBoard();
      p.triggeredStars = [];
      p.holdPiece = null;
      // 正常版 (ojamaEnabled=true): has 2 White Minos; 傳統版 (ojamaEnabled=false): no White Minos
      p.whiteMinosLeft = room.ojamaEnabled ? INITIAL_WHITE_MINOS : 0;
      p.overflowed = false;
      p.pendingMove = null;
      p.pendingOjamaAttacks = 0;
      p.lastDropCells = [];
    }

    this.beginPlayingRound(
      room,
      room.ojamaEnabled
        ? room.mode === 'SOLO'
          ? '對局開始（正常版・含白方塊）！第 1 回合請選擇落點。'
          : `對局開始（正常版・盤面 ${room.starVariant}）！第 1 回合請選擇落點。`
        : '對局開始（傳統版・無干擾無白方塊）！第 1 回合請選擇落點。'
    );
  }

  private beginPlayingRound(room: InternalRoom, message: string) {
    this.clearRoomTimers(room);
    room.phase = 'PLAYING';
    room.aiShowcase = null;
    room.lastEventMessage = message;
    for (const p of room.players) {
      p.pendingMove = null;
    }

    if (room.turnTimeSeconds > 0) {
      room.turnDeadline = Date.now() + room.turnTimeSeconds * 1000;
      room.turnTimer = setTimeout(() => {
        this.handlePlayingTimeout(room);
      }, room.turnTimeSeconds * 1000);
    } else {
      room.turnDeadline = null;
    }

    this.emitRoom(room);
  }

  private handlePlayingTimeout(room: InternalRoom) {
    if (room.phase !== 'PLAYING') return;
    const playPiece = room.deck[room.roundIndex];
    if (!playPiece) return;

    if (room.mode === 'VS_AI') {
      const human = room.players.find((p) => !p.isBot);
      if (human && human.pendingMove === null) {
        const autoMove = chooseAiMove(
          human.board,
          human.triggeredStars,
          playPiece,
          human.holdPiece,
          human.whiteMinosLeft,
          STAR_VARIANTS[room.starVariant]
        );
        this.recordMove(room, human, autoMove);
      }
      return;
    }

    for (const p of room.players) {
      if (p.pendingMove === null) {
        p.pendingMove = chooseAiMove(
          p.board,
          p.triggeredStars,
          playPiece,
          p.holdPiece,
          p.whiteMinosLeft,
          STAR_VARIANTS[room.starVariant]
        );
      }
    }
    this.resolvePlayingRound(room);
  }

  public submitMove(socketId: string, move: MoveSubmission): { ok: boolean; error?: string } {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return { ok: false, error: '尚未加入房間' };
    const room = this.rooms.get(ref.roomCode);
    if (!room) return { ok: false, error: '房間不存在' };
    if (room.phase !== 'PLAYING') return { ok: false, error: '目前不是落子階段' };

    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player) return { ok: false, error: '找不到玩家' };
    if (player.pendingMove !== null) return { ok: false, error: '您已鎖定本回合落子' };

    return this.recordMove(room, player, move);
  }

  private recordMove(
    room: InternalRoom,
    player: InternalPlayer,
    move: MoveSubmission
  ): { ok: boolean; error?: string } {
    const playPiece = room.deck[room.roundIndex];
    if (!playPiece) return { ok: false, error: '牌庫已空' };

    // Validate whiteMinoCol if provided (White Mino replaces the main piece for this turn)
    const isUsingWhiteMino = move.whiteMinoCol !== undefined && move.whiteMinoCol !== null;
    if (isUsingWhiteMino) {
      if (!room.ojamaEnabled) {
        return { ok: false, error: '傳統版模式不可使用白方塊' };
      }
      if (player.whiteMinosLeft <= 0) {
        return { ok: false, error: '沒有剩餘的白方塊' };
      }
      if (!Number.isInteger(move.whiteMinoCol) || move.whiteMinoCol! < 0 || move.whiteMinoCol! >= 8) {
        return { ok: false, error: '白方塊欄位無效' };
      }
      const wRes = applyDrop(player.board, player.triggeredStars, 'W', 0, move.whiteMinoCol!, 0, false);
      if (!wRes.valid) return { ok: false, error: '白方塊落點無效' };
    } else {
      // Validate main piece drop if not storing into empty HOLD
      const isStoringIntoEmptyHold = move.useHold && player.holdPiece === null;
      if (!isStoringIntoEmptyHold) {
        const pieceToDrop = move.useHold && player.holdPiece ? player.holdPiece : playPiece;
        const res = applyDrop(player.board, player.triggeredStars, pieceToDrop, move.rotation, move.col, 0, false);
        if (!res.valid) {
          return { ok: false, error: '方塊位置超出盤面邊界' };
        }
      }
    }

    player.pendingMove = move;

    // In VS_AI mode, showcase the human's drop first, then switch to an animated AI turn!
    if (room.mode === 'VS_AI' && !player.isBot) {
      this.resolveVsAiHumanThenBot(room, player, move);
      return { ok: true };
    }

    if (room.players.every((p) => p.pendingMove !== null)) {
      this.resolvePlayingRound(room);
    } else {
      room.lastEventMessage = `${player.name} 已鎖定落子，等待對手...`;
      this.emitRoom(room);
    }
    return { ok: true };
  }

  private applyPlayerMove(
    room: InternalRoom,
    p: InternalPlayer,
    move: MoveSubmission,
    playPiece: TetriminoType
  ): string[] {
    const events: string[] = [];
    p.lastDropCells = [];
    let totalNewStars = 0;

    const canUseStars = room.ojamaEnabled && room.mode !== 'SOLO';
    const starPositions = canUseStars ? STAR_VARIANTS[room.starVariant] : [];

    // 1. White Mino replaces the main piece for this turn (available in 正常版)
    if (
      room.ojamaEnabled &&
      move.whiteMinoCol !== undefined &&
      move.whiteMinoCol !== null &&
      p.whiteMinosLeft > 0
    ) {
      const wRes = applyDrop(
        p.board,
        p.triggeredStars,
        'W',
        0,
        move.whiteMinoCol,
        room.pieceCounter++,
        canUseStars,
        starPositions
      );
      if (wRes.valid) {
        p.board = wRes.board;
        p.triggeredStars = wRes.triggeredStars;
        p.whiteMinosLeft -= 1;
        p.lastDropCells.push(...wRes.cells);
        totalNewStars += wRes.newlyTriggeredStars.length;
        if (wRes.overflow) p.overflowed = true;
        events.push(`${p.name} 使用白方塊取代本回合方塊`);
      }
    } else if (move.useHold && p.holdPiece === null) {
      // 2. Store into empty HOLD
      p.holdPiece = playPiece;
      events.push(`${p.name} 將 ${playPiece} 暫存至 HOLD`);
    } else {
      // 3. Drop PLAY piece (or swapped HOLD piece)
      const pieceToDrop = move.useHold && p.holdPiece !== null ? p.holdPiece : playPiece;
      if (move.useHold && p.holdPiece !== null) {
        p.holdPiece = playPiece;
      }
      const mRes = applyDrop(
        p.board,
        p.triggeredStars,
        pieceToDrop,
        move.rotation,
        move.col,
        room.pieceCounter++,
        canUseStars,
        starPositions
      );
      if (mRes.valid) {
        p.board = mRes.board;
        p.triggeredStars = mRes.triggeredStars;
        p.lastDropCells.push(...mRes.cells);
        totalNewStars += mRes.newlyTriggeredStars.length;
        if (mRes.overflow) p.overflowed = true;
      }
    }

    if (room.ojamaEnabled && room.mode !== 'SOLO' && totalNewStars > 0) {
      p.pendingOjamaAttacks += totalNewStars;
      events.push(`★ ${p.name} 觸發 ${totalNewStars} 次干擾攻擊！`);
    }

    p.pendingMove = null;
    return events;
  }

  private resolveVsAiHumanThenBot(
    room: InternalRoom,
    human: InternalPlayer,
    humanMove: MoveSubmission
  ) {
    this.clearRoomTimers(room);
    const playPiece = room.deck[room.roundIndex];
    const bot = room.players.find((p) => p.isBot);
    if (!playPiece || !bot) return;

    // Step 1: Apply human's move immediately so their block visibly falls & lands
    const humanEvents = this.applyPlayerMove(room, human, humanMove, playPiece);

    if (human.overflowed) {
      this.finishMatch(room, `${human.name} 方塊超出頂部警戒線！`);
      return;
    }

    // Step 2: Switch to AI_TURN and plan AI's visible move animation
    const aiMove = chooseAiMove(
      bot.board,
      bot.triggeredStars,
      playPiece,
      bot.holdPiece,
      bot.whiteMinosLeft,
      room.ojamaEnabled ? STAR_VARIANTS[room.starVariant] : []
    );
    const isAiWhite = aiMove.whiteMinoCol !== undefined && aiMove.whiteMinoCol !== null;
    const aiPieceToDrop = isAiWhite
      ? 'W'
      : aiMove.useHold && bot.holdPiece === null
        ? null
        : aiMove.useHold && bot.holdPiece !== null
          ? bot.holdPiece
          : playPiece;

    const targetCol = isAiWhite ? aiMove.whiteMinoCol! : aiMove.col;
    const targetRot = isAiWhite ? 0 : aiMove.rotation;
    const stepIntervalMs = 175;
    const moveSteps = aiPieceToDrop ? Math.abs(targetCol - 2) + targetRot : 2;
    const showcaseDurationMs = Math.max(1250, 480 + moveSteps * stepIntervalMs + 360);

    room.phase = 'AI_TURN';
    room.turnDeadline = null;
    bot.lastDropCells = [];
    room.aiShowcase = {
      kind: 'MOVE',
      pieceType: aiPieceToDrop,
      targetCol,
      targetRotation: targetRot,
      useHold: aiMove.useHold,
      whiteMinoCol: null,
      startedAt: Date.now(),
      stepIntervalMs,
    };
    room.lastEventMessage = isAiWhite
      ? '🤖 輪到 AI 對手：使用白方塊取代本回合方塊...'
      : aiPieceToDrop === null
        ? '🤖 輪到 AI 對手：正在將方塊存入 HOLD...'
        : aiMove.useHold
          ? `🤖 輪到 AI 對手：交換 HOLD (${aiPieceToDrop}) 並尋找落點...`
          : '🤖 輪到 AI 對手：正在移動與旋轉方塊...';
    this.emitRoom(room);

    // Step 3: Commit AI's drop after the movement/rotation animation completes
    const dropTimer = setTimeout(() => {
      if (room.phase !== 'AI_TURN') return;
      room.aiShowcase = null;
      const botEvents = this.applyPlayerMove(room, bot, aiMove, playPiece);
      const allEvents = [...humanEvents, ...botEvents];
      room.lastEventMessage = allEvents.length > 0 ? allEvents.join(' ｜ ') : '🤖 AI 對手已落子！';
      this.emitRoom(room);

      // Step 4: Pause briefly so player clearly sees the AI's landed piece before advancing
      const postDropTimer = setTimeout(() => {
        if (room.phase !== 'AI_TURN') return;
        if (room.players.some((p) => p.overflowed)) {
          this.finishMatch(room, '有玩家方塊超出頂部警戒線！');
          return;
        }
        if (
          room.ojamaEnabled &&
          hasRemainingOjama(room.ojamaPool) &&
          room.players.some((p) => p.pendingOjamaAttacks > 0)
        ) {
          this.beginOjamaPhase(room, allEvents.join(' ｜ ') || '進入干擾方塊投擲階段！');
          return;
        }
        this.advanceRound(room, allEvents.join(' ｜ '));
      }, 780);
      room.botTimers.push(postDropTimer);
    }, showcaseDurationMs);
    room.botTimers.push(dropTimer);
  }

  private resolvePlayingRound(room: InternalRoom) {
    this.clearRoomTimers(room);
    const playPiece = room.deck[room.roundIndex];
    const events: string[] = [];

    for (const p of room.players) {
      const move = p.pendingMove!;
      events.push(...this.applyPlayerMove(room, p, move, playPiece));
    }

    // Check immediate overflow (Decision #1: overflow = instant loss)
    if (room.players.some((p) => p.overflowed)) {
      this.finishMatch(room, '有玩家方塊超出頂部警戒線！');
      return;
    }

    // Check if any player has pending Ojama attacks and pool has pieces
    if (
      room.ojamaEnabled &&
      room.mode !== 'SOLO' &&
      hasRemainingOjama(room.ojamaPool) &&
      room.players.some((p) => p.pendingOjamaAttacks > 0)
    ) {
      this.beginOjamaPhase(room, events.join(' ｜ ') || '進入干擾方塊投擲階段！');
      return;
    }

    // Otherwise advance round
    this.advanceRound(room, events.join(' ｜ '));
  }

  private beginOjamaPhase(room: InternalRoom, message: string) {
    this.clearRoomTimers(room);
    room.phase = 'OJAMA_ATTACK';
    room.aiShowcase = null;
    room.lastEventMessage = message;

    const humanAttacking = room.players.some((p) => !p.isBot && p.pendingOjamaAttacks > 0);
    const botAttacker = room.players.find((p) => p.isBot && p.pendingOjamaAttacks > 0);

    // If only bot is attacking right now, animate bot's aiming showcase on human's board!
    if (!humanAttacking && botAttacker) {
      const defender = room.players.find((p) => p.id !== botAttacker.id);
      if (defender) {
        const choice = chooseAiOjama(defender.board, room.ojamaPool);
        if (choice) {
          const stepIntervalMs = 185;
          const steps = Math.abs(choice.col - 2) + choice.rotation;
          const showcaseDurationMs = Math.max(1350, 420 + steps * stepIntervalMs + 420);

          room.turnDeadline = null;
          room.aiShowcase = {
            kind: 'OJAMA',
            pieceType: choice.ojamaType,
            targetCol: choice.col,
            targetRotation: choice.rotation,
            startedAt: Date.now(),
            stepIntervalMs,
          };
          room.lastEventMessage = '🤖 AI 觸發干擾！正在瞄準你的盤面...';
          this.emitRoom(room);

          const timer = setTimeout(() => {
            if (room.phase !== 'OJAMA_ATTACK' || botAttacker.pendingOjamaAttacks <= 0) return;
            room.aiShowcase = null;
            this.executeOjamaAttack(room, botAttacker, choice, true);
          }, showcaseDurationMs);
          room.botTimers.push(timer);
          return;
        } else {
          botAttacker.pendingOjamaAttacks = 0;
          this.checkAfterOjama(room, '干擾方塊池已空。');
          return;
        }
      }
    }

    const ojamaTimeoutSec = room.turnTimeSeconds > 0 ? Math.min(25, room.turnTimeSeconds) : 0;
    if (ojamaTimeoutSec > 0) {
      room.turnDeadline = Date.now() + ojamaTimeoutSec * 1000;
      room.turnTimer = setTimeout(() => {
        this.handleOjamaTimeout(room);
      }, ojamaTimeoutSec * 1000);
    } else {
      room.turnDeadline = null;
    }

    this.emitRoom(room);
  }

  private handleOjamaTimeout(room: InternalRoom) {
    if (room.phase !== 'OJAMA_ATTACK') return;
    for (const attacker of room.players) {
      while (attacker.pendingOjamaAttacks > 0 && hasRemainingOjama(room.ojamaPool)) {
        const defender = room.players.find((p) => p.id !== attacker.id);
        if (!defender) break;
        const choice = chooseAiOjama(defender.board, room.ojamaPool);
        if (!choice) break;
        this.executeOjamaAttack(room, attacker, choice);
        if (room.phase !== 'OJAMA_ATTACK') return;
      }
    }
  }

  public submitOjama(socketId: string, submission: OjamaSubmission): { ok: boolean; error?: string } {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return { ok: false, error: '尚未加入房間' };
    const room = this.rooms.get(ref.roomCode);
    if (!room) return { ok: false, error: '房間不存在' };
    if (room.phase !== 'OJAMA_ATTACK') return { ok: false, error: '目前不是干擾階段' };

    const attacker = room.players.find((p) => p.id === ref.playerId);
    if (!attacker || attacker.pendingOjamaAttacks <= 0) {
      return { ok: false, error: '您目前沒有可發動的干擾攻擊' };
    }

    return this.executeOjamaAttack(room, attacker, submission);
  }

  private executeOjamaAttack(
    room: InternalRoom,
    attacker: InternalPlayer,
    submission: OjamaSubmission,
    pauseAfterDrop: boolean = false
  ): { ok: boolean; error?: string } {
    if (room.ojamaPool[submission.ojamaType] <= 0) {
      return { ok: false, error: '此種類的干擾方塊已用完' };
    }
    const defender = room.players.find((p) => p.id !== attacker.id);
    if (!defender) return { ok: false, error: '找不到對手' };

    const res = applyDrop(
      defender.board,
      defender.triggeredStars,
      submission.ojamaType,
      submission.rotation,
      submission.col,
      room.pieceCounter++,
      false, // Ojama does NOT trigger defender's stars
      STAR_VARIANTS[room.starVariant]
    );
    if (!res.valid) {
      return { ok: false, error: '干擾方塊落點超出邊界' };
    }

    room.ojamaPool[submission.ojamaType] -= 1;
    attacker.pendingOjamaAttacks -= 1;
    defender.board = res.board;
    defender.triggeredStars = res.triggeredStars;
    defender.lastDropCells = res.cells;
    if (res.overflow) defender.overflowed = true;

    const starNote =
      res.neutralizedStars.length > 0 ? '（壓毀對手的 ★，不觸發對方干擾）' : '';
    const msg = `💥 ${attacker.name} 向 ${defender.name} 投入了黑色干擾塊！${starNote}`;

    if (defender.overflowed) {
      this.finishMatch(room, `${msg} ${defender.name} 爆頂落敗！`);
      return { ok: true };
    }

    if (pauseAfterDrop) {
      room.lastEventMessage = msg;
      this.emitRoom(room);
      const t = setTimeout(() => {
        if (room.phase !== 'OJAMA_ATTACK') return;
        this.checkAfterOjama(room, msg);
      }, 820);
      room.botTimers.push(t);
      return { ok: true };
    }

    this.checkAfterOjama(room, msg);
    return { ok: true };
  }

  private checkAfterOjama(room: InternalRoom, message: string) {
    if (
      hasRemainingOjama(room.ojamaPool) &&
      room.players.some((p) => p.pendingOjamaAttacks > 0)
    ) {
      this.beginOjamaPhase(room, message);
      return;
    }

    // Clear any leftover attacks if pool ran dry
    for (const p of room.players) p.pendingOjamaAttacks = 0;
    this.advanceRound(room, message);
  }

  private advanceRound(room: InternalRoom, prevMessage: string) {
    room.roundIndex += 1;
    if (room.roundIndex >= TOTAL_ROUNDS) {
      this.finishMatch(room, '23 張方塊卡全數出完，結算總分！');
      return;
    }
    const prefix = prevMessage ? `${prevMessage} — ` : '';
    this.beginPlayingRound(room, `${prefix}第 ${room.roundIndex + 1} / ${TOTAL_ROUNDS} 回合`);
  }

  private finishMatch(room: InternalRoom, message: string) {
    this.clearRoomTimers(room);
    room.phase = 'GAME_OVER';
    room.aiShowcase = null;
    room.turnDeadline = null;
    room.lastEventMessage = message;

    const publicState = this.toPublicState(room);
    if (room.mode === 'SOLO') {
      const p = publicState.players[0];
      room.winner = {
        winnerId: p.overflowed ? null : p.id,
        winnerName: p.name,
        reason: p.overflowed ? 'overflow' : 'solo_complete',
      };
    } else if (publicState.players.length === 2) {
      room.winner = resolveWinner(publicState.players[0], publicState.players[1]);
    }

    this.emitRoom(room);
  }

  public handleDisconnect(socketId: string) {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(ref.roomCode);
    if (!room) return;

    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player) return;

    if (player.socketId === socketId) {
      player.connected = false;
      player.socketId = null;
      room.lastEventMessage = `${player.name} 暫時斷線，等待重連...`;
      this.emitRoom(room);
    }
  }

  public leaveCurrentRoom(socketId: string) {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(ref.roomCode);
    if (!room) return;

    if (room.phase === 'LOBBY') {
      room.players = room.players.filter((p) => p.id !== ref.playerId);
      if (room.players.filter((p) => !p.isBot).length === 0) {
        this.clearRoomTimers(room);
        this.rooms.delete(room.roomCode);
      } else {
        room.players.forEach((p, idx) => (p.slot = idx as 0 | 1));
        room.lastEventMessage = '有玩家離開了房間。';
        this.emitRoom(room);
      }
    } else {
      const player = room.players.find((p) => p.id === ref.playerId);
      if (player) {
        player.connected = false;
        player.socketId = null;
      }
      if (room.players.filter((p) => !p.isBot && p.connected).length === 0) {
        this.clearRoomTimers(room);
      } else {
        this.emitRoom(room);
      }
    }
  }
}
