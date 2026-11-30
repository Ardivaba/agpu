#!/usr/bin/env node
// A&GPU signalling server: the developer's own, run anywhere (a laptop on the LAN, a VPS, next to the web build).
// Only needed when no native host is involved (a browser hosting, browsers joining each other, phones whose https
// page must reach signalling over a trusted certificate); a native host serves the same protocol itself on its game
// port (src/net/net_ws.c). Game traffic never goes through it: it only passes WebRTC offers and answers along.
// `sgpu-player --signal [PORT]` is the same server in C (no Node needed on a dedicated box).
//
//   node tools/net/signal-server.mjs [--port 27100] [--tls-port 27443 --cert cert.pem --key key.pem] [--www DIR] [--host 0.0.0.0]
//
//   --port      plain HTTP + ws:// (native peers, http / localhost pages)
//   --tls-port  HTTPS + wss:// with a real certificate (what phone browsers on an https page need)
//   --www DIR   also serve a web export from DIR (the page and its signalling on one trusted origin)
//
// Protocol (JSON text frames on ws(s)://server/sgpu; the same messages as a native host's endpoint):
//   host  → {"type":"host","room"?,"name"?,"platform"?,"game"?}   ← {"type":"room","room":"K7QPXA"}  (6 letters)
//   join  → {"type":"offer","room","id","sdp","name"?,"platform"?}  (forwarded to the room's host, with "from")
//   host  → {"type":"answer","id","sdp"}                           (forwarded to the joiner that sent that id)
//   either ← {"type":"error","id"?,"reason"}
//   GET /sgpu.json → {"server":"sgpu-signal","rooms":N}; GET /rooms.json?game=G → public rooms of a game (no SDPs)
// A room lives as long as its host's connection. No state on disk; one process (put several behind a router keyed
// by room for more).
//
// UDP on the same port number (what makes internet play work without a third party):
//   STUN Binding (RFC 5389): answers with the sender's public address, so browsers and native WebRTC peers get
//   server-reflexive ICE candidates from "stun:<this server>:<port>".
//   Native hole punching (all integers big endian):
//     host  → 'SGRB' room[6] · lan ip u32 · lan port u16      (every few s from its game socket: keeps the NAT mapping)
//           ← 'SGRb' public ip u32 · public port u16
//     join  → 'SGRJ' room[6] · nonce u32 · lan ip u32 · lan port u16
//           ← 'SGRE' nonce u32 · found u8 · host public ip · port · host lan ip · port
//     host  ← 'SGRP' nonce u32 · joiner public ip · port · joiner lan ip · port   (then both send probes at once)
//   Peers then probe each other directly ('SGRQ' nonce → 'SGRA' nonce) and play over plain UDP; no game traffic here.
//   Relay (when no hole opens: symmetric NATs, strict firewalls; SG_NET_PATH_RELAY):
//     join  → 'SGRR' room[6] · nonce u32            ← 'SGRr' nonce u32 · session u32   (allocated per session)
//     host  ← 'SGRT' session u32                    (the host's registered game socket learns the session)
//     both  ↔ 'SGRD' session u32 · datagram         (forwarded to the other end; keyed by session + sender address,
//                                                    --relay-rate bytes/s per session, idle sessions expire after 60 s)
//   A relay keeps only these small session entries: run several and give each its own rooms to scale.
import crypto from "node:crypto";
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const rooms = new Map();     // room -> { host: conn, name, game, platform }
const pending = new Map();   // offer id -> joiner conn
const www = opt("--www", null);

const roomCode = () => Array.from(crypto.randomBytes(6), (b) => ALPHA[b & 31]).join("");
const validRoom = (r) => typeof r === "string" && r.length === 6 && [...r].every((c) => ALPHA.includes(c));

// ---- a minimal RFC 6455 server side (text frames, ping/pong, close)
function accept(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }
  const acceptKey = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey}\r\n\r\n`);
  socket.setNoDelay(true);
  const conn = { socket, room: null, send: (obj) => sendText(socket, JSON.stringify(obj)) };
  let buf = Buffer.alloc(0);
  socket.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 15, masked = buf[1] >> 7;
      let len = buf[1] & 127, h = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); h = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); h = 10; }
      if (len > 1 << 20) { socket.destroy(); return; }
      const mh = masked ? 4 : 0;
      if (buf.length < h + mh + len) return;
      const payload = Buffer.from(buf.subarray(h + mh, h + mh + len));
      if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[h + (i & 3)];
      buf = buf.subarray(h + mh + len);
      if (op === 8) { socket.end(); return; }
      if (op === 9) { socket.write(Buffer.from([0x8a, 0])); continue; }
      if (op === 1) { let m; try { m = JSON.parse(payload.toString("utf8")); } catch { continue; } onMessage(conn, m); }
    }
  });
  const gone = () => {
    if (conn.room && rooms.get(conn.room)?.host === conn) { rooms.delete(conn.room); log(`room ${conn.room} closed`); }
    for (const [id, c] of pending) if (c === conn) pending.delete(id);
  };
  socket.on("close", gone);
  socket.on("error", gone);
}

function sendText(socket, text) {
  const p = Buffer.from(text, "utf8");
  const h = p.length < 126 ? Buffer.from([0x81, p.length]) : p.length < 65536 ? Buffer.from([0x81, 126, p.length >> 8, p.length & 255])
    : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(p.length)); return b; })()]);
  if (!socket.destroyed) socket.write(Buffer.concat([h, p]));
}

function onMessage(conn, m) {
  if (m.type === "host") {
    let room = validRoom(m.room) && !rooms.has(m.room) ? m.room : roomCode();
    while (rooms.has(room)) room = roomCode();
    if (conn.room && rooms.get(conn.room)?.host === conn) rooms.delete(conn.room);
    conn.room = room;
    rooms.set(room, { host: conn, name: String(m.name || "").slice(0, 31), game: String(m.game || ""), platform: m.platform | 0, t: Date.now() });
    conn.send({ type: "room", room });
    log(`room ${room} opened (${m.name || "?"}, platform ${m.platform | 0})`);
  } else if (m.type === "offer") {
    const r = rooms.get(String(m.room || "").toUpperCase());
    if (!r) { conn.send({ type: "error", id: m.id, reason: "no such room" }); return; }
    const id = String(m.id || crypto.randomBytes(6).toString("hex"));
    pending.set(id, conn);
    r.host.send({ type: "offer", id, sdp: m.sdp, name: m.name || "", platform: m.platform | 0 });
  } else if (m.type === "answer" || (m.type === "error" && m.id)) {
    const j = pending.get(String(m.id));
    if (j) { j.send(m); if (m.type === "answer") pending.delete(String(m.id)); }
  }
}

const log = (s) => { if (!argv.includes("--quiet")) console.log(`[signal] ${s}`); };

function handler(req, res) {
  const u = new URL(req.url, "http://x");
  res.setHeader("access-control-allow-origin", "*");
  if (u.pathname === "/sgpu.json") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ server: "sgpu-signal", rooms: rooms.size })); return; }
  if (u.pathname === "/rooms.json") {
    const game = u.searchParams.get("game");
    const list = [...rooms].filter(([, r]) => !game || r.game === game).map(([room, r]) => ({ room, name: r.name, platform: r.platform, game: r.game }));
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify(list)); return;
  }
  if (www) {
    const f = path.join(www, path.normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, "") || "index.html");
    if (f.startsWith(path.resolve(www)) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".gz": "application/octet-stream" };
      res.setHeader("content-type", types[path.extname(f)] || "application/octet-stream");
      fs.createReadStream(f).pipe(res);
      return;
    }
  }
  res.statusCode = 404;
  res.end();
}

// ---- UDP: STUN binding + hole-punch rendezvous
const udpRooms = new Map();   // room -> { ip, port, lanIp, lanPort, t }
const relays = new Map();     // session -> { a: {ip, port}, b: {ip, port}, tokens, at, last }
const relayRate = +opt("--relay-rate", String(4 << 20));
const relayOff = argv.includes("--no-relay");
const ipStr = (ip) => [ip >>> 24, (ip >>> 16) & 255, (ip >>> 8) & 255, ip & 255].join(".");
setInterval(() => { const now = Date.now(); for (const [k, r] of relays) if (now - r.last > 60000) relays.delete(k); }, 10000).unref();
const ipNum = (s) => s.split(".").reduce((a, b) => (a << 8 | +b) >>> 0, 0);
function onUdp(msg, rinfo, sock) {
  if (rinfo.family !== "IPv4") return;
  const ip = ipNum(rinfo.address), port = rinfo.port;
  if (msg.length >= 20 && msg.readUInt16BE(0) === 0x0001 && msg.readUInt32BE(4) === 0x2112a442) {   // STUN Binding Request
    const res = Buffer.alloc(32);
    res.writeUInt16BE(0x0101, 0); res.writeUInt16BE(12, 2); msg.copy(res, 4, 4, 20);
    res.writeUInt16BE(0x0020, 20); res.writeUInt16BE(8, 22); res.writeUInt8(0, 24); res.writeUInt8(1, 25);
    res.writeUInt16BE(port ^ 0x2112, 26); res.writeUInt32BE((ip ^ 0x2112a442) >>> 0, 28);
    sock.send(res, port, rinfo.address);
    return;
  }
  if (msg.length < 8 || msg.toString("latin1", 0, 3) !== "SGR") return;
  const kind = msg.toString("latin1", 3, 4);
  if (kind === "D") {                                    // relayed datagram
    const r = relays.get(msg.readUInt32BE(4));
    if (!r) return;
    const now = Date.now();
    r.tokens = Math.min(relayRate / 4, r.tokens + (now - r.at) * relayRate / 1000); r.at = now;
    if (r.tokens < msg.length) return;                  // over the rate: dropped, like a congested link
    r.tokens -= msg.length; r.last = now;
    const to = ip === r.a.ip && port === r.a.port ? r.b : ip === r.b.ip && port === r.b.port ? r.a : null;
    if (to) sock.send(msg, to.port, ipStr(to.ip));
    return;
  }
  if (msg.length < 10) return;
  const room = msg.toString("latin1", 4, 10);
  if (kind === "R" && msg.length >= 14 && !relayOff) {   // allocate a relay session to the room's host
    const h = udpRooms.get(room);
    if (!h || !rooms.has(room)) return;
    let sid;
    do sid = crypto.randomBytes(4).readUInt32BE(0); while (!sid || relays.has(sid));
    relays.set(sid, { a: { ip, port }, b: { ip: h.ip, port: h.port }, tokens: relayRate / 4, at: Date.now(), last: Date.now() });
    const r = Buffer.alloc(12); r.write("SGRr", 0, "latin1"); msg.copy(r, 4, 10, 14); r.writeUInt32BE(sid, 8);
    sock.send(r, port, rinfo.address);
    const t = Buffer.alloc(8); t.write("SGRT", 0, "latin1"); t.writeUInt32BE(sid, 4);
    sock.send(t, h.port, ipStr(h.ip));
    log(`relay session ${sid.toString(16)} for room ${room}`);
    return;
  }
  if (kind === "B" && msg.length >= 16) {
    udpRooms.set(room, { ip, port, lanIp: msg.readUInt32BE(10), lanPort: msg.readUInt16BE(14), t: Date.now() });
    const r = Buffer.alloc(10); r.write("SGRb", 0, "latin1"); r.writeUInt32BE(ip, 4); r.writeUInt16BE(port, 8);
    sock.send(r, port, rinfo.address);
  } else if (kind === "J" && msg.length >= 20) {
    const nonce = msg.readUInt32BE(10), h = udpRooms.get(room);
    const live = h && rooms.has(room) && Date.now() - h.t < 30000;
    const e = Buffer.alloc(21); e.write("SGRE", 0, "latin1"); e.writeUInt32BE(nonce, 4); e.writeUInt8(live ? 1 : 0, 8);
    if (live) { e.writeUInt32BE(h.ip, 9); e.writeUInt16BE(h.port, 13); e.writeUInt32BE(h.lanIp, 15); e.writeUInt16BE(h.lanPort, 19); }
    sock.send(e, port, rinfo.address);
    if (live) {
      const p = Buffer.alloc(20); p.write("SGRP", 0, "latin1"); p.writeUInt32BE(nonce, 4); p.writeUInt32BE(ip, 8); p.writeUInt16BE(port, 12);
      msg.copy(p, 14, 14, 20);   // joiner lan ip + port
      const ha = [h.ip >>> 24, (h.ip >>> 16) & 255, (h.ip >>> 8) & 255, h.ip & 255].join(".");
      sock.send(p, h.port, ha);
    }
  }
}

const host = opt("--host", "0.0.0.0");
const servers = [];
const plain = http.createServer(handler);
plain.on("upgrade", accept);
plain.listen(+opt("--port", "27100"), host, () => { log(`ws://${host}:${plain.address().port}/sgpu`); console.log(`SGPU_SIGNAL {"port":${plain.address().port}}`); });
servers.push(plain);
const udp = dgram.createSocket({ type: "udp4", reuseAddr: true });
udp.on("message", (m, r) => onUdp(m, r, udp));
udp.on("error", (e) => log(`udp: ${e.message}`));
udp.bind(+opt("--port", "27100"), host === "127.0.0.1" ? "127.0.0.1" : undefined, () => log(`udp ${udp.address().port}: STUN + hole punching`));
if (opt("--tls-port", null)) {
  const tls = https.createServer({ cert: fs.readFileSync(opt("--cert")), key: fs.readFileSync(opt("--key")) }, handler);
  tls.on("upgrade", accept);
  tls.listen(+opt("--tls-port"), host, () => log(`wss://${host}:${tls.address().port}/sgpu`));
  servers.push(tls);
}
