// Export the native scene's index-driven strips without changing vertex IDs or topology.
// node tools/virtual-geometry/export-strips.mjs scene.json mesh-name output.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

export function exportStrips(mesh) {
  assert.equal(mesh.primitive, 'strips', 'Only native index-driven strips are accepted.');
  const count = Math.max(1, Math.trunc(mesh.count ?? 1024));
  const levels = Math.max(1, Math.min(32, Math.trunc(mesh.levels ?? 4)));
  const per = levels * 2 + 1;
  assert(Number.isFinite(count) && count * per <= 16 * 1024 * 1024, 'Invalid strip count.');
  const size = Array.isArray(mesh.size) ? mesh.size : [mesh.size ?? 1000, mesh.size ?? 100, mesh.size ?? 1000];
  assert.equal(size.length, 3);
  assert(size.every(Number.isFinite), 'Invalid strip bounds.');
  const vertices = new Array(count * per * 8);
  const indices = new Array(count * (2 * levels - 1) * 3);
  let out = 0;
  for (let i = 0; i < count; i++) {
    const base = i * per;
    for (let k = 0; k < per; k++) {
      const at = (base + k) * 8;
      const sign = i === 0 && k === 0 ? -1 : i === count - 1 && k === per - 1 ? 1 : 0;
      for (let a = 0; a < 3; a++) vertices[at + a] = Math.fround(Math.fround(size[a]) * 0.5 * sign);
      vertices[at + 3] = 0; vertices[at + 4] = 1; vertices[at + 5] = 0;
      vertices[at + 6] = k & 1; vertices[at + 7] = Math.fround(Math.trunc(k / 2) / levels);
    }
    for (let j = 0; j + 1 < levels; j++) {
      indices[out++] = base + 2 * j; indices[out++] = base + 2 * j + 1; indices[out++] = base + 2 * j + 2;
      indices[out++] = base + 2 * j + 1; indices[out++] = base + 2 * j + 3; indices[out++] = base + 2 * j + 2;
    }
    indices[out++] = base + 2 * (levels - 1); indices[out++] = base + 2 * (levels - 1) + 1; indices[out++] = base + 2 * levels;
  }
  return { vertices, indices, submeshes: [{ firstIndex: 0, indexCount: indices.length, material: 0 }], materials: [], preserveTopology: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [scenePath, name, output] = process.argv.slice(2);
  assert(scenePath && name && output, 'Usage: export-strips.mjs scene.json mesh-name output.json');
  const scene = JSON.parse(fs.readFileSync(scenePath, 'utf8'));
  const mesh = scene.meshes?.find(m => m.name === name);
  assert(mesh, 'Unknown mesh: ' + name);
  const data = exportStrips(mesh);
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(data));
  console.log(`${name}: ${data.vertices.length / 8} vertices, ${data.indices.length / 3} triangles; preserve-topology required.`);
}
