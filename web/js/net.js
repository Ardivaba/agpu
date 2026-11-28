// Multiplayer for the web build: the runtime's UDP transport (src/net/net.c, unchanged) sends datagrams through
// web/compat/net_web.c to this layer, which carries them over WebRTC data channels (unordered, no retransmits).
// The host is a browser too: it opens a room; players join it with the room code (the share link has ?join=CODE).
//
// Signalling (only to set up the peer connections; game traffic is peer to peer):
//   - Firebase Realtime Database (REST + EventSource; the database URL comes from net.json, written by deploy.mjs
//     --with-net), the default on a deployed site
//   - BroadcastChannel ("local"): pages of the same browser, for tests
// ICE: Google's public STUN server. There is no TURN server, so some strict NATs can't connect.

const HOST_IP = 0x0afe0001;       // 10.254.0.1
const CLIENT_PORT = 40000;
const ICE = [{ urls: "stun:stun.l.google.com:19302" }];

function waitIce(pc, ms = 4000) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { if (pc.iceGatheringState === "complete") { pc.removeEventListener("icegatheringstatechange", done); resolve(); } };
    pc.addEventListener("icegatheringstatechange", done);
    setTimeout(resolve, ms);
  });
}

// ---- signalling transports: { listenOffers(cb(id, sdp)), sendAnswer(id, sdp), sendOffer(id, sdp), listenAnswer(id, cb(sdp)), close() }
export function localSignalling(room) {
  const ch = new BroadcastChannel("sgpu-net-" + room);
  const handlers = [];
  ch.onmessage = (e) => { for (const h of handlers) h(e.data); };
  return {
    listenOffers(cb) { handlers.push((m) => { if (m.kind === "offer") cb(m.id, m.sdp); }); },
    sendAnswer(id, sdp) { ch.postMessage({ kind: "answer", id, sdp }); },
    sendOffer(id, sdp) { ch.postMessage({ kind: "offer", id, sdp }); },
    listenAnswer(id, cb) { handlers.push((m) => { if (m.kind === "answer" && m.id === id) cb(m.sdp); }); },
    close() { ch.close(); },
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
    sendOffer(id, sdp) { put(`offers/${id}`, { sdp, t: Date.now() }); },
    listenAnswer(id, cb) { stream(`answers/${id}`, (k, v) => { const sdp = v && v.sdp ? v.sdp : (k === "sdp" ? v : null); if (sdp) cb(sdp); }); },
    close() { for (const s of sources) s.close(); },
  };
}

// ---- the datagram layer Module.sgpuNet (net_web.c's EM_JS calls)
export function createNet({ makeSignalling, log = () => {} }) {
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
    sig = makeSignalling(room);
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
    sig.sendOffer(id, pc.localDescription.sdp);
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
    leave() { for (const p of peers.values()) p.pc.close(); peers.clear(); if (hostPeer) hostPeer.pc.close(); hostPeer = null; if (sig) sig.close(); sig = null; role = null; room = null; status.state = "offline"; },
  };
}

export function roomCode() {
  const a = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}
