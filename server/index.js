import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 3001);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || '';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
if (CLIENT_ORIGIN) app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
app.use(express.json({ limit: '16kb' }));
app.get('/api/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
const httpServer = createServer(app);
const io = new Server(httpServer, { ...(CLIENT_ORIGIN ? { cors: { origin: CLIENT_ORIGIN, methods: ['GET', 'POST'] } } : {}), pingInterval: 25000, pingTimeout: 20000, maxHttpBufferSize: 1e6 });

const rooms = new Map();
const ROOM_TTL = 30 * 60 * 1000;
const DISCONNECTED_TTL = 5 * 60 * 1000;
const ROOM_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeId = (n = 6) => Array.from({ length: n }, () => ROOM_ID_CHARS[randomInt(ROOM_ID_CHARS.length)]).join('');
const makeToken = () => randomBytes(32).toString('base64url');
const hashPassword = (password, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
const verifyPassword = (password, stored) => {
  const [salt, hash] = stored.split(':');
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
const safePlayback = (room) => ({
  position: currentPosition(room), isPlaying: room.playback.isPlaying,
  speed: room.playback.speed, updatedAt: room.playback.updatedAt,
  revision: room.playback.revision
});
function currentPosition(room) {
  const p = room.playback;
  if (!p.isPlaying) return p.position;
  return Math.max(0, p.position + ((Date.now() - p.updatedAt) / 1000) * p.speed);
}
function publicRoom(room) {
  return {
    roomId: room.id, hostId: room.hostId, sharedControls: room.sharedControls,
    participants: [...room.members.values()].filter(m => !m.expired).map(m => ({ id: m.id, name: m.name, isHost: m.id === room.hostId, connected: Boolean(m.socketId), ready: m.ready })) ,
    playback: safePlayback(room)
  };
}
function emitRoom(room) { io.to(room.id).emit('room:update', publicRoom(room)); }
function fail(socket, code, message) { socket.emit('room:error', { code, message }); }
function getRoom(roomId) { return rooms.get(String(roomId || '').toUpperCase()); }
function validName(name) { return typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 32; }

app.post('/api/rooms', (req, res) => {
  const { password, name } = req.body || {};
  if (typeof password !== 'string' || password.length < 4 || password.length > 128) return res.status(400).json({ error: 'Choose a room password between 4 and 128 characters.' });
  if (!validName(name)) return res.status(400).json({ error: 'Enter a display name (up to 32 characters).' });
  let id; do { id = makeId(); } while (rooms.has(id));
  const hostId = randomBytes(12).toString('hex');
  const token = makeToken();
  const now = Date.now();
  const room = {
    id, passwordHash: hashPassword(password), hostId, sharedControls: false,
    members: new Map([[hostId, { id: hostId, token, name: name.trim(), socketId: null, ready: false, lastSeen: now, lastSeq: 0, expired: false }]]),
    playback: { position: 0, isPlaying: false, speed: 1, updatedAt: now, revision: 0 }, lastActivity: now
  };
  rooms.set(id, room);
  res.status(201).json({ roomId: id, memberId: hostId, token, isHost: true });
});

app.post('/api/rooms/join', (req, res) => {
  const { roomId, password, name } = req.body || {};
  if (typeof roomId !== 'string' || !/^[A-Z0-9]{6}$/i.test(roomId)) return res.status(400).json({ error: 'Enter a valid 6-character Room ID.' });
  const room = getRoom(roomId);
  if (!room) return res.status(404).json({ error: 'Room not found. Check the Room ID and try again.' });
  if (typeof password !== 'string' || password.length < 4 || password.length > 128 || !verifyPassword(password, room.passwordHash)) return res.status(401).json({ error: 'That room password is incorrect.' });
  if (!validName(name)) return res.status(400).json({ error: 'Enter a display name (up to 32 characters).' });
  const memberId = randomBytes(12).toString('hex');
  const token = makeToken();
  room.members.set(memberId, { id: memberId, token, name: name.trim(), socketId: null, ready: false, lastSeen: Date.now(), lastSeq: 0, expired: false });
  room.lastActivity = Date.now();
  res.status(200).json({ roomId: room.id, memberId, token, isHost: false });
});

io.on('connection', socket => {
  socket.on('room:authenticate', (auth = {}) => {
    if (!auth || typeof auth !== 'object') return fail(socket, 'INVALID', 'Invalid room credentials.');
    const { roomId, memberId, token } = auth;
    const room = getRoom(roomId);
    const member = room?.members.get(memberId);
    if (!room || !member || member.expired || typeof token !== 'string' || token !== member.token) return fail(socket, 'UNAUTHORIZED', 'This room session is no longer valid. Rejoin with the room password.');
    if (member.socketId && member.socketId !== socket.id) io.sockets.sockets.get(member.socketId)?.disconnect(true);
    member.socketId = socket.id; member.lastSeen = Date.now(); room.lastActivity = Date.now();
    socket.data.roomId = room.id; socket.data.memberId = member.id;
    socket.join(room.id);
    socket.emit('room:state', publicRoom(room));
    emitRoom(room);
  });

  socket.on('room:heartbeat', () => {
    const room = getRoom(socket.data.roomId); const member = room?.members.get(socket.data.memberId);
    if (room && member) { member.lastSeen = Date.now(); room.lastActivity = Date.now(); }
  });

  socket.on('video:ready', (payload = {}) => {
    if (!payload || typeof payload !== 'object') return;
    const { ready, fileName } = payload;
    const { roomId, memberId } = socket.data;
    const room = getRoom(roomId); const member = room?.members.get(memberId);
    if (!room || !member || typeof ready !== 'boolean') return;
    member.ready = ready; member.fileName = ready && typeof fileName === 'string' ? fileName.slice(0, 180) : null;
    room.lastActivity = Date.now(); emitRoom(room);
  });

  socket.on('controls:shared', (payload = {}) => {
    if (!payload || typeof payload !== 'object') return;
    const { enabled } = payload;
    const room = getRoom(socket.data.roomId); const member = room?.members.get(socket.data.memberId);
    if (!room || !member || member.id !== room.hostId) return fail(socket, 'FORBIDDEN', 'Only the host can change shared controls.');
    if (typeof enabled !== 'boolean') return fail(socket, 'INVALID', 'Invalid shared-control setting.');
    room.sharedControls = enabled; room.lastActivity = Date.now(); emitRoom(room);
  });

  socket.on('playback:command', (payload = {}) => {
    if (!payload || typeof payload !== 'object') return fail(socket, 'INVALID', 'Invalid playback command.');
    const room = getRoom(socket.data.roomId); const member = room?.members.get(socket.data.memberId);
    if (!room || !member) return fail(socket, 'ROOM_GONE', 'This room is no longer active.');
    if (member.id !== room.hostId && !room.sharedControls) return fail(socket, 'FORBIDDEN', 'Only the host can control playback right now.');
    const { action, value, seq } = payload;
    if (!Number.isSafeInteger(seq) || seq <= member.lastSeq) return;
    if (!['play', 'pause', 'seek', 'speed'].includes(action)) return fail(socket, 'INVALID', 'Unsupported playback action.');
    if (action === 'seek' && (!Number.isFinite(value) || value < 0 || value > 60 * 60 * 24 * 7)) return fail(socket, 'INVALID', 'Invalid playback position.');
    if (action === 'speed' && (!Number.isFinite(value) || value < 0.25 || value > 4)) return fail(socket, 'INVALID', 'Playback speed must be between 0.25x and 4x.');
    member.lastSeq = seq;
    const now = Date.now(); const position = currentPosition(room);
    const p = room.playback;
    if (action === 'play') { p.position = position; p.isPlaying = true; p.updatedAt = now; }
    if (action === 'pause') { p.position = position; p.isPlaying = false; p.updatedAt = now; }
    if (action === 'seek') { p.position = value; p.updatedAt = now; }
    if (action === 'speed') { p.position = position; p.speed = value; p.updatedAt = now; }
    p.revision += 1; room.lastActivity = now;
    io.to(room.id).emit('playback:update', { ...safePlayback(room), action, actorId: member.id, issuedAt: now });
  });

  socket.on('playback:sync-request', () => {
    const room = getRoom(socket.data.roomId);
    if (room) socket.emit('playback:update', { ...safePlayback(room), action: 'sync', issuedAt: Date.now() });
  });

  socket.on('disconnect', () => {
    const room = getRoom(socket.data.roomId); const member = room?.members.get(socket.data.memberId);
    if (!room || !member || member.socketId !== socket.id) return;
    member.socketId = null; member.lastSeen = Date.now(); room.lastActivity = Date.now(); emitRoom(room);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    for (const [memberId, member] of room.members) {
      if (!member.socketId && now - member.lastSeen > DISCONNECTED_TTL) room.members.delete(memberId);
    }
    if (room.members.size === 0 || now - room.lastActivity > ROOM_TTL) {
      io.to(id).emit('room:closed', { message: 'This room expired because it was inactive.' });
      rooms.delete(id);
    } else if (!room.members.has(room.hostId)) {
      const next = room.members.values().next().value;
      if (next) room.hostId = next.id;
      emitRoom(room);
    }
  }
}, 30_000).unref();

// In production, serve the Vite build from the same origin as the API and Socket.IO.
const clientDist = path.resolve(__dirname, '../client/dist');
app.use(express.static(clientDist));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(clientDist, 'index.html'), (err) => { if (err) next(err); });
});

httpServer.listen(PORT, '0.0.0.0', () => console.log(`LUMI server listening on :${PORT}`));
