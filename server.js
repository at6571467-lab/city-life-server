const express = require('express');
const http = require('http');
const cors = require('cors');
const { Server } = require('socket.io');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.get('/', (_req, res) => res.send('City Life multiplayer server is running.'));
app.get('/health', (_req, res) => res.json({ ok: true }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling']
});

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 50;
const rooms = new Map();
rooms.set('public-city', new Map());

function makeCode() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function getRoom(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, new Map());
  return rooms.get(roomId);
}

function roomSnapshot(roomId) {
  return Array.from(getRoom(roomId).values());
}

io.on('connection', (socket) => {
  socket.data.roomId = null;
  socket.data.player = null;
  socket.data.lastChatAt = 0;

  socket.on('joinPublicCity', (playerInfo = {}, callback = () => {}) => {
    joinRoom(socket, 'public-city', playerInfo, callback);
  });

  socket.on('createPrivateCity', (playerInfo = {}, callback = () => {}) => {
    let code;
    do {
      code = makeCode();
    } while (rooms.has(code));
    joinRoom(socket, code, playerInfo, (result) => callback({ ...result, code }));
  });

  socket.on('joinPrivateCity', ({ code, playerInfo = {} } = {}, callback = () => {}) => {
    const roomId = String(code || '').trim().toUpperCase();
    if (!roomId || !rooms.has(roomId)) {
      return callback({ ok: false, error: 'کد شهر پیدا نشد.' });
    }
    joinRoom(socket, roomId, playerInfo, callback);
  });

  socket.on('playerUpdate', (update = {}) => {
    const roomId = socket.data.roomId;
    if (!roomId || !socket.data.player) return;
    const current = getRoom(roomId).get(socket.id);
    if (!current) return;

    const next = {
      ...current,
      x: finiteOr(update.x, current.x),
      y: finiteOr(update.y, current.y),
      z: finiteOr(update.z, current.z),
      rotation: finiteOr(update.rotation, current.rotation),
      inCar: typeof update.inCar === 'boolean' ? update.inCar : current.inCar,
      updatedAt: Date.now()
    };

    getRoom(roomId).set(socket.id, next);
    socket.data.player = next;
    socket.to(roomId).emit('playerUpdated', next);
  });

  socket.on('chatMessage', (rawText) => {
    const roomId = socket.data.roomId;
    const player = socket.data.player;
    if (!roomId || !player || typeof rawText !== 'string') return;

    const now = Date.now();
    if (now - socket.data.lastChatAt < 500) return;

    const message = rawText.trim().slice(0, 240);
    if (!message) return;

    socket.data.lastChatAt = now;
    io.to(roomId).emit('chatMessage', {
      id: socket.id,
      name: String(player.name || 'بازیکن').slice(0, 24),
      text: message,
      time: now
    });
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;

    getRoom(roomId).delete(socket.id);
    socket.to(roomId).emit('playerLeft', { id: socket.id });

    if (roomId !== 'public-city' && getRoom(roomId).size === 0) {
      rooms.delete(roomId);
    }
  });
});

function joinRoom(socket, roomId, info, callback) {
  const target = getRoom(roomId);
  if (target.size >= MAX_PLAYERS) {
    return callback({ ok: false, error: 'ظرفیت شهر تکمیل است.' });
  }

  if (socket.data.roomId) leaveCurrentRoom(socket);

  const player = {
    id: socket.id,
    name: String(info.name || 'بازیکن').trim().slice(0, 24) || 'بازیکن',
    x: finiteOr(info.x, 0),
    y: finiteOr(info.y, 0),
    z: finiteOr(info.z, 0),
    rotation: finiteOr(info.rotation, 0),
    inCar: Boolean(info.inCar),
    vehicleId: typeof info.vehicleId === 'string' ? info.vehicleId.slice(0, 80) : null,
    updatedAt: Date.now()
  };

  socket.join(roomId);
  socket.data.roomId = roomId;
  socket.data.player = player;
  target.set(socket.id, player);

  socket.to(roomId).emit('playerJoined', player);
  callback({
    ok: true,
    roomId,
    playerId: socket.id,
    players: roomSnapshot(roomId)
  });
}

function leaveCurrentRoom(socket) {
  const roomId = socket.data.roomId;
  if (!roomId) return;

  getRoom(roomId).delete(socket.id);
  socket.leave(roomId);
  socket.to(roomId).emit('playerLeft', { id: socket.id });

  if (roomId !== 'public-city' && getRoom(roomId).size === 0) {
    rooms.delete(roomId);
  }

  socket.data.roomId = null;
  socket.data.player = null;
}

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`City Life server listening on ${PORT}`);
});
