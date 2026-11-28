// Author the island's modular timber landing and camp furniture. No downloads or npm dependencies.
// Run: node examples/island-gs/tools/harbor-props.mjs
// All meshes are metres, Y up. A pier section's origin is its walking deck centre; +Z follows the pier.
// Set Prop.SnapToTerrain=false on fixed pier pieces and Prop.Kind=0, Sway=0, LeafMaterials=0 on all pieces.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "models/harbor");
fs.mkdirSync(out, { recursive: true });
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((v, x, i) => v + x * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => mul(a, 1 / Math.max(Math.hypot(...a), 1e-9));
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const hash = x => { const n = Math.sin(x * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
const clamp = x => Math.max(0, Math.min(1, x));

// The four material tiles are baked value fields, not photographs: broad wood grain, end grain, rope and iron.
// Their scale stays subordinate to the bevelled geometry and matches the island's authored stylised vegetation.
function crc32(data) {
  let c = 0xffffffff;
  for (const b of data) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(name, data) {
  const t = Buffer.from(name), n = Buffer.alloc(4), c = Buffer.alloc(4);
  n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([n, t, data, c]);
}
function png(file, size, pixel) {
  const h = Buffer.alloc(13); h.writeUInt32BE(size); h.writeUInt32BE(size, 4); h[8] = 8; h[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = pixel(x, y); for (let k = 0; k < 4; k++) raw[y * (size * 4 + 1) + 1 + x * 4 + k] = Math.round(clamp(c[k]) * 255);
  }
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", h), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
for (const set of ["timber", "canvas"]) {
  const size = 1024, tile = size / 2;
  png(path.join(out, `${set}_albedo.png`), size, (x, y) => {
    const slot = Math.floor(x / tile) + 2 * Math.floor(y / tile), u = (x % tile + 0.5) / tile, v = (y % tile + 0.5) / tile;
    let base, shade;
    if (slot === 0) {
      const grain = Math.sin(v * 84 + Math.sin(u * 6.283) * 2 + Math.sin(u * 12.566 + v * 6) * 0.7);
      const broad = Math.sin(v * 25.132 + Math.sin(u * 6.283) * 0.8);
      const knot = Math.hypot((u - 0.34) * 3, (v - 0.58) * 9);
      const ring = Math.sin(knot * 28) * Math.exp(-knot * 3);
      shade = 0.92 + 0.055 * broad + 0.035 * grain + 0.08 * ring;
      base = [0.57, 0.38, 0.205];
    } else if (slot === 1 && set === "timber") {
      const r = Math.hypot((u - 0.48) * 1.1, v - 0.51);
      shade = 0.88 + Math.sin(r * 120 + Math.sin(Math.atan2(v - 0.51, u - 0.48) * 3) * 0.7) * 0.08;
      base = [0.64, 0.46, 0.27];
    } else if (slot === 1) {
      const fold = Math.sin(v * 12.566 + Math.sin(u * 6.283) * 0.4);
      shade = 0.95 + 0.045 * fold + Math.sin(u * 240) * Math.sin(v * 240) * 0.01;
      base = [0.83, 0.68, 0.42];
    } else if (slot === 2) {
      shade = 0.91 + Math.sin((v * 5 + u * 2) * 6.283) * 0.06 + Math.sin(v * 200 + u * 75) * 0.025;
      base = [0.74, 0.60, 0.36];
    } else {
      shade = 0.94 + Math.sin(u * 31.416) * Math.sin(v * 25.132) * 0.055;
      base = [0.22, 0.27, 0.28];
    }
    return [...base.map(c => c * shade), 1];
  });
  png(path.join(out, `${set}_normal.png`), size, (x, y) => {
    const slot = Math.floor(x / tile) + 2 * Math.floor(y / tile);
    return [0.5, 0.5, slot === 3 ? 0.48 : slot === 2 ? 0.92 : 0.8, 1];
  });
}

class Mesh {
  p = []; n = []; uv = []; ix = [];
  face(points, slot = 0, uvs = null, outward = null) {
    let normal = norm(cross(sub(points[1], points[0]), sub(points[2], points[0])));
    if (outward && dot(normal, outward) < 0) { points = [...points].reverse(); if (uvs) uvs = [...uvs].reverse(); normal = mul(normal, -1); }
    if (!uvs) {
      const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
      uvs = points.map(p => axis === 0 ? [p[2] * 0.7, p[1] * 0.7] : axis === 1 ? [p[0] * 0.35, p[2] * 0.7] : [p[0] * 0.35, p[1] * 0.7]);
    }
    const base = this.p.length / 3;
    for (let i = 0; i < points.length; i++) { this.p.push(...points[i]); this.n.push(...normal); this.uv.push(uvs[i][0] + slot * 1000, uvs[i][1]); }
    for (let i = 1; i < points.length - 1; i++) this.ix.push(base, base + i, base + i + 1);
  }
  // Four eight-sided cross sections bevel all long edges and both end faces of a rectangular timber.
  beam(center, size, bevel = 0.025, slot = 0, seed = 0, transform = p => p) {
    const [lx, ly, lz] = size, b = Math.min(bevel, ...size.map(v => v * 0.24));
    const section = (hy, hz, c) => [[hy, hz-c],[hy-c,hz],[-hy+c,hz],[-hy,hz-c],[-hy,-hz+c],[-hy+c,-hz],[hy-c,-hz],[hy,-hz+c]];
    const rings = [-lx/2, -lx/2+b, lx/2-b, lx/2].map((x, k) => section(ly/2-(k===0||k===3?b:0), lz/2-(k===0||k===3?b:0), b*0.7).map(([y,z]) => {
      const q = [x + center[0], y + center[1] + x/lx * (hash(seed)-0.5)*0.012, z+center[2]];
      return transform(q);
    }));
    const mid = transform(center);
    for (let k = 0; k < 3; k++) for (let j = 0; j < 8; j++) {
      const q = [rings[k][j], rings[k][(j+1)%8], rings[k+1][(j+1)%8], rings[k+1][j]];
      this.face(q, slot, null, sub(mul(q.reduce(add), 0.25), mid));
    }
    this.face(rings[0], slot === 0 ? 1 : slot, null, sub(mul(rings[0].reduce(add), 1/8),mid));
    this.face(rings[3], slot === 0 ? 1 : slot, null, sub(mul(rings[3].reduce(add), 1/8),mid));
  }
  tube(points, radius, slot = 0, sides = 10, rough = 0, cap = true) {
    const rings = points.map((p, i) => {
      const t = norm(sub(points[Math.min(i+1,points.length-1)], points[Math.max(i-1,0)]));
      const side = norm(cross(t, Math.abs(t[1]) > 0.9 ? [1,0,0] : [0,1,0])), up = cross(t,side);
      const r = Array.isArray(radius) ? radius[i] : radius;
      return Array.from({length:sides}, (_, j) => {
        const a = j/sides*Math.PI*2, rr = r*(1+rough*Math.sin(j*2.3+i*0.9));
        return add(p, add(mul(side,Math.cos(a)*rr),mul(up,Math.sin(a)*rr)));
      });
    });
    for (let i=0;i<rings.length-1;i++) for(let j=0;j<sides;j++) {
      const q=[rings[i][j],rings[i][(j+1)%sides],rings[i+1][(j+1)%sides],rings[i+1][j]];
      this.face(q,slot,[[i*0.4,j/sides], [i*0.4,(j+1)/sides],[(i+1)*0.4,(j+1)/sides],[(i+1)*0.4,j/sides]], sub(mul(q.reduce(add),0.25),lerp(points[i],points[i+1],0.5)));
    }
    if(cap) {
      const uv=Array.from({length:sides},(_,j)=>[0.5+Math.cos(j/sides*Math.PI*2)*0.45,0.5+Math.sin(j/sides*Math.PI*2)*0.45]);
      this.face(rings[0],slot===0?1:slot,uv,sub(points[0],points[1]));
      this.face(rings.at(-1),slot===0?1:slot,uv,sub(points.at(-1),points.at(-2)));
    }
  }
  rope(a,b,sag=0.12,r=0.032) {
    this.tube(Array.from({length:17},(_,i)=>{const p=lerp(a,b,i/16);p[1]-=Math.sin(i/16*Math.PI)*sag;return p;}),r,2,8);
  }
  coil(center,radius=0.15,turns=3,r=0.022) {
    this.tube(Array.from({length:turns*24+1},(_,i)=>{
      const a=i/24*Math.PI*2;return add(center,[Math.cos(a)*radius,i/(turns*24)*turns*r*1.8,Math.sin(a)*radius]);
    }),r,2,7);
  }
  nail(p) { this.tube([add(p,[0,-0.012,0]),p],0.018,3,6); }
}

function post(m,x,z,top=1.04,bottom=-3.4,lean=0.03) {
  m.tube([[x,bottom,z],[x-lean,top-0.22,z+lean],[x+lean*0.2,top,z]], [0.15,0.13,0.12],0,10,0.055);
  m.tube([[x,top-0.1,z],[x,top-0.015,z]],0.143,3,10);
  m.coil([x,0.82,z],0.152,3,0.023);
  m.coil([x,0.34,z],0.152,2,0.021);
}

const assets = [];
const section = new Mesh();
for(let i=0;i<16;i++) {
  const z=-2+(i+0.5)*0.25, len=3+(hash(i+1)-0.5)*0.11, y=-0.07+(hash(i+31)-0.5)*0.012;
  section.beam([(hash(i+75)-0.5)*0.035,y,z],[len,0.14,0.238],0.025,0,i);
  for(const x of [-1.22,1.22]) section.nail([x,y+0.073,z]);
}
for(const x of [-1.22,1.22]) {
  section.beam([x,-0.27,0],[0.22,0.28,4.02],0.028,0,4);
  for(const z of [-1.75,1.75]) section.tube([[x,-4.5,z],[x+0.025,-0.18,z]], [0.16,0.14],0,10,0.06);
}
for(const z of [-1.72,1.72]) section.beam([0,-0.48,z],[3.1,0.25,0.22],0.027,0,9);
for(const x of [-1.57,1.57]) {
  for(const z of [-2,2]) post(section,x,z,1.04,-0.58,0.025);
  section.rope([x,0.91,-2],[x,0.91,2],0.16,0.037);
  section.rope([x,0.42,-2],[x,0.42,2],0.09,0.028);
}
assets.push({name:"harbor_pier_section",m:section,anchor:"deck centre at y=0",deck:{width:3,length:4,top:0},description:"Four-metre landing module: sixteen bevelled boards, pilings, bearers, nail heads and two side rope rails. Open ends join at 4m centres."});

const stairs = new Mesh();
// Six generous treads bridge a metre of height over three metres of run. Upper end is +Z.
for(let i=0;i<6;i++) {
  const z=-1.5+(i+0.5)*0.5, top=-1+(i+1)/6;
  stairs.beam([0,top-0.065,z],[3.02+(hash(i+31)-0.5)*0.05,0.13,0.49],0.024,0,i+40);
  stairs.beam([0,top-0.18,z-0.22],[2.9,0.22,0.055],0.01,0,i+42);
  for(const x of [-1.22,1.22]) stairs.nail([x,top+0.003,z]);
}
for(const x of [-1.22,1.22]) stairs.beam([x,-0.7,0],[0.22,0.25,3.2],0.027,0,7,p=>[p[0],p[1]+p[2]/3,p[2]]);
for(const x of [-1.57,1.57]) {
  stairs.tube([[x,-1.4,-1.5],[x,-0.02,-1.5]],0.11,0,10);
  stairs.tube([[x,-0.5,1.5],[x,0.98,1.5]],0.11,0,10);
  stairs.rope([x,-0.1,-1.5],[x,0.9,1.5],0.075,0.036);
  stairs.coil([x,-0.19,-1.5],0.125,3,0.022);stairs.coil([x,0.81,1.5],0.125,3,0.022);
}
assets.push({name:"harbor_stairs",m:stairs,anchor:"upper-deck reference y=0, horizontal footprint centre",deck:{width:3,length:3,low:-1,high:0,ascentAxis:"+Z",steps:6},description:"Six broad treads rising one metre; +Z joins the pier, -Z meets the beach."});

const singlePost=new Mesh();post(singlePost,0,0,1.04,-1.5,0.025);
assets.push({name:"harbor_post",m:singlePost,anchor:"deck plane at y=0",description:"Carved iron-capped mooring post with two rope bindings; bury or set the deck plane explicitly."});

const bollard=new Mesh();
bollard.beam([0,0.12,0],[0.6,0.24,0.54],0.06,0,4);
bollard.tube([[0,0.18,0],[0,0.63,0]],[0.19,0.16],0,10,0.03);
bollard.beam([0,0.65,0],[0.82,0.16,0.2],0.045,3);
bollard.coil([0,0.27,0],0.205,4,0.027);
assets.push({name:"harbor_bollard",m:bollard,ground:true,description:"Low timber mooring bollard with a broad iron cross-head and thick rope coil."});

for(const [name,length,branched] of [["harbor_driftwood",4.2,false],["harbor_branch_log",3.2,true]]) {
  const log=new Mesh();
  const points=Array.from({length:13},(_,i)=>{const t=i/12;return [(t-0.5)*length,0.29+Math.sin(t*3.6)*0.07,Math.sin(t*2.5)*0.13];});
  log.tube(points,points.map((_,i)=>0.29-i/12*0.12),0,13,0.13);
  log.tube([[0.3,0.36,0.1],[0.68,0.60,-0.28],[0.95,0.66,-0.43]],[0.13,0.09,0.055],0,9,0.08);
  if(branched) {
    log.tube([[-0.7,0.28,0.08],[-1.14,0.24,0.55],[-1.55,0.21,0.84]],[0.15,0.105,0.055],0,10,0.1);
    log.tube([[1.2,0.30,0.06],[1.65,0.39,0.31],[1.9,0.41,0.44]],[0.11,0.07,0.025],0,8,0.1);
  }
  // A few raised longitudinal splinters give the weathered silhouette authored breaks without noisy surface detail.
  for(let i=0;i<4;i++) log.tube([[-1.1+i*0.52,0.52,0.03],[-0.55+i*0.52,0.56,0.035],[0.02+i*0.52,0.46,0.05]],[0.024,0.033,0.005],0,5);
  assets.push({name,m:log,ground:true,description:"Weathered fallen timber with tapered, crooked silhouette, exposed end grain and broken branch stubs. Long axis X."});
}

const bench=new Mesh();
for(const z of [-0.2,0.2]) bench.beam([0,0.48,z],[2.25,0.13,0.37],0.03,0,5+z);
for(const x of [-0.83,0.83]) {
  bench.beam([x,0.23,0],[0.22,0.46,0.73],0.03,0,4);
  bench.tube([[x,0.41,-0.31],[x-0.08,1.1,-0.48]],0.07,0,8);
}
bench.beam([0,0.93,-0.43],[2.18,0.25,0.12],0.027,0,8);
assets.push({name:"harbor_bench",m:bench,ground:true,description:"Rough-built camp bench with two broad seat boards and a low angled back. Front faces +Z."});

const sign=new Mesh();
sign.tube([[0,0,0],[0.025,1.88,0]],[0.10,0.075],0,9,0.05);
const polygon=[[-0.72,1.48],[0.48,1.48],[0.82,1.68],[0.48,1.88],[-0.72,1.88]];
for(const z of [-0.065,0.065]) sign.face(polygon.map(([x,y])=>[x,y,z]),0,null,[0,0,Math.sign(z)]);
for(let i=0;i<polygon.length;i++) {const a=polygon[i],b=polygon[(i+1)%polygon.length];sign.face([[...a,-0.065],[...b,-0.065],[...b,0.065],[...a,0.065]],1,null,[a[0]+b[0],a[1]+b[1]-3.36,0]);}
// A raised pale arrow is readable at game distance without a font or a language-specific label.
sign.face([[-0.42,1.62,0.068],[0.24,1.62,0.068],[0.24,1.74,0.068],[-0.42,1.74,0.068]],2,null,[0,0,1]);
sign.face([[0.24,1.53,0.068],[0.57,1.68,0.068],[0.24,1.83,0.068]],2,null,[0,0,1]);
sign.coil([0,1.37,0],0.11,3,0.02);
assets.push({name:"harbor_waypost",m:sign,ground:true,description:"Carved camp waypost with a raised pale directional arrow. Sign faces +Z, arrow points +X."});

const shelter=new Mesh();
const corner=(x,z)=>[x,2.45+z*0.16,z];
for(const x of [-1.8,1.8]) for(const z of [-1.5,1.5]) {
  const top=corner(x,z); shelter.tube([[x*1.04,0,z*1.04],add(top,[0,0.1,0])],[0.09,0.067],0,9,0.025);
  shelter.coil(add(top,[0,-0.08,0]),0.09,3,0.018);
}
function canvasPoint(u,v) {const x=(u-0.5)*3.6,z=(v-0.5)*3;return [x,2.45+z*0.16-0.26*Math.sin(u*Math.PI)*Math.sin(v*Math.PI),z];}
for(let y=0;y<10;y++) for(let x=0;x<12;x++) {
  const u=x/12,v=y/10,un=(x+1)/12,vn=(y+1)/10;
  shelter.face([canvasPoint(u,v),canvasPoint(un,v),canvasPoint(un,vn),canvasPoint(u,vn)],1,[[u,v],[un,v],[un,vn],[u,vn]],[0,1,0]);
}
for(const x of [-1.8,1.8]) shelter.rope(corner(x,-1.5),corner(x,1.5),0.025,0.023);
for(const z of [-1.5,1.5]) shelter.rope(corner(-1.8,z),corner(1.8,z),0.025,0.023);
// Guy lines end at wooden pegs, making the canopy sit in the campsite rather than float above it.
for(const x of [-1.8,1.8]) for(const z of [-1.5,1.5]) {
  const peg=[x*1.45,0.12,z*1.3]; shelter.rope(corner(x,z),peg,0.04,0.021);
  shelter.tube([add(peg,[0,-0.12,0]),add(peg,[0,0.12,0])],0.045,0,7);
}
assets.push({name:"harbor_canvas_shelter",m:shelter,set:"canvas",ground:true,description:"Open 3.6m x 3m ochre canvas shelter with a sagged sail roof, timber poles, bound corners and guy ropes. Front +Z; allow 5.4m x 4.2m clearance."});

function writeGlb(asset) {
  const {m,name}=asset;
  if(asset.ground) { let low=Infinity;for(let i=1;i<m.p.length;i+=3)low=Math.min(low,m.p[i]);for(let i=1;i<m.p.length;i+=3)m.p[i]-=low; }
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<m.p.length;i++){min[i%3]=Math.min(min[i%3],m.p[i]);max[i%3]=Math.max(max[i%3],m.p[i]);}
  if(m.p.some(v=>!Number.isFinite(v))||m.ix.some(i=>i>=m.p.length/3))throw new Error(`Invalid mesh ${name}`);
  const blobs=[Buffer.from(new Float32Array(m.p).buffer),Buffer.from(new Float32Array(m.n).buffer),Buffer.from(new Float32Array(m.uv).buffer),Buffer.from(new Uint32Array(m.ix).buffer)];
  let offset=0;const views=blobs.map((b,i)=>{const v={buffer:0,byteOffset:offset,byteLength:b.length,target:i===3?34963:34962};offset+=b.length;return v;});
  const gltf={asset:{version:"2.0",generator:"A&GPU authored harbor kit"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name}],buffers:[{byteLength:offset}],bufferViews:views,
    accessors:[{bufferView:0,componentType:5126,count:m.p.length/3,type:"VEC3",min,max},{bufferView:1,componentType:5126,count:m.n.length/3,type:"VEC3"},{bufferView:2,componentType:5126,count:m.uv.length/2,type:"VEC2"},{bufferView:3,componentType:5125,count:m.ix.length,type:"SCALAR"}],
    materials:[{name:"harbor",doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],roughnessFactor:0.8,metallicFactor:0}}],
    meshes:[{name,primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3,material:0}]}]};
  let json=Buffer.from(JSON.stringify(gltf));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  const bin=Buffer.concat(blobs),head=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67);head.writeUInt32LE(2,4);head.writeUInt32LE(12+8+json.length+8+bin.length,8);
  jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
  fs.writeFileSync(path.join(out,`${name}.glb`),Buffer.concat([head,jh,json,bh,bin]));
  const set=asset.set||"timber";
  return {set,kind:"architecture",min,max,tris:m.ix.length/3,multi:true,slots:["weathered_timber",set==="canvas"?"ochre_canvas":"end_grain","hemp_rope","dark_iron"],leafMaterials:0,alphaCutoff:0.5,
    mesh:`models/harbor/${name}.glb`,albedo:`models/harbor/${set}_albedo.png`,normal:`models/harbor/${set}_normal.png`,original:name,anchor:asset.anchor||"ground at y=0",axes:"metres; Y up, X across, Z along",deck:asset.deck,description:asset.description};
}
const catalog=Object.fromEntries(assets.map(a=>[a.name,writeGlb(a)]));
fs.writeFileSync(path.join(out,"props.json"),JSON.stringify(catalog,null,2)+"\n");
console.log(JSON.stringify(Object.fromEntries(Object.entries(catalog).map(([k,v])=>[k,{tris:v.tris,min:v.min,max:v.max,anchor:v.anchor}])) ,null,2));
