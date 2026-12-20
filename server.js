const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/health', (req, res) => res.send('ok'));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// ---------- Game config (server is the authority for damage) ----------
const WEAPONS = {
  pistol:  { label: 'Pistol',  damage: 18, cooldown: 400,  maxRange: 25, mag: 12, reload: 1500, auto: false },
  rifle:   { label: 'Rifle',   damage: 12, cooldown: 110,  maxRange: 40, mag: 30, reload: 2200, auto: true },
  shotgun: { label: 'Shotgun', damage: 40, cooldown: 900,  maxRange: 12, mag: 6,  reload: 2500, auto: false, falloff: 0.8 },
  sniper:  { label: 'Sniper',  damage: 60, cooldown: 1600, maxRange: 80, mag: 5,  reload: 3000, auto: false },
};
const PARTS = { head: 2.5, body: 1, arm: 0.6, leg: 0.6 };
const COLORS = ['#ff3b30', '#34c759', '#0a84ff', '#ffd60a', '#bf5af2', '#00d4d4'];
const MAX_PLAYERS = COLORS.length;
const START_DELAY = 4000;
const ZONE_GRACE_SECS = 10;
const ZONE_DAMAGE = 3;

const rooms = new Map();
const uid = () => Math.random().toString(36).slice(2, 10);

function roomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s;
  do {
    s = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(s));
  return s;
}

function send(ws, o) {
  if (ws.readyState === 1) ws.send(JSON.stringify(o));
}
function bcast(room, o) {
  for (const p of room.players.values()) send(p.ws, o);
}
function view(room) {
  return {
    type: 'room',
    room: {
      code: room.code,
      state: room.state,
      hostId: room.hostId,
      zone: room.zone,
      startAt: room.startAt,
      now: Date.now(),
      winner: room.winner,
      players: [...room.players.values()].map((p) => ({
        id: p.id, name: p.name, color: p.color, hp: p.hp, kills: p.kills, alive: p.alive,
        lat: p.pos ? p.pos.lat : null, lng: p.pos ? p.pos.lng : null,
      })),
    },
  };
}
const pushRoom = (room) => bcast(room, view(room));

function haversine(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function checkEnd(room) {
  if (room.state !== 'playing' || room.players.size < 2) return;
  const alive = [...room.players.values()].filter((p) => p.alive);
  if (alive.length <= 1) {
    room.state = 'ended';
    room.winner = alive[0] ? alive[0].id : null;
  }
}

function resetRound(room) {
  for (const p of room.players.values()) {
    p.hp = 100; p.alive = true; p.kills = 0; p.outSecs = 0; p.lastShot = 0;
  }
  room.winner = null;
  room.dummyHp = 100;
}

function leave(ws) {
  const room = ws.room;
  if (!room) return;
  room.players.delete(ws.pid);
  ws.room = null;
  if (room.players.size === 0) { rooms.delete(room.code); return; }
  if (room.hostId === ws.pid) room.hostId = room.players.keys().next().value;
  checkEnd(room);
  pushRoom(room);
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const room = ws.room;
    const me = room && room.players.get(ws.pid);

    switch (m.type) {
      case 'create':
      case 'join': {
        if (ws.room) return;
        let r;
        if (m.type === 'create') {
          r = {
            code: roomCode(), state: 'lobby', hostId: null, zone: null,
            startAt: 0, winner: null, dummyHp: 100, players: new Map(),
          };
          rooms.set(r.code, r);
        } else {
          r = rooms.get(String(m.room || '').toUpperCase());
          if (!r) return send(ws, { type: 'error', msg: 'Indha room code illa da' });
          if (r.state !== 'lobby') return send(ws, { type: 'error', msg: 'Game already start aayiduchu' });
          if (r.players.size >= MAX_PLAYERS) return send(ws, { type: 'error', msg: 'Room full' });
        }
        const used = new Set([...r.players.values()].map((p) => p.color));
        const color = COLORS.find((c) => !used.has(c));
        const id = uid();
        const name = String(m.name || 'Player').slice(0, 12) || 'Player';
        r.players.set(id, {
          id, ws, name, color, hp: 100, kills: 0, alive: true,
          pos: null, outSecs: 0, lastShot: 0,
        });
        if (!r.hostId) r.hostId = id;
        ws.room = r; ws.pid = id;
        send(ws, { type: 'joined', id, code: r.code, name, color, weapons: WEAPONS, parts: PARTS });
        pushRoom(r);
        break;
      }

      case 'setZone': {
        if (!me || room.hostId !== me.id || room.state !== 'lobby') return;
        const lat = Number(m.lat), lng = Number(m.lng);
        const r = Math.max(30, Math.min(2000, Number(m.r) || 150));
        if (!isFinite(lat) || !isFinite(lng)) return;
        room.zone = { lat, lng, r };
        pushRoom(room);
        break;
      }

      case 'start':
      case 'restart': {
        if (!me || room.hostId !== me.id) return;
        if (m.type === 'start' && room.state !== 'lobby') return;
        if (m.type === 'restart' && room.state !== 'ended') return;
        if (m.type === 'restart') { room.state = 'lobby'; resetRound(room); pushRoom(room); return; }
        resetRound(room);
        room.state = 'playing';
        room.startAt = Date.now() + START_DELAY;
        pushRoom(room);
        break;
      }

      case 'pos': {
        if (!me) return;
        const lat = Number(m.lat), lng = Number(m.lng);
        if (isFinite(lat) && isFinite(lng)) me.pos = { lat, lng };
        break;
      }

      case 'hit': {
        if (!me || room.state !== 'playing' || Date.now() < room.startAt || !me.alive) return;
        const w = WEAPONS[m.weapon];
        const mult = PARTS[m.part];
        if (!w || !mult) return;
        const now = Date.now();
        if (now - me.lastShot < w.cooldown * 0.5) return; // basic rate limit
        me.lastShot = now;
        const dist = Math.max(0, Number(m.dist) || 0);
        if (dist > w.maxRange * 1.2) return;
        let dmg = w.damage * mult;
        if (w.falloff) dmg *= Math.max(0.3, 1 - (dist / w.maxRange) * w.falloff);
        dmg = Math.round(dmg);

        // Practice mode: alone in room -> hits on a dummy target
        if (m.target === 'dummy' && room.players.size === 1) {
          room.dummyHp = Math.max(0, room.dummyHp - dmg);
          const killed = room.dummyHp === 0;
          bcast(room, {
            type: 'hit', from: me.id, fromName: me.name, to: 'dummy', toName: 'Dummy',
            part: m.part, dmg, hp: room.dummyHp, killed, weapon: m.weapon,
          });
          if (killed) { room.dummyHp = 100; me.kills++; pushRoom(room); }
          return;
        }

        const t = room.players.get(m.target);
        if (!t || !t.alive || t.id === me.id) return;
        t.hp = Math.max(0, t.hp - dmg);
        const killed = t.hp === 0;
        if (killed) { t.alive = false; me.kills++; }
        bcast(room, {
          type: 'hit', from: me.id, fromName: me.name, to: t.id, toName: t.name,
          part: m.part, dmg, hp: t.hp, killed, weapon: m.weapon,
        });
        checkEnd(room);
        pushRoom(room);
        break;
      }
    }
  });

  ws.on('close', () => leave(ws));
  ws.on('error', () => {});
});

// Zone damage + position broadcast, once per second
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.state !== 'playing' || Date.now() < room.startAt) continue;
    if (room.zone) {
      for (const p of room.players.values()) {
        if (!p.alive || !p.pos) continue;
        const d = haversine(room.zone, p.pos);
        if (d > room.zone.r) {
          p.outSecs++;
          if (p.outSecs > ZONE_GRACE_SECS) {
            p.hp = Math.max(0, p.hp - ZONE_DAMAGE);
            if (p.hp === 0) p.alive = false;
          }
          send(p.ws, { type: 'zone', out: true, secs: p.outSecs, grace: ZONE_GRACE_SECS, over: Math.round(d - room.zone.r) });
        } else if (p.outSecs > 0) {
          p.outSecs = 0;
          send(p.ws, { type: 'zone', out: false });
        }
      }
      checkEnd(room);
    }
    pushRoom(room);
  }
}, 1000);

// Keep websockets alive through Render's proxy and drop dead ones
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Game server listening on ' + PORT));
