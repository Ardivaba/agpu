// Multiplayer for the web build: the runtime's session transport (src/net/net.c) sends datagrams through
// web/compat/net_web.c to this layer, which carries them over WebRTC data channels (unordered, no retransmits): the
// same "sgpu" channel a native host opens (src/net/net_rtc.c), so browsers and native peers play together.
//
// Joining (?join=CODE, a link ending in a code, or ?join=192.168.1.5:27015):
//   - a join code is the host's address (joinCode / parseJoinCode below = src/net/net_code.c). A native host serves the
//     signalling itself: a WebSocket on its game port (src/net/net_ws.c), see directSignalling. Nothing else involved.
//   - anything else is a room name of a signalling provider (a browser can't listen, so a browser HOST needs one):
//       BroadcastChannel ("local"): pages of the same browser (tests, the editor's preview)
//       Firebase Realtime Database: optional adapter, the database URL from net.json (deploy.mjs --with-net)
// ICE: none by default (host candidates: same network). STUN / TURN servers come from net.json "ice" or the
// project ("sgpu.net.ice"), never a hard-coded third party.

const HOST_IP = 0x0afe0001;       // 10.254.0.1
const CLIENT_PORT = 40000;
const PLATFORM_WEB = 1;           // SG_NET_PLATFORM_WEB

// ---- join codes: the host's IPv4 + port in 32 letters (no 0 O 1 I); identical to src/net/net_code.c
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BASE_PORT = 27015;
export function joinCode(ip, port = BASE_PORT) {
  const p = String(ip).split(".").map(Number);
  if (p.length !== 4 || p.some((x) => !(x >= 0 && x <= 255))) return "";
  const v32 = ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
  const k = port - BASE_PORT;
  let v, len;
  if (p[0] === 192 && p[1] === 168 && k >= 0 && k < 16) { v = BigInt(k) << 16n | BigInt(v32 & 0xffff); len = 4; }
  else if (k >= 0 && k < 8) { v = BigInt(k) << 32n | BigInt(v32); len = 7; }
  else { v = BigInt(port) << 32n | BigInt(v32); len = 10; }
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHA[Number((v >> BigInt(5 * (len - 1 - i))) & 31n)];
  return s;
}
// a code, a link ending in one, or "ip:port" → { ip, port }, else null (a provider room name)
export function parseJoinCode(text) {
  let t = String(text || "").trim();
  const m = /^(\d+\.\d+\.\d+\.\d+)(?::(\d+))?$/.exec(t);
  if (m) return { ip: m[1], port: +(m[2] || BASE_PORT) };
  const j = t.indexOf("join=");
  if (j >= 0) t = t.slice(j + 5).split(/[&#]/)[0];
  else if (t.includes("://")) t = t.slice(t.lastIndexOf("/") + 1);
  t = t.replace(/[\s-]/g, "").toUpperCase();
  if (![4, 7, 10].includes(t.length) || [...t].some((c) => !ALPHA.includes(c))) return null;
  let v = 0n;
  for (const c of t) v = v << 5n | BigInt(ALPHA.indexOf(c));
  let ip, port;
  if (t.length === 4) { ip = 0xc0a80000 + Number(v & 0xffffn); port = BASE_PORT + Number(v >> 16n); }
  else if (t.length === 7) { ip = Number(v & 0xffffffffn); port = BASE_PORT + Number(v >> 32n); }
  else { ip = Number(v & 0xffffffffn); port = Number((v >> 32n) & 0xffffn); if (!port) return null; }
  return { ip: [ip >>> 24, (ip >>> 16) & 255, (ip >>> 8) & 255, ip & 255].join("."), port };
}

function waitIce(pc, ms = 4000) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { if (pc.iceGatheringState === "complete") { pc.removeEventListener("icegatheringstatechange", done); resolve(); } };
    pc.addEventListener("icegatheringstatechange", done);
    setTimeout(resolve, ms);
  });
}

// ---- signalling transports: { listenOffers(cb(id, sdp)), sendAnswer(id, sdp), sendOffer(id, sdp, info), listenAnswer(id, cb(sdp)), close() }

// A native host's own signalling (src/net/net_ws.c): ws://<ip>:<port>/sgpu, offer in, answer out. Join only.
// (A page served over https can only open wss://: put the host behind TLS, or serve the page over http / localhost.)
export function directSignalling({ ip, port }, log = () => {}) {
  const scheme = typeof location !== "undefined" && location.protocol === "https:" && !/^(127\.|localhost)/.test(ip) ? "wss" : "ws";
  const ws = new WebSocket(`${scheme}://${ip}:${port}/sgpu`);
  const queue = [], answers = [];
  ws.onopen = () => { for (const m of queue.splice(0)) ws.send(m); };
  ws.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === "answer") for (const a of answers) if (!m.id || a.id === m.id) a.cb(m.sdp);
    if (m.type === "error") log(`the host refused: ${m.reason}`);
  };
  ws.onerror = () => log(`can't reach the host's signalling at ${scheme}://${ip}:${port}`);
  return {
    listenOffers() { throw new Error("a page can't host through direct signalling"); },
    sendAnswer() { },
    sendOffer(id, sdp, info = {}) {
      const m = JSON.stringify({ type: "offer", id, sdp, platform: PLATFORM_WEB, ...info });
      if (ws.readyState === 1) ws.send(m); else queue.push(m);
    },
    listenAnswer(id, cb) { answers.push({ id, cb }); },
    close() { try { ws.close(); } catch { } },
  };
}
export function localSignalling(room) {
  const ch = new BroadcastChannel("sgpu-net-" + room);
  const handlers = [];
  ch.onmessage = (e) => { for (const h of handlers) h(e.data); };
  return {
    listenOffers(cb) { handlers.push((m) => { if (m.kind === "offer") cb(m.id, m.sdp); }); },
    sendAnswer(id, sdp) { ch.postMessage({ kind: "answer", id, sdp }); },
    sendOffer(id, sdp, info = {}) { ch.postMessage({ kind: "offer", id, sdp, ...info }); },
    listenAnswer(id, cb) { handlers.push((m) => { if (m.kind === "answer" && m.id === id) cb(m.sdp); }); },
    close() { ch.close(); },
  };
}

// The developer's own signalling server (tools/net/signal-server.mjs or `sgpu-player --signal`): rooms for hosts that
// can't listen (a page) and a trusted certificate for https pages (wss://). Native hosts register there too when the
// project names it ("sgpu.net.server"). url: "wss://signal.example:27443/sgpu" (or "ws://..." from http pages).
export function serverSignalling(url, room, log = () => {}) {
  const ws = new WebSocket(/^wss?:\/\//.test(url) ? url : "ws://" + url);
  const queue = [], answers = [], offerHandlers = [];
  let assigned = room;
  const send = (m) => { const t = JSON.stringify(m); if (ws.readyState === 1) ws.send(t); else queue.push(t); };
  ws.onopen = () => { for (const t of queue.splice(0)) ws.send(t); };
  ws.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === "room") { assigned = m.room; log(`room ${m.room} on ${url}`); }
    else if (m.type === "offer") for (const h of offerHandlers) h(m.id, m.sdp);
    else if (m.type === "answer") for (const a of answers) if (a.id === m.id) a.cb(m.sdp);
    else if (m.type === "error") log(`signalling: ${m.reason}`);
  };
  ws.onerror = () => log(`can't reach the signalling server ${url}`);
  return {
    get room() { return assigned; },
    listenOffers(cb) { offerHandlers.push(cb); send({ type: "host", room, platform: PLATFORM_WEB }); },
    sendAnswer(id, sdp) { send({ type: "answer", id, sdp }); },
    sendOffer(id, sdp, info = {}) { send({ type: "offer", room, id, sdp, platform: PLATFORM_WEB, ...info }); },
    listenAnswer(id, cb) { answers.push({ id, cb }); },
    close() { try { ws.close(); } catch { } },
  };
}

export function firebaseSignalling(databaseURL, room) {
  const base = `${databaseURL.replace(/\/$/, "")}/sgpu-rooms/${encodeURIComponent(room)}`;
  const sources = [];
  const put = (path, value) => fetch(`${base}/${path}.json`, { method: "PUT", body: JSON.stringify(value) });
  const stream = (path, cb) => {
    const es = new EventSource(`${base}/${path}.json`);
    sources.push(es);
    const handle = (e) => {
      const { path: p, data } = JSON.parse(e.data);
      if (data === null) return;
      if (p === "/") { if (typeof data === "object") for (const k in data) cb(k, data[k]); else cb(null, data); }
      else cb(p.replace(/^\//, "").split("/")[0], data);
    };
    es.addEventListener("put", handle);
    es.addEventListener("patch", handle);
  };
  put("created", Date.now());
  return {
    listenOffers(cb) { stream("offers", (id, v) => { if (id && v && v.sdp) cb(id, v.sdp); }); },
    sendAnswer(id, sdp) { put(`answers/${id}`, { sdp, t: Date.now() }); },
    sendOffer(id, sdp, info = {}) { put(`offers/${id}`, { sdp, t: Date.now(), ...info }); },
    listenAnswer(id, cb) { stream(`answers/${id}`, (k, v) => { const sdp = v && v.sdp ? v.sdp : (k === "sdp" ? v : null); if (sdp) cb(sdp); }); },
    close() { for (const s of sources) s.close(); },
  };
}

// ---- the datagram layer Module.sgpuNet (net_web.c's EM_JS calls)
export function createNet({ makeSignalling, ice = [], name = "", log = () => {} }) {
  const ICE = ice;
  const socks = new Map();          // sock -> { port, queue }
  let room = null, role = null, sig = null;
  const peers = new Map();          // host: client ip -> { pc, dc }
  let hostPeer = null;              // client: { pc, dc }
  let hostPort = 27015;
  let nextClient = 1;
  const status = { role: null, room: null, peers: 0, state: "offline", sent: 0, dropped: 0, received: 0, buffered: 0 };

  const deliver = (ip, port, data) => {
    // the most recently opened socket receives (one endpoint per page)
    let s = null;
    for (const v of socks.values()) s = v;
    status.received++;
    if (s && s.queue.length < 4096) s.queue.push({ ip, port, data: new Uint8Array(data) });
  };

  // port: a number, or a function (the client: the host's port is the one the runtime sends to, known only then)
  function wire(dc, ip, port) {
    dc.binaryType = "arraybuffer";
    dc.onmessage = (e) => deliver(ip, typeof port === "function" ? port() : port, e.data);
  }

  async function hostRoom(code) {
    room = code; role = "host";
    sig = makeSignalling(room);
    status.role = "host"; status.room = room; status.state = "waiting for players";
    sig.listenOffers(async (id, sdp) => {
      if ([...peers.values()].some(p => p.id === id)) return;
      const ip = 0x0a000000 | nextClient++;
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const peer = { id, pc, dc: null };
      peers.set(ip, peer);
      pc.ondatachannel = (e) => { peer.dc = e.channel; wire(peer.dc, ip, CLIENT_PORT); e.channel.onopen = () => { status.peers++; status.state = "hosting"; log(`player connected (${status.peers})`); }; e.channel.onclose = () => { status.peers = Math.max(0, status.peers - 1); if (!status.peers) status.state = "waiting for players"; }; };
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await waitIce(pc);
      sig.sendAnswer(id, pc.localDescription.sdp);
    });
  }

  async function joinRoom(code) {
    room = code; role = "client";
    const direct = parseJoinCode(code);
    sig = direct ? directSignalling(direct, log) : makeSignalling(room);
    if (direct) log(`joining ${direct.ip}:${direct.port}`);
    status.role = "client"; status.room = room; status.state = "connecting";
    const id = Math.random().toString(36).slice(2, 10);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const dc = pc.createDataChannel("sgpu", { ordered: false, maxRetransmits: 0 });
    hostPeer = { pc, dc };
    wire(dc, HOST_IP, () => hostPort);
    dc.onopen = () => { status.state = "connected"; log("connected to the host"); };
    dc.onclose = () => { status.state = "disconnected"; };
    sig.listenAnswer(id, async (sdp) => { if (!pc.currentRemoteDescription) await pc.setRemoteDescription({ type: "answer", sdp }); });
    await pc.setLocalDescription(await pc.createOffer());
    await waitIce(pc);
    sig.sendOffer(id, pc.localDescription.sdp, { name });
  }

  const send = (dc, data) => {
    if (dc) status.buffered = dc.bufferedAmount;
    if (!dc || dc.readyState !== "open" || dc.bufferedAmount > (1 << 20)) { status.dropped++; return; }   // UDP: drop
    status.sent++;
    dc.send(data.slice());
  };

  return {
    status,
    // the page: host a room (before sgw_net_host) / the code to join (sgw_net_join resolves it)
    host(code) { hostRoom(code); },
    open(sock) { socks.set(sock, { port: 0, queue: [] }); return 0; },
    bind(sock, port) { const s = socks.get(sock); if (!s) return -1; s.port = port || CLIENT_PORT; if (role === "host") hostPort = s.port; return s.port; },
    send(sock, ip, port, data) {
      if (role === "host") { const p = peers.get(ip); if (p) send(p.dc, data); }
      else if (hostPeer) { hostPort = port; send(hostPeer.dc, data); }
      return data.length;
    },
    recv(sock) { const s = socks.get(sock); return s && s.queue.length ? s.queue.shift() : null; },
    close(sock) { socks.delete(sock); },
    resolve(name) { const code = String(name).trim(); if (role !== "client" || room !== code) joinRoom(code); return HOST_IP; },
    lanList() { return []; },   // browsers can't broadcast: sg_net_lan_list is 0 on the web
    leave() { for (const p of peers.values()) p.pc.close(); peers.clear(); if (hostPeer) hostPeer.pc.close(); hostPeer = null; if (sig) sig.close(); sig = null; role = null; room = null; status.state = "offline"; },
  };
}

// a provider room: 6 letters of the join-code alphabet (address codes are 4, 7 or 10 letters, so they never collide)
export function roomCode() {
  let s = "";
  for (let i = 0; i < 6; i++) s += ALPHA[Math.floor(Math.random() * ALPHA.length)];
  return s;
}
