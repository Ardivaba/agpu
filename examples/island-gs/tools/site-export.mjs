// Export a site layout authored as a scene in the A&GPU editor to a site template (docs/sites.md).
//   node tools/site-export.mjs <scene> --out sites/<id>.json [--root "Site: Lake camp"] [--ids 1000-1031]
//        [--origin x,z] [--forward dx,dz] [--ground y]
// <scene> is either
//   - an s&box editor scene (.scene / .prefab JSON, GameObjects in inches, Z up): the parts are the ModelRenderers under
//     the GameObject named --root (default: the first GameObject whose name starts with "Site"); a child named
//     "Landing" / "Entrance*" / "Light*" becomes that anchor; the root's position is the site origin and its forward
//     (+X in s&box) the approach;
//   - a native scene.json (metres, Y up): the entities in --ids (ranges and lists) are the parts; --origin and
//     --forward give the frame.
// A part's asset id is its mesh / model name (the converted catalogs' keys). Fields already in the output template
// (tier, biomes, footprint, requirements, paint, names, other anchors) are kept: the export only rewrites the parts
// and the anchors it found, so a template can be re-laid out in the editor and re-exported any time.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const input = args[0], outFile = opt('--out');
if (!input || !outFile) throw Error('usage: site-export.mjs <scene> --out sites/<id>.json [--root name] [--ids a-b,c] [--origin x,z] [--forward dx,dz]');
const doc = JSON.parse(fs.readFileSync(input, 'utf8'));
const r3 = v => v.map(x => Math.round(x * 1000) / 1000);
const yawOf = q => { // rotation about Y of a Y-up quaternion [x, y, z, w], degrees
  const [x, y, z, w] = q; return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + x * x)) * 180 / Math.PI;
};
let parts = [], anchors = {};
if (Array.isArray(doc.entities)) {
  // Native scene.json.
  const ids = new Set();
  for (const s of (opt('--ids') || '').split(',').filter(Boolean)) {
    const [a, b] = s.split('-').map(Number); for (let i = a; i <= (b ?? a); i++) ids.add(i);
  }
  const [ox, oz] = (opt('--origin') || '0,0').split(',').map(Number);
  const [fx, fz] = (opt('--forward') || '0,1').split(',').map(Number);
  const fl = Math.hypot(fx, fz), F = [fx / fl, fz / fl], R = [F[1], -F[0]];
  const ground = Number(opt('--ground') || 0);
  const frameYaw = Math.atan2(F[0], F[1]) * 180 / Math.PI;
  for (const e of doc.entities) {
    if (!ids.has(e.id) || !e.mesh) continue;
    const prop = (e.components || []).find(c => c.type === 'Prop') || {};
    const dx = e.position[0] - ox, dz = e.position[2] - oz;
    const snap = prop.SnapToTerrain !== false;
    const part = { asset: e.mesh, at: r3([dx * R[0] + dz * R[1], snap ? -(prop.Sink || 0) : e.position[1] - ground, dx * F[0] + dz * F[1]]),
      yaw: Math.round((yawOf(e.rotation || [0, 0, 0, 1]) - frameYaw) * 10) / 10, scale: Math.round((e.scale?.[0] ?? 1) * 1000) / 1000 };
    if (!snap) part.seat = 'sea';
    if (e.name) part.note = e.name;
    parts.push(part);
  }
} else {
  // s&box editor scene / prefab.
  const all = [];
  const walk = (o, parent) => { if (!o || typeof o !== 'object') return; if (o.__guid || o.Name) all.push({ o, parent }); for (const c of o.Children || o.GameObjects || []) walk(c, o); };
  for (const g of doc.GameObjects || [doc.RootObject || doc]) walk(g, null);
  const rootName = opt('--root');
  const site = all.find(({ o }) => rootName ? o.Name === rootName : /^Site/i.test(o.Name || ''));
  if (!site) throw Error('no site root GameObject (name it "Site: ..." or pass --root)');
  const vec = s => (typeof s === 'string' ? s.split(',').map(Number) : s || [0, 0, 0]);
  // s&box: inches, X forward, Y left, Z up -> metres, local x right, y up, z forward.
  const toLocal = p => [-p[1] * 0.0254, p[2] * 0.0254, p[0] * 0.0254];
  const zYaw = q => { const [x, y, z, w] = vec(q); return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * 180 / Math.PI; };
  const visit = (o, offset, yaw) => {
    for (const c of o.Children || []) {
      const p = vec(c.Position), a = yaw * Math.PI / 180;
      const local = [offset[0] + p[0] * Math.cos(a) - p[1] * Math.sin(a), offset[1] + p[0] * Math.sin(a) + p[1] * Math.cos(a), offset[2] + p[2]];
      const cyaw = yaw + zYaw(c.Rotation || '0,0,0,1');
      const at = r3(toLocal(local));
      const name = c.Name || '';
      if (/^Landing/i.test(name)) anchors.landing = [at[0], at[2]];
      else if (/^Entrance/i.test(name)) (anchors.entrances ||= []).push([at[0], at[2]]);
      else if (/^Light/i.test(name)) (anchors.lights ||= []).push({ at, range: 8 });
      const model = (c.Components || []).find(k => /ModelRenderer/.test(k.__type || ''));
      if (model?.Model) {
        const part = { asset: path.basename(String(model.Model)).replace(/\.(vmdl|glb)$/i, ''), at, yaw: Math.round(-cyaw * 10) / 10,
          scale: Math.round((vec(c.Scale || '1,1,1')[0]) * 1000) / 1000 };
        if (c.Tags && /optional/.test(c.Tags)) part.optional = 0.6;
        parts.push(part);
      }
      visit(c, local, cyaw);
    }
  };
  visit(site.o, [0, 0, 0], 0);
}
if (!parts.length) throw Error('no parts found');
const template = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { id: path.basename(outFile, '.json'), tier: 'site', biomes: [] };
template.parts = parts;
template.anchors = { ...(template.anchors || {}), ...anchors };
fs.writeFileSync(outFile, JSON.stringify(template, null, 1) + '\n');
console.log(`${outFile}: ${parts.length} parts`);
