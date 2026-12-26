import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import cors from 'cors';
import { Server } from 'socket.io';
import { GameMode, MoveSubmission, OjamaSubmission } from '@tetris-bg/shared';
import { RoomManager } from './roomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'tetris-board-game-online' });
});

// Serve built client static files in production (single-service Render deployment)
const clientDistPath = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/socket.io') || req.path.startsWith('/api')) {
      return next();
    }
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

const roomManager = new RoomManager((roomCode, state) => {
  io.to(roomCode).emit('room_state', state);
});

io.on('connection', (socket) => {
  socket.on(
    'create_room',
    (
      payload: {
        sessionId: string;
        playerName: string;
        mode: GameMode;
        turnTimeSeconds?: number;
        ojamaEnabled?: boolean;
      },
      ack?: (res: unknown) => void
    ) => {
      const { roomCode, state } = roomManager.createRoom(
        socket.id,
        payload.sessionId,
        payload.playerName,
        payload.mode,
        payload.turnTimeSeconds ?? 60,
        payload.ojamaEnabled ?? true
      );
      socket.join(roomCode);
      ack?.({ ok: true, roomCode, state });
      io.to(roomCode).emit('room_state', state);
    }
  );

  socket.on(
    'join_room',
    (
      payload: {
        sessionId: string;
        roomCode: string;
        playerName: string;
      },
      ack?: (res: unknown) => void
    ) => {
      const result = roomManager.joinRoom(
        socket.id,
        payload.sessionId,
        payload.roomCode,
        payload.playerName
      );
      if (result.ok) {
        socket.join(result.roomCode);
      }
      ack?.(result);
    }
  );

  socket.on('set_ready', (payload: { ready: boolean }, ack?: (res: unknown) => void) => {
    const res = roomManager.setReady(socket.id, payload.ready);
    ack?.(res);
  });

  socket.on('submit_move', (payload: MoveSubmission, ack?: (res: unknown) => void) => {
    const res = roomManager.submitMove(socket.id, payload);
    ack?.(res);
  });

  socket.on('submit_ojama', (payload: OjamaSubmission, ack?: (res: unknown) => void) => {
    const res = roomManager.submitOjama(socket.id, payload);
    ack?.(res);
  });

  socket.on('rematch', (ack?: (res: unknown) => void) => {
    const res = roomManager.rematch(socket.id);
    ack?.(res);
  });

  socket.on('leave_room', () => {
    roomManager.leaveCurrentRoom(socket.id);
  });

  socket.on('disconnect', () => {
    roomManager.handleDisconnect(socket.id);
  });
});

const PORT = Number(process.env.PORT) || 3001;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Tetris Board Game server running on http://localhost:${PORT}`);
});
