// node glb-strip-tools.cjs <in.glb> <out.glb> : drops every primitive whose material is a Source 2 tool material
// (tools*: toolsblocklight, toolsnodraw, toolsclip... compile-time brushes the game never draws), then meshes and
// nodes left empty. The binary chunk is kept as it is (unreferenced bytes are harmless); image uris stay relative.
const fs = require('fs');
const [src, dst] = process.argv.slice(2);
const b = fs.readFileSync(src);
const jl = b.readUInt32LE(12);
const doc = JSON.parse(b.subarray(20, 20 + jl).toString('utf8'));
const tool = i => i !== undefined && /^tools/i.test((doc.materials[i] || {}).name || '');
let dropped = 0;
for (const m of doc.meshes) { const n = m.primitives.length; m.primitives = m.primitives.filter(p => !tool(p.material)); dropped += n - m.primitives.length; }
const keep = doc.meshes.map(m => m.primitives.length > 0);
const remap = []; let k = 0;
doc.meshes = doc.meshes.filter((m, i) => { remap[i] = keep[i] ? k++ : -1; return keep[i]; });
for (const n of doc.nodes) if (n.mesh !== undefined) { if (remap[n.mesh] < 0) delete n.mesh; else n.mesh = remap[n.mesh]; }
let json = Buffer.from(JSON.stringify(doc)); while (json.length % 4) json = Buffer.concat([json, Buffer.from(' ')]);
const rest = b.subarray(20 + jl);
const head = Buffer.alloc(20);
head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + json.length + rest.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
fs.writeFileSync(dst, Buffer.concat([head, json, rest]));
console.log(`${dropped} tool primitives dropped, ${doc.meshes.length} meshes kept`);
