// Edits of scene.json (the scene format of src/scene: metres, Y up). Pure functions over the file's text:
// used by the page and by tools/fixtures.mjs.

export const SHAPES = {
  box: { label: "Box", mesh: { name: "pg-box", primitive: "box", size: [1, 1, 1] } },
  sphere: { label: "Sphere", mesh: { name: "pg-sphere", primitive: "sphere", radius: 0.5, segments: 24 } },
  cylinder: { label: "Cylinder", mesh: { name: "pg-cylinder", primitive: "cylinder", radius: 0.5, height: 1, segments: 24 } },
};

export function parseScene(text) {
  try { const s = JSON.parse(text); return s && typeof s === "object" ? s : null; } catch { return null; }
}

// One line per material, mesh and entity: readable, and a small diff per edit
export function formatScene(scene) {
  const keys = Object.keys(scene);
  const out = ["{"];
  keys.forEach((k, i) => {
    const v = scene[k], comma = i + 1 < keys.length ? "," : "";
    if (Array.isArray(v) && v.length && typeof v[0] === "object" && !Array.isArray(v[0])) {
      out.push(` ${JSON.stringify(k)}: [`);
      out.push(v.map((x) => "  " + oneLine(x)).join(",\n"));
      out.push(" ]" + comma);
    } else out.push(` ${JSON.stringify(k)}: ${oneLine(v)}${comma}`);
  });
  out.push("}");
  return out.join("\n") + "\n";
}
function oneLine(v) {
  if (Array.isArray(v)) return "[" + v.map(oneLine).join(", ") + "]";
  if (v && typeof v === "object") return "{" + Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${oneLine(x)}`).join(", ") + "}";
  return JSON.stringify(v);
}

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
  if (!m) return [0.8, 0.8, 0.8];
  // the picker's colour is sRGB; the scene's material colours are linear
  return [1, 2, 3].map((i) => +Math.pow(parseInt(m[i], 16) / 255, 2.2).toFixed(3));
}
export function rgbToHex(c) {
  return "#" + [0, 1, 2].map((i) => Math.round(Math.pow(Math.min(1, Math.max(0, +c[i] || 0)), 1 / 2.2) * 255).toString(16).padStart(2, "0")).join("");
}

// { shape, color "#rrggbb", position [x, y, z] (metres, Y up), component (a type name or ""), name } -> { text, id }
export function addObject(text, { shape = "box", color = "#cccccc", position = [0, 1, 0], component = "", name = "" }) {
  const scene = parseScene(text);
  if (!scene) throw new Error("scene.json is not valid JSON");
  const def = SHAPES[shape] || SHAPES.box;
  scene.meshes = scene.meshes || [];
  scene.materials = scene.materials || [];
  scene.entities = scene.entities || [];
  if (!scene.meshes.some((m) => m.name === def.mesh.name)) scene.meshes.push({ ...def.mesh });
  const mat = "pg-" + color.replace("#", "").toLowerCase();
  if (!scene.materials.some((m) => m.name === mat)) scene.materials.push({ name: mat, color: [...hexToRgb(color), 1], roughness: 0.5 });
  const id = scene.entities.reduce((a, e) => Math.max(a, +e.id || 0), 0) + 1;
  const entity = { id, name: name || `${component || def.label} ${id}`, mesh: def.mesh.name, material: mat, position: position.map((v) => +(+v || 0).toFixed(3)) };
  if (component) entity.components = [{ type: component }];
  scene.entities.push(entity);
  return { text: formatScene(scene), id };
}

export function removeObject(text, id) {
  const scene = parseScene(text);
  if (!scene) throw new Error("scene.json is not valid JSON");
  scene.entities = (scene.entities || []).filter((e) => e.id !== id);
  // materials and meshes the playground added and nothing uses any more go with it
  const used = (k) => new Set(scene.entities.map((e) => e[k]));
  scene.meshes = (scene.meshes || []).filter((m) => !/^pg-/.test(m.name) || used("mesh").has(m.name));
  scene.materials = (scene.materials || []).filter((m) => !/^pg-/.test(m.name) || used("material").has(m.name));
  return formatScene(scene);
}

// Uses of component types that no longer exist are dropped (a script was deleted), so the scene still loads
export function dropComponentType(text, type) {
  const scene = parseScene(text);
  if (!scene) return text;
  let changed = false;
  for (const e of scene.entities || []) {
    if (!e.components) continue;
    const kept = e.components.filter((c) => c.type !== type);
    if (kept.length !== e.components.length) { changed = true; if (kept.length) e.components = kept; else delete e.components; }
  }
  return changed ? formatScene(scene) : text;
}

export function entitiesOf(text) {
  const scene = parseScene(text);
  return scene && Array.isArray(scene.entities) ? scene.entities : [];
}
